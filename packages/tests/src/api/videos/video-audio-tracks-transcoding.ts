/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { getHLS, wait } from '@peertube/peertube-core-utils'
import { ffprobePromise, hasAudioStream } from '@peertube/peertube-ffmpeg'
import { HttpStatusCode, HttpStatusCodeType, VideoAudioTrackState, VideoFileStream } from '@peertube/peertube-models'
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

    ;({ servers, userToken } = await createAudioTrackServers())
  })

  describe('Transcoding', function () {
    let videoUUID: string

    before(async function () {
      this.timeout(120000)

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

      for (const [ language, fixture ] of [ [ 'es', 'video_very_short_240p.mp4' ], [ 'it', 'sample.ogg' ] ]) {
        await addAudioTrack(servers, { videoId: videoUUID, language, fixture })

        const audioTrack = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === language)
        const { format: { duration } } = await ffprobePromise(audioTrack.fileUrl)

        expect(duration).to.be.approximately(videoDuration, 0.2)
      }
    })

    it('Should use the first audio stream of the file', async function () {
      this.timeout(120000)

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

      await checkPersistentTmpIsEmpty(servers[0])

      const audioTrack = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'pt')
      expect(audioTrack.state.id).to.equal(VideoAudioTrackState.TRANSCODING_FAILED)
      expect(await servers[0].streamingPlaylists.get({ url: playlistUrl })).to.equal(masterPlaylist)

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })
      expect((await listAudioTracks(servers, videoUUID)).map(a => a.language.id)).to.not.include('pt')
    })

    // Queries that add or update a row that does not pass the check fail
    async function runWithFailingUpdates (table: string, check: string, fn: () => Promise<void>) {
      const sqlCommand = new SQLCommand(servers[0])

      try {
        await sqlCommand.updateQuery(`ALTER TABLE "${table}" ADD CONSTRAINT "test_fail" CHECK (${check}) NOT VALID`)
        await fn()
      } finally {
        await sqlCommand.updateQuery(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "test_fail"`)
        await sqlCommand.cleanup()
      }
    }

    async function getHLSPlaylist (videoId: string) {
      const hls = getHLS(await servers[0].videos.get({ id: videoId }))

      return { ...hls, content: await servers[0].streamingPlaylists.get({ url: hls.playlistUrl }) }
    }

    function listHLSFilenames (videoId: string) {
      return readdir(servers[0].getDirectoryPath(join('streaming-playlists', 'hls', videoId)))
    }

    function listTorrentFilenames () {
      return readdir(servers[0].getDirectoryPath('torrents'))
    }

    async function checkHLSFilesExist (files: { fileUrl: string, playlistUrl: string }[], expectedStatus: HttpStatusCodeType) {
      for (const { fileUrl, playlistUrl } of files) {
        await makeRawRequest({ url: fileUrl, expectedStatus })
        await makeRawRequest({ url: playlistUrl, expectedStatus })
      }
    }

    function checkFrenchTrack (videoId: string) {
      return completeCheckAudioTracks({
        servers,
        videoUUID: videoId,
        audioTracks: [ { language: 'fr', label: 'French' } ],
        originalAudio: { name: 'Audio' }
      })
    }

    it('Should not change the video if the publication of the first audio track failed', async function () {
      this.timeout(240000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: false })
      const uuid = await uploadVideoForTracks(servers)

      const hls = await getHLSPlaylist(uuid)
      const filenames = await listHLSFilenames(uuid)
      const torrents = await listTorrentFilenames()

      expect(hls.files).to.have.lengthOf(2)
      expect(hls.files.every(f => f.hasAudio && f.hasVideo)).to.be.true

      const muxed = VideoFileStream.AUDIO | VideoFileStream.VIDEO

      for (
        const { table, check } of [
          { table: 'videoAudioTrack', check: '"filename" IS NULL' },

          // The other files can be replaced
          { table: 'videoFile', check: `"resolution" != 720 OR "streams" = ${muxed}` },
          { table: 'videoFile', check: `"resolution" != 240 OR "streams" = ${muxed}` }
        ]
      ) {
        await runWithFailingUpdates(table, check, async () => {
          await addAudioTrack(servers, { videoId: uuid, language: 'fr', fixture: 'sample.ogg' })
        })

        const [ audioTrack ] = await listAudioTracks(servers, uuid)
        expect(audioTrack.state.id).to.equal(VideoAudioTrackState.TRANSCODING_FAILED)
        expect(audioTrack.fileUrl).to.be.null

        expect(await getHLSPlaylist(uuid)).to.deep.equal(hls)
        await checkHLSFilesExist(hls.files, HttpStatusCode.OK_200)

        expect(await listHLSFilenames(uuid)).to.have.members(filenames)
        expect(await listTorrentFilenames()).to.have.members(torrents)
      }

      await addAudioTrack(servers, { videoId: uuid, language: 'fr', fixture: 'sample.ogg' })
      await checkFrenchTrack(uuid)
    })

    it('Should restore the previous audio track if the update of the playlist failed', async function () {
      this.timeout(240000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: false })
      const uuid = await uploadVideoForTracks(servers)

      const listTrackFilenames = async () => (await listHLSFilenames(uuid)).filter(f => f.includes('-audio'))

      const addWithFailedPlaylistUpdate = async (label?: string) => {
        const { segmentsSha256Url } = await getHLSPlaylist(uuid)

        await runWithFailingUpdates('videoStreamingPlaylist', `"segmentsSha256Filename" = '${basename(segmentsSha256Url)}'`, async () => {
          await addAudioTrack(servers, { videoId: uuid, language: 'fr', label, fixture: 'sample.ogg' })
        })
      }

      {
        const { files: muxedFiles } = await getHLSPlaylist(uuid)

        await addWithFailedPlaylistUpdate()

        const [ audioTrack ] = await listAudioTracks(servers, uuid)
        expect(audioTrack.state.id).to.equal(VideoAudioTrackState.TRANSCODING_FAILED)
        expect(audioTrack.fileUrl).to.be.null
        expect(audioTrack.size).to.equal(0)
        expect(await listTrackFilenames()).to.have.lengthOf(0)

        const { files, content } = await getHLSPlaylist(uuid)
        expect(content).to.not.include('LANGUAGE="fr"')

        await checkHLSFilesExist(files, HttpStatusCode.OK_200)
        for (const { playlistUrl } of files) {
          expect(content).to.include(basename(playlistUrl))
        }

        await checkHLSFilesExist(muxedFiles, HttpStatusCode.NOT_FOUND_404)

        const torrents = await listTorrentFilenames()
        expect(muxedFiles.filter(f => torrents.includes(basename(f.torrentUrl)))).to.have.lengthOf(0)

        const remoteHLS = getHLS(await servers[1].videos.get({ id: uuid }))
        expect(remoteHLS.files.map(f => f.fileUrl)).to.have.members(files.map(f => f.fileUrl))
      }

      await addAudioTrack(servers, { videoId: uuid, language: 'fr', fixture: 'sample.ogg' })
      await checkFrenchTrack(uuid)

      {
        const [ before ] = await listAudioTracks(servers, uuid)
        const trackFilenames = await listTrackFilenames()

        await addWithFailedPlaylistUpdate('Replacement')

        const [ after ] = await listAudioTracks(servers, uuid)
        expect(after).to.deep.equal({
          ...before,

          state: { id: VideoAudioTrackState.TRANSCODING_FAILED, label: 'Transcoding failed' },
          updatedAt: after.updatedAt
        })

        expect(await listTrackFilenames()).to.have.members(trackFilenames)
        expect((await getHLSPlaylist(uuid)).content).to.include(basename(before.playlistUrl))
      }
    })

    it('Should not remove the files that are still referenced by the playlist if it cannot be updated', async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: false })
      const uuid = await uploadVideoForTracks(servers)

      const { files: muxedFiles, playlistUrl, content } = await getHLSPlaylist(uuid)

      await runWithFailingUpdates('videoStreamingPlaylist', `"playlistFilename" = '${basename(playlistUrl)}'`, async () => {
        await addAudioTrack(servers, { videoId: uuid, language: 'fr', fixture: 'sample.ogg' })
      })

      const [ audioTrack ] = await listAudioTracks(servers, uuid)
      expect(audioTrack.state.id).to.equal(VideoAudioTrackState.TRANSCODING_FAILED)
      expect(audioTrack.fileUrl).to.be.null

      expect((await getHLSPlaylist(uuid)).content).to.equal(content)
      await checkHLSFilesExist(muxedFiles, HttpStatusCode.OK_200)
      expect((await listHLSFilenames(uuid)).filter(f => f.includes('-audio'))).to.have.lengthOf(0)

      await addAudioTrack(servers, { videoId: uuid, language: 'fr', fixture: 'sample.ogg' })
      await checkFrenchTrack(uuid)
    })

    it('Should add an audio track to an old video whose files are wrongly flagged as having audio', async function () {
      this.timeout(240000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: false })

      for (const hasMetadata of [ true, false ]) {
        const uuid = await uploadVideoForTracks(servers, { fixture: 'video_short_no_audio.mp4' })
        const sqlCommand = new SQLCommand(servers[0])

        try {
          // Same value as the migration that added the column
          await sqlCommand.updateQuery(
            `UPDATE "videoFile" SET "streams" = 3 ${hasMetadata ? '' : ', "metadata" = NULL'} ` +
              `WHERE "videoStreamingPlaylistId" = :playlistId`,
            { playlistId: (await getHLSPlaylist(uuid)).id }
          )
        } finally {
          await sqlCommand.cleanup()
        }

        expect((await getHLSPlaylist(uuid)).files.every(f => f.hasAudio && f.hasVideo)).to.be.true

        await addAudioTrack(servers, { videoId: uuid, language: 'fr', fixture: 'sample.ogg' })

        await completeCheckAudioTracks({
          servers,
          videoUUID: uuid,
          audioTracks: [ { language: 'fr', label: 'French' } ],
          originalAudio: null
        })

        expect((await getHLSPlaylist(uuid)).files.some(f => f.hasAudio)).to.be.false
      }
    })

    it('Should refuse an audio track if a transcoding of the video starts after the first checks', async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: false })

      const { uuid } = await servers[0].videos.upload({ token: userToken, attributes: { name: 'video', language: undefined } })
      await waitJobs(servers)

      const sqlCommand = new SQLCommand(servers[0])
      const requests: Promise<unknown>[] = []

      await servers[0].config.enableAutoBlacklist()
      await servers[0].jobs.pauseJobQueue()

      try {
        await sqlCommand.runWithLockedTable('videoAudioTrack', async () => {
          // Blocked when it looks for an existing audio track: it already checked that the video is not being transcoded
          // `Promise.resolve` sends the request now
          requests.push(Promise.resolve(servers[0].audioTracks.add({
            videoId: uuid,
            language: 'fr',
            fixture: 'sample.ogg',
            token: userToken,
            expectedStatus: HttpStatusCode.CONFLICT_409
          })))
          await sqlCommand.waitForQueriesBlockedByTableLock('videoAudioTrack', 1)

          // Blocked when it looks for pending audio tracks
          requests.push(Promise.resolve(servers[0].videos.runTranscoding({ videoId: uuid, transcodingType: 'hls' })))
          await sqlCommand.waitForQueriesBlockedByTableLock('videoAudioTrack', 2)
        })

        await Promise.all(requests)
      } finally {
        await servers[0].jobs.resumeJobQueue()
        await servers[0].config.disableAutoBlacklist()
        await sqlCommand.cleanup()
      }

      await waitJobs(servers)

      expect(await listAudioTracks(servers, uuid)).to.have.lengthOf(0)
      await checkPersistentTmpIsEmpty(servers[0])

      const { data: blockedVideos } = await servers[0].blacklist.list()
      expect(blockedVideos.map(b => b.video.uuid)).to.not.include(uuid)

      await addAudioTrack(servers, { videoId: uuid, language: 'fr', fixture: 'sample.ogg' })
      await checkFrenchTrack(uuid)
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
