/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { ffprobePromise, hasAudioStream } from '@peertube/peertube-ffmpeg'
import { HttpStatusCode, VideoAudioTrackState } from '@peertube/peertube-models'
import { cleanupTests, makeActivityPubGetRequest, makeRawRequest, PeerTubeServer, waitJobs } from '@peertube/peertube-server-commands'
import {
  addAudioTrack,
  completeCheckAudioTracks,
  createAudioTrackServers,
  generateAudioStreams,
  listAudioTracks,
  uploadVideoForTracks
} from '@tests/shared/audio-tracks.js'
import { checkPersistentTmpIsEmpty } from '@tests/shared/directories.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'
import { remove } from 'fs-extra/esm'
import { readdir, writeFile } from 'fs/promises'
import { basename, join } from 'path'

describe('Test video audio tracks transcoding', function () {
  let servers: PeerTubeServer[]
  let userToken: string

  before(async function () {
    this.timeout(120000)

    servers = await createAudioTrackServers()

    userToken = await servers[0].users.generateUserAndToken('user1')
  })

  describe('Transcoding', function () {
    let videoUUID: string

    before(async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: true })

      videoUUID = await uploadVideoForTracks(servers)
    })

    it('Should only federate an audio track when it is transcoded', async function () {
      this.timeout(120000)

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'fr', fixture: 'sample.ogg' })

        const [ audioTrack ] = await listAudioTracks(servers, videoUUID)
        expect(audioTrack.state).to.deep.equal({ id: VideoAudioTrackState.TO_TRANSCODE, label: 'To transcode' })
        expect(audioTrack.size).to.equal(0)
        expect(audioTrack.fileUrl).to.be.null
        expect(audioTrack.playlistUrl).to.be.null

        const { body } = await makeActivityPubGetRequest(servers[0].url, '/videos/watch/' + videoUUID)
        expect(body.audioTrack).to.deep.equal([])
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)

      const [ audioTrack ] = await listAudioTracks(servers, videoUUID)

      // ActivityPub responses are cached for 1 second
      await wait(1500)

      const { body } = await makeActivityPubGetRequest(servers[0].url, '/videos/watch/' + videoUUID)
      expect(body.audioTrack).to.deep.equal([
        {
          identifier: 'fr',
          name: 'French',
          url: [
            { type: 'Link', mediaType: 'audio/mp4', href: audioTrack.fileUrl, size: audioTrack.size },
            { type: 'Link', mediaType: 'application/x-mpegURL', href: audioTrack.playlistUrl }
          ]
        }
      ])

      const { data } = await servers[1].audioTracks.list({ videoId: videoUUID })
      expect(data).to.have.lengthOf(1)
      expect(data[0].fileUrl).to.equal(audioTrack.fileUrl)
      expect(data[0].size).to.equal(audioTrack.size)
    })

    it('Should have the same duration as the video for a shorter and a longer audio file', async function () {
      this.timeout(120000)

      const { files } = await servers[0].videos.get({ id: videoUUID })
      const { format: { duration: videoDuration } } = await ffprobePromise(files[0].fileUrl)

      // 2 seconds, 6 seconds
      for (const [ language, fixture ] of [ [ 'es', 'video_very_short_240p.mp4' ], [ 'it', 'sample.ogg' ] ]) {
        await addAudioTrack(servers, { videoId: videoUUID, language, fixture })

        const audioTrack = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === language)
        const { format: { duration } } = await ffprobePromise(audioTrack.fileUrl)

        expect(duration).to.be.approximately(videoDuration, 0.2)
      }
    })

    it('Should use the first audio stream of the file', async function () {
      this.timeout(120000)

      // ffmpeg selects the stream that has the most channels by default
      const fixture = join(servers[0].getDirectoryPath('tmp'), 'several-streams.m4a')
      await generateAudioStreams(fixture, [ { channels: 1, sampleRate: 22050 }, { channels: 2, sampleRate: 48000 } ])

      await addAudioTrack(servers, { videoId: videoUUID, language: 'pt', fixture })
      await remove(fixture)

      const audioTrack = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'pt')
      const { streams } = await ffprobePromise(audioTrack.fileUrl)
      expect(streams.map(s => +s.sample_rate)).to.deep.equal([ 22050 ])

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })
      await waitJobs(servers)
    })

    it('Should only list the audio tracks viewers can listen to if the user cannot manage the video', async function () {
      this.timeout(120000)

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt', fixture: 'sample.ogg' })

        const { total: totalPublished } = await servers[0].audioTracks.list({ videoId: videoUUID })
        const { total: totalOfUser } = await servers[0].audioTracks.list({ videoId: videoUUID, token: userToken })
        const { total: totalOfOwner } = await servers[0].audioTracks.list({ videoId: videoUUID, token: servers[0].accessToken })

        expect(totalOfUser).to.equal(totalPublished)
        expect(totalOfOwner).to.equal(totalPublished + 1)
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })
      await waitJobs(servers)
    })

    it('Should not publish an audio track that is deleted before it is transcoded', async function () {
      this.timeout(120000)

      const { total: failedBefore } = await servers[0].jobs.list({ state: 'failed' })
      const directory = servers[0].getDirectoryPath(join('streaming-playlists', 'hls', videoUUID))
      const filesBefore = await readdir(directory)

      await servers[0].jobs.pauseJobQueue()

      try {
        const { total: jobsBefore } = await servers[0].jobs.list({ jobType: 'video-audio-track-transcoding' })

        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt', fixture: 'sample.ogg' })
        await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })

        // Do not keep the uploaded file until the job is processed
        await checkPersistentTmpIsEmpty(servers[0])

        const { total: jobsAfter } = await servers[0].jobs.list({ jobType: 'video-audio-track-transcoding' })
        expect(jobsAfter).to.equal(jobsBefore)
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)

      expect((await listAudioTracks(servers, videoUUID)).map(a => a.language.id)).to.not.include('pt')
      expect(await readdir(directory)).to.have.members(filesBefore)
      await checkPersistentTmpIsEmpty(servers[0])

      const { total: failedAfter } = await servers[0].jobs.list({ state: 'failed' })
      expect(failedAfter).to.equal(failedBefore)
    })

    async function addInvalidTrack (options: { videoId?: string, language: string, label?: string }) {
      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, ...options, fixture: 'sample.ogg' })

        const directory = servers[0].getDirectoryPath('tmp-persistent')
        const inputFiles = await readdir(directory)
        expect(inputFiles).to.have.lengthOf(1)

        await writeFile(join(directory, inputFiles[0]), 'invalid audio')
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)
    }

    it('Should have a failed state if the transcoding failed, and accept another file', async function () {
      this.timeout(120000)

      await addInvalidTrack({ language: 'pt' })

      const failedTrack = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'pt')
      expect(failedTrack.state).to.deep.equal({ id: VideoAudioTrackState.TRANSCODING_FAILED, label: 'Transcoding failed' })
      expect(failedTrack.fileUrl).to.be.null

      await checkPersistentTmpIsEmpty(servers[0])

      const { data: remoteTracks } = await servers[1].audioTracks.list({ videoId: videoUUID })
      expect(remoteTracks.map(a => a.language.id)).to.not.include('pt')

      await addAudioTrack(servers, { videoId: videoUUID, language: 'pt', fixture: 'sample.ogg' })

      const audioTrack = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'pt')
      expect(audioTrack.state.id).to.equal(VideoAudioTrackState.PUBLISHED)
    })

    it('Should keep the previous audio track if its replacement failed', async function () {
      this.timeout(120000)

      const before = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'pt')

      await addInvalidTrack({ language: 'pt', label: 'Invalid' })

      const after = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'pt')
      expect(after).to.deep.equal({
        ...before,

        state: { id: VideoAudioTrackState.TRANSCODING_FAILED, label: 'Transcoding failed' },
        updatedAt: after.updatedAt
      })

      await makeRawRequest({ url: after.fileUrl, expectedStatus: HttpStatusCode.OK_200 })

      const { data } = await servers[0].audioTracks.list({ videoId: videoUUID })
      expect(data.map(a => a.language.id)).to.include('pt')
    })

    it('Should accept only one of the files that are added at the same time for the same language', async function () {
      this.timeout(120000)

      await servers[0].jobs.pauseJobQueue()

      try {
        const requests = Array.from({ length: 4 }, () => servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt', fixture: 'sample.ogg' }))

        const results = await Promise.allSettled(requests)
        expect(results.filter(r => r.status === 'fulfilled')).to.have.lengthOf(1)

        for (const result of results) {
          if (result.status === 'rejected') expect(result.reason.message).to.include('got 409')
        }

        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt', expectedStatus: HttpStatusCode.CONFLICT_409, fixture: 'sample.ogg' })

        const inputFiles = await readdir(servers[0].getDirectoryPath('tmp-persistent'))
        expect(inputFiles).to.have.lengthOf(1)
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)
    })

    it('Should still list an audio track in the master playlist if its deletion failed', async function () {
      this.timeout(120000)

      const { streamingPlaylists: [ { segmentsSha256Url } ] } = await servers[0].videos.get({ id: videoUUID })
      const sqlCommand = new SQLCommand(servers[0])

      try {
        // Fails after the update of the master playlist
        await sqlCommand.updateQuery(
          `ALTER TABLE "videoStreamingPlaylist" ADD CONSTRAINT "test_fail" ` +
            `CHECK ("segmentsSha256Filename" = '${basename(segmentsSha256Url)}') NOT VALID`
        )

        await servers[0].audioTracks.delete({
          videoId: videoUUID,
          language: 'pt',
          expectedStatus: HttpStatusCode.INTERNAL_SERVER_ERROR_500
        })
      } finally {
        await sqlCommand.updateQuery(`ALTER TABLE "videoStreamingPlaylist" DROP CONSTRAINT IF EXISTS "test_fail"`)
        await sqlCommand.cleanup()
      }

      const { streamingPlaylists: [ { playlistUrl } ] } = await servers[0].videos.get({ id: videoUUID })

      expect((await listAudioTracks(servers, videoUUID)).map(a => a.language.id)).to.include('pt')
      expect(await servers[0].streamingPlaylists.get({ url: playlistUrl })).to.include('LANGUAGE="pt"')
    })

    it('Should be able to delete an audio track again if the deletion failed', async function () {
      this.timeout(120000)

      const { streamingPlaylists: [ { playlistUrl } ] } = await servers[0].videos.get({ id: videoUUID })
      const masterPlaylist = await servers[0].streamingPlaylists.get({ url: playlistUrl })

      const sqlCommand = new SQLCommand(servers[0])

      await servers[0].jobs.pauseJobQueue()

      try {
        // Its replacement is waiting for its transcoding
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt', fixture: 'sample.ogg' })

        await sqlCommand.updateQuery(
          `ALTER TABLE "videoStreamingPlaylist" ADD CONSTRAINT "test_fail" ` +
            `CHECK ("playlistFilename" = '${basename(playlistUrl)}') NOT VALID`
        )

        await servers[0].audioTracks.delete({
          videoId: videoUUID,
          language: 'pt',
          expectedStatus: HttpStatusCode.INTERNAL_SERVER_ERROR_500
        })
      } finally {
        await sqlCommand.updateQuery(`ALTER TABLE "videoStreamingPlaylist" DROP CONSTRAINT IF EXISTS "test_fail"`)
        await sqlCommand.cleanup()
        await servers[0].jobs.resumeJobQueue()
      }

      // The replacement is not in the queue anymore
      await checkPersistentTmpIsEmpty(servers[0])

      const audioTrack = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'pt')
      expect(audioTrack.state.id).to.equal(VideoAudioTrackState.TRANSCODING_FAILED)
      expect(await servers[0].streamingPlaylists.get({ url: playlistUrl })).to.equal(masterPlaylist)

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })
      expect((await listAudioTracks(servers, videoUUID)).map(a => a.language.id)).to.not.include('pt')
    })

    it('Should still have a valid video if the publication of the first audio track failed', async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: false })
      const uuid = await uploadVideoForTracks(servers)

      const getMasterPlaylist = async () => {
        const { streamingPlaylists } = await servers[0].videos.get({ id: uuid })

        return servers[0].streamingPlaylists.get({ url: streamingPlaylists[0].playlistUrl })
      }

      const { streamingPlaylists: [ { files } ] } = await servers[0].videos.get({ id: uuid })
      const masterPlaylist = await getMasterPlaylist()

      const sqlCommand = new SQLCommand(servers[0])

      try {
        await sqlCommand.updateQuery(`ALTER TABLE "videoAudioTrack" ADD CONSTRAINT "test_fail" CHECK ("filename" IS NULL) NOT VALID`)
        await addAudioTrack(servers, { videoId: uuid, language: 'fr', fixture: 'sample.ogg' })
      } finally {
        await sqlCommand.updateQuery(`ALTER TABLE "videoAudioTrack" DROP CONSTRAINT "test_fail"`)
        await sqlCommand.cleanup()
      }

      const [ audioTrack ] = await listAudioTracks(servers, uuid)
      expect(audioTrack.state.id).to.equal(VideoAudioTrackState.TRANSCODING_FAILED)

      expect(await getMasterPlaylist()).to.equal(masterPlaylist)

      for (const { fileUrl, playlistUrl } of files) {
        await makeRawRequest({ url: fileUrl, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url: playlistUrl, expectedStatus: HttpStatusCode.OK_200 })
      }

      await addAudioTrack(servers, { videoId: uuid, language: 'fr', fixture: 'sample.ogg' })

      await completeCheckAudioTracks({
        servers,
        videoUUID: uuid,
        audioTracks: [ { language: 'fr', label: 'French' } ],
        originalAudio: { name: 'Audio' }
      })
    })

    it('Should keep the audio in the video files if the only audio track failed', async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: false })
      const uuid = await uploadVideoForTracks(servers)
      await addInvalidTrack({ videoId: uuid, language: 'fr' })

      await servers[0].videos.runTranscoding({ videoId: uuid, transcodingType: 'hls' })
      await waitJobs(servers)

      const { streamingPlaylists: [ { files } ] } = await servers[0].videos.get({ id: uuid })
      expect(files).to.not.have.lengthOf(0)

      for (const { fileUrl } of files) {
        const path = servers[0].getDirectoryPath(join('streaming-playlists', 'hls', uuid, basename(fileUrl)))

        expect(await hasAudioStream(path), fileUrl).to.be.true
      }
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
