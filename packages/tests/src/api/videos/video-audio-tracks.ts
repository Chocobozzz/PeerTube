/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { getHLS, wait } from '@peertube/peertube-core-utils'
import { ffprobePromise, hasAudioStream } from '@peertube/peertube-ffmpeg'
import { HttpStatusCode, VideoAudioTrackState, VideoPrivacy, VideoResolution } from '@peertube/peertube-models'
import { areMockObjectStorageTestsDisabled, buildAbsoluteFixturePath } from '@peertube/peertube-node-utils'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  makeActivityPubGetRequest,
  makeRawRequest,
  ObjectStorageCommand,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { completeCheckAudioTracks, generateAudioStreams } from '@tests/shared/audio-tracks.js'
import { checkDirectoryIsEmpty, checkPersistentTmpIsEmpty, checkTmpIsEmpty } from '@tests/shared/directories.js'
import { downloadZIP, findVideoObjectInOutbox, parseAPOutbox } from '@tests/shared/import-export.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { completeCheckHlsPlaylist } from '@tests/shared/streaming-playlists.js'
import { expect } from 'chai'
import { remove } from 'fs-extra/esm'
import { readdir, stat, writeFile } from 'fs/promises'
import { basename, join } from 'path'

describe('Test video audio tracks', function () {
  let servers: PeerTubeServer[]
  let userToken: string

  async function upload (options: { fixture?: string, privacy?: typeof VideoPrivacy.PRIVATE } = {}) {
    const { uuid } = await servers[0].videos.upload({ attributes: { name: 'video', language: undefined, ...options } })
    await waitJobs(servers)

    return uuid
  }

  async function addTrack (options: { videoId: string, language: string, label?: string, fixture?: string, token?: string }) {
    await servers[0].audioTracks.add(options)
    await waitJobs(servers)
  }

  async function listTracks (videoId: string) {
    const { data } = await servers[0].audioTracks.list({ videoId, token: servers[0].accessToken })

    return data
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)
    await doubleFollow(servers[0], servers[1])

    userToken = await servers[0].users.generateUserAndToken('user1')
  })

  function runSuite (getObjectStorageBaseUrl: () => string | undefined) {
    let videoUUID: string

    const german = { language: 'de', label: 'Deutsche Fassung' }
    const newGerman = { language: 'de', label: 'Neue deutsche Fassung' }
    const french = { language: 'fr', label: 'French' }

    const originalAudio = { name: 'Audio' }

    function checkTracks (
      audioTracks: { language: string, label: string }[],
      original: { name: string, language?: string } = originalAudio
    ) {
      return completeCheckAudioTracks({
        servers,
        videoUUID,
        audioTracks,
        originalAudio: original,
        objectStorageBaseUrl: getObjectStorageBaseUrl()
      })
    }

    before(async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: true })

      videoUUID = await upload()
    })

    it('Should not have additional audio tracks by default', async function () {
      await checkTracks([])
    })

    it('Should add the audio of an audio file', async function () {
      this.timeout(120000)

      await addTrack({ videoId: videoUUID, language: 'de', label: german.label, fixture: 'sample.ogg' })

      await checkTracks([ german ])
    })

    it('Should add the audio of a video file and use the language as label', async function () {
      this.timeout(120000)

      await addTrack({ videoId: videoUUID, language: 'fr', fixture: 'video_short.mp4' })

      await checkTracks([ german, french ])
    })

    it('Should still have valid video files', async function () {
      this.timeout(120000)

      await completeCheckHlsPlaylist({
        servers,
        videoUUID,
        hlsOnly: false,
        splittedAudio: true,
        resolutions: [ VideoResolution.H_720P, VideoResolution.H_240P ],
        objectStorageBaseUrl: getObjectStorageBaseUrl()
      })
    })

    it('Should use the language of the video for the original audio', async function () {
      this.timeout(60000)

      await servers[0].videos.update({ id: videoUUID, attributes: { language: 'en' } })
      await waitJobs(servers)

      await checkTracks([ german, french ], { name: 'English', language: 'en' })

      await servers[0].videos.update({ id: videoUUID, attributes: { language: 'de' } })
      await waitJobs(servers)

      await checkTracks([ german, french ], { name: 'German', language: 'de' })
    })

    it('Should have different names in the playlist when several tracks have the same label', async function () {
      this.timeout(120000)

      await addTrack({ videoId: videoUUID, language: 'es', label: 'German (2)' })
      await addTrack({ videoId: videoUUID, language: 'it', label: 'German' })

      const { streamingPlaylists } = await servers[0].videos.get({ id: videoUUID })
      const content = await servers[0].streamingPlaylists.get({ url: streamingPlaylists[0].playlistUrl })

      const names = [ ...content.matchAll(/TYPE=AUDIO,GROUP-ID="audio",NAME="([^"]+)"/g) ].map(m => m[1])
      expect(names).to.deep.equal([ 'German', 'Deutsche Fassung', 'German (2)', 'French', 'German (3)' ])

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'es' })
      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'it' })
      await waitJobs(servers)
    })

    it('Should replace an audio track', async function () {
      this.timeout(120000)

      const before = (await listTracks(videoUUID)).find(a => a.language.id === 'de')

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'de', label: newGerman.label, fixture: 'video_short.mp4' })

        // Viewers can listen to the previous one in the meantime
        const during = (await listTracks(videoUUID)).find(a => a.language.id === 'de')
        expect(during.state.id).to.equal(VideoAudioTrackState.TO_TRANSCODE)
        expect(during.fileUrl).to.equal(before.fileUrl)
        expect(during.label).to.equal(german.label)

        await makeRawRequest({ url: during.fileUrl, expectedStatus: HttpStatusCode.OK_200 })
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)

      await checkTracks([ newGerman, french ], { name: 'German', language: 'de' })

      await makeRawRequest({ url: before.fileUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      await makeRawRequest({ url: before.playlistUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should move the audio tracks with the files of the video when the privacy changes', async function () {
      this.timeout(120000)

      for (const privacy of [ VideoPrivacy.PRIVATE, VideoPrivacy.PUBLIC ]) {
        const before = await listTracks(videoUUID)

        await servers[0].videos.update({ id: videoUUID, attributes: { privacy, language: null } })
        await waitJobs(servers)

        const after = await listTracks(videoUUID)
        expect(after).to.have.lengthOf(2)

        for (const audioTrack of after) {
          if (privacy === VideoPrivacy.PUBLIC) {
            expect(audioTrack.fileUrl).to.not.include('/private/')
          } else {
            expect(audioTrack.fileUrl).to.include('/private/')

            for (const url of [ audioTrack.fileUrl, audioTrack.playlistUrl ]) {
              await makeRawRequest({ url, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
              await makeRawRequest({ url, token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
            }
          }

          expect(before.map(b => b.fileUrl)).to.not.include(audioTrack.fileUrl)
        }

        await completeCheckAudioTracks({
          servers: [ servers[0] ],
          videoUUID,
          audioTracks: [ newGerman, french ],
          originalAudio,

          objectStorageBaseUrl: privacy === VideoPrivacy.PUBLIC
            ? getObjectStorageBaseUrl()
            : undefined
        })
      }
    })

    it('Should only inject the video file token in the URLs of the playlist', async function () {
      this.timeout(120000)

      const label = 'My.mp4 URI=x.m3u8'

      await servers[0].videos.update({ id: videoUUID, attributes: { privacy: VideoPrivacy.PRIVATE } })
      await waitJobs(servers)

      await addTrack({ videoId: videoUUID, language: 'es', label })

      const { streamingPlaylists } = await servers[0].videos.getWithToken({ id: videoUUID })
      const videoFileToken = await servers[0].videoToken.getVideoFileToken({ videoId: videoUUID })

      const content = await servers[0].streamingPlaylists.get({
        url: streamingPlaylists[0].playlistUrl,
        videoFileToken,
        reinjectVideoFileToken: true
      })

      const urls = [ ...content.matchAll(/URI="([^"]+)"/g) ].map(m => m[1])
        .concat(content.split('\n').filter(l => l && !l.startsWith('#')))

      // Original audio, 3 audio tracks and 2 resolutions
      expect(urls).to.have.lengthOf(6)
      expect(content).to.include(`NAME="${label}"`)

      for (const url of urls) {
        expect(url).to.match(/^[^?]+\.m3u8\?videoFileToken=[^?]+$/)
      }

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'es' })
      await servers[0].videos.update({ id: videoUUID, attributes: { privacy: VideoPrivacy.PUBLIC } })
      await waitJobs(servers)
    })

    it('Should delete an audio track', async function () {
      this.timeout(60000)

      const deleted = (await listTracks(videoUUID)).find(a => a.language.id === 'de')

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'de' })
      await waitJobs(servers)

      await checkTracks([ french ])

      await makeRawRequest({ url: deleted.fileUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      await makeRawRequest({ url: deleted.playlistUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should duplicate the audio tracks of a video', async function () {
      this.timeout(120000)

      const { uuid } = await servers[0].videos.duplicate({ id: videoUUID })
      await waitJobs(servers)

      const sourceTracks = await listTracks(videoUUID)
      const copyTracks = await listTracks(uuid)

      expect(copyTracks.map(a => a.size)).to.deep.equal(sourceTracks.map(a => a.size))
      expect(copyTracks[0].fileUrl).to.not.equal(sourceTracks[0].fileUrl)

      await completeCheckAudioTracks({ servers: [ servers[0] ], videoUUID: uuid, audioTracks: [ french ], originalAudio })

      await servers[0].videos.remove({ id: uuid })
      await waitJobs(servers)
    })

    it('Should delete all the files with the video', async function () {
      this.timeout(60000)

      const [ audioTrack ] = await listTracks(videoUUID)

      await servers[0].videos.remove({ id: videoUUID })
      await waitJobs(servers)

      await makeRawRequest({ url: audioTrack.fileUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      await makeRawRequest({ url: audioTrack.playlistUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })

      for (const server of servers) {
        await checkDirectoryIsEmpty(server, join('streaming-playlists', 'hls'), [ 'private' ])
        await checkDirectoryIsEmpty(server, join('streaming-playlists', 'hls', 'private'))
        await checkTmpIsEmpty(server)
        await checkPersistentTmpIsEmpty(server)
      }
    })

    it('Should separate the audio of a video that has muxed files', async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: false })

      videoUUID = await upload()

      const { files: webVideoFiles, streamingPlaylists } = await servers[0].videos.get({ id: videoUUID })
      expect(streamingPlaylists[0].files.every(f => f.hasAudio && f.hasVideo)).to.be.true

      await addTrack({ videoId: videoUUID, language: 'fr' })

      await checkTracks([ french ])

      await completeCheckHlsPlaylist({
        servers,
        videoUUID,
        hlsOnly: false,
        splittedAudio: true,
        resolutions: [ VideoResolution.H_720P, VideoResolution.H_240P ],
        objectStorageBaseUrl: getObjectStorageBaseUrl()
      })

      for (const { fileUrl } of streamingPlaylists[0].files) {
        await makeRawRequest({ url: fileUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      }

      // Web videos keep the original audio
      const video = await servers[0].videos.get({ id: videoUUID })
      expect(video.files.map(f => f.fileUrl)).to.deep.equal(webVideoFiles.map(f => f.fileUrl))
      expect(video.files.every(f => f.hasAudio && f.hasVideo)).to.be.true
    })

    it('Should keep the audio tracks when the video is transcoded again', async function () {
      this.timeout(120000)

      await servers[0].videos.runTranscoding({ videoId: videoUUID, transcodingType: 'hls', forceTranscoding: true })
      await waitJobs(servers)

      await checkTracks([ french ])

      const hls = getHLS(await servers[0].videos.get({ id: videoUUID }))
      expect(hls.files.filter(f => f.hasVideo).some(f => f.hasAudio)).to.be.false
    })

    it('Should delete the audio tracks with the HLS playlist', async function () {
      this.timeout(120000)

      const [ audioTrack ] = await listTracks(videoUUID)

      await servers[0].videos.removeHLSPlaylist({ videoId: videoUUID })
      await waitJobs(servers)

      expect(await listTracks(videoUUID)).to.have.lengthOf(0)

      const { data } = await servers[1].audioTracks.list({ videoId: videoUUID })
      expect(data).to.have.lengthOf(0)

      await makeRawRequest({ url: audioTrack.fileUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should add an audio track to a video without audio', async function () {
      this.timeout(120000)

      videoUUID = await upload({ fixture: 'video_short_no_audio.mp4' })

      await addTrack({ videoId: videoUUID, language: 'fr' })

      await completeCheckAudioTracks({
        servers,
        videoUUID,
        audioTracks: [ french ],
        originalAudio: null,
        objectStorageBaseUrl: getObjectStorageBaseUrl()
      })
    })
  }

  describe('On filesystem', function () {
    runSuite(() => undefined)
  })

  describe('Transcoding', function () {
    let videoUUID: string

    before(async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: true })

      videoUUID = await upload()
    })

    it('Should only federate an audio track when it is transcoded', async function () {
      this.timeout(120000)

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'fr' })

        const [ audioTrack ] = await listTracks(videoUUID)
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

      const [ audioTrack ] = await listTracks(videoUUID)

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
        await addTrack({ videoId: videoUUID, language, fixture })

        const audioTrack = (await listTracks(videoUUID)).find(a => a.language.id === language)
        const { format: { duration } } = await ffprobePromise(audioTrack.fileUrl)

        expect(duration).to.be.approximately(videoDuration, 0.2)
      }
    })

    it('Should use the first audio stream of the file', async function () {
      this.timeout(120000)

      // ffmpeg selects the stream that has the most channels by default
      const fixture = join(servers[0].getDirectoryPath('tmp'), 'several-streams.m4a')
      await generateAudioStreams(fixture, [ { channels: 1, sampleRate: 22050 }, { channels: 2, sampleRate: 48000 } ])

      await addTrack({ videoId: videoUUID, language: 'pt', fixture })
      await remove(fixture)

      const audioTrack = (await listTracks(videoUUID)).find(a => a.language.id === 'pt')
      const { streams } = await ffprobePromise(audioTrack.fileUrl)
      expect(streams.map(s => +s.sample_rate)).to.deep.equal([ 22050 ])

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })
      await waitJobs(servers)
    })

    it('Should only list the audio tracks viewers can listen to if the user cannot manage the video', async function () {
      this.timeout(120000)

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt' })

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

        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt' })
        await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })

        // Do not keep the uploaded file until the job is processed
        await checkPersistentTmpIsEmpty(servers[0])

        const { total: jobsAfter } = await servers[0].jobs.list({ jobType: 'video-audio-track-transcoding' })
        expect(jobsAfter).to.equal(jobsBefore)
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)

      expect((await listTracks(videoUUID)).map(a => a.language.id)).to.not.include('pt')
      expect(await readdir(directory)).to.have.members(filesBefore)
      await checkPersistentTmpIsEmpty(servers[0])

      const { total: failedAfter } = await servers[0].jobs.list({ state: 'failed' })
      expect(failedAfter).to.equal(failedBefore)
    })

    async function addInvalidTrack (options: { videoId?: string, language: string, label?: string }) {
      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, ...options })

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

      const failedTrack = (await listTracks(videoUUID)).find(a => a.language.id === 'pt')
      expect(failedTrack.state).to.deep.equal({ id: VideoAudioTrackState.TRANSCODING_FAILED, label: 'Transcoding failed' })
      expect(failedTrack.fileUrl).to.be.null

      await checkPersistentTmpIsEmpty(servers[0])

      const { data: remoteTracks } = await servers[1].audioTracks.list({ videoId: videoUUID })
      expect(remoteTracks.map(a => a.language.id)).to.not.include('pt')

      await addTrack({ videoId: videoUUID, language: 'pt' })

      const audioTrack = (await listTracks(videoUUID)).find(a => a.language.id === 'pt')
      expect(audioTrack.state.id).to.equal(VideoAudioTrackState.PUBLISHED)
    })

    it('Should keep the previous audio track if its replacement failed', async function () {
      this.timeout(120000)

      const before = (await listTracks(videoUUID)).find(a => a.language.id === 'pt')

      await addInvalidTrack({ language: 'pt', label: 'Invalid' })

      const after = (await listTracks(videoUUID)).find(a => a.language.id === 'pt')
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
        const requests = Array.from({ length: 4 }, () => servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt' }))

        const results = await Promise.allSettled(requests)
        expect(results.filter(r => r.status === 'fulfilled')).to.have.lengthOf(1)

        for (const result of results) {
          if (result.status === 'rejected') expect(result.reason.message).to.include('got 409')
        }

        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt', expectedStatus: HttpStatusCode.CONFLICT_409 })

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

      expect((await listTracks(videoUUID)).map(a => a.language.id)).to.include('pt')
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
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt' })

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

      const audioTrack = (await listTracks(videoUUID)).find(a => a.language.id === 'pt')
      expect(audioTrack.state.id).to.equal(VideoAudioTrackState.TRANSCODING_FAILED)
      expect(await servers[0].streamingPlaylists.get({ url: playlistUrl })).to.equal(masterPlaylist)

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })
      expect((await listTracks(videoUUID)).map(a => a.language.id)).to.not.include('pt')
    })

    it('Should still have a valid video if the publication of the first audio track failed', async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: false })
      const uuid = await upload()

      const getMasterPlaylist = async () => {
        const { streamingPlaylists } = await servers[0].videos.get({ id: uuid })

        return servers[0].streamingPlaylists.get({ url: streamingPlaylists[0].playlistUrl })
      }

      const { streamingPlaylists: [ { files } ] } = await servers[0].videos.get({ id: uuid })
      const masterPlaylist = await getMasterPlaylist()

      const sqlCommand = new SQLCommand(servers[0])

      try {
        await sqlCommand.updateQuery(`ALTER TABLE "videoAudioTrack" ADD CONSTRAINT "test_fail" CHECK ("filename" IS NULL) NOT VALID`)
        await addTrack({ videoId: uuid, language: 'fr' })
      } finally {
        await sqlCommand.updateQuery(`ALTER TABLE "videoAudioTrack" DROP CONSTRAINT "test_fail"`)
        await sqlCommand.cleanup()
      }

      const [ audioTrack ] = await listTracks(uuid)
      expect(audioTrack.state.id).to.equal(VideoAudioTrackState.TRANSCODING_FAILED)

      expect(await getMasterPlaylist()).to.equal(masterPlaylist)

      for (const { fileUrl, playlistUrl } of files) {
        await makeRawRequest({ url: fileUrl, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url: playlistUrl, expectedStatus: HttpStatusCode.OK_200 })
      }

      await addTrack({ videoId: uuid, language: 'fr' })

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
      const uuid = await upload()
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

    after(async function () {
      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: true })
    })
  })

  describe('Quota and storage', function () {
    let userId: number
    let token: string
    let videoUUID: string

    // Without the audio track
    let videoSize: number
    let trackSize: number

    before(async function () {
      this.timeout(120000)

      ;({ userId, token } = await servers[0].users.generate('quota_user'))

      const { uuid } = await servers[0].videos.quickUpload({ name: 'quota video', token })
      videoUUID = uuid
      await waitJobs(servers)

      videoSize = (await servers[0].users.getMyQuotaUsed({ token })).videoQuotaUsed
    })

    it('Should count the file that is waiting for its transcoding in the quota', async function () {
      this.timeout(60000)

      const { size: inputSize } = await stat(buildAbsoluteFixturePath('sample.ogg'))

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'fr', fixture: 'sample.ogg', token })

        const { videoQuotaUsed } = await servers[0].users.getMyQuotaUsed({ token })
        expect(videoQuotaUsed).to.equal(videoSize + inputSize)
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)
    })

    it('Should count the audio tracks in the quota', async function () {
      const { data: [ audioTrack ] } = await servers[0].audioTracks.list({ videoId: videoUUID })
      trackSize = audioTrack.size

      const { videoQuotaUsed, videoQuotaUsedDaily } = await servers[0].users.getMyQuotaUsed({ token })
      expect(videoQuotaUsed).to.equal(videoSize + trackSize)
      expect(videoQuotaUsedDaily).to.equal(videoSize + trackSize)
    })

    it('Should count an audio track in the daily quota of the day of its upload', async function () {
      const sqlCommand = new SQLCommand(servers[0])
      const threeDays = 1000 * 3600 * 24 * 3

      try {
        await sqlCommand.setVideoField(videoUUID, 'createdAt', new Date(Date.now() - threeDays).toISOString())
      } finally {
        await sqlCommand.cleanup()
      }

      const { videoQuotaUsed, videoQuotaUsedDaily } = await servers[0].users.getMyQuotaUsed({ token })
      expect(videoQuotaUsed).to.equal(videoSize + trackSize)
      expect(videoQuotaUsedDaily).to.equal(trackSize)
    })

    it('Should count the audio tracks in the size of the video files', async function () {
      const getTotalSize = async () => {
        const { totalLocalVideoFilesSize } = await servers[0].stats.get({ useCache: false })

        return totalLocalVideoFilesSize
      }

      const before = await getTotalSize()
      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'fr', token })
      expect(await getTotalSize()).to.equal(before - trackSize)

      const { videoQuotaUsed } = await servers[0].users.getMyQuotaUsed({ token })
      expect(videoQuotaUsed).to.equal(videoSize)

      await addTrack({ videoId: videoUUID, language: 'fr', token })
    })

    it('Should check the size of the audio tracks when a user duplicates the video', async function () {
      this.timeout(60000)

      await servers[0].users.update({ userId, videoQuota: 2 * videoSize + trackSize + 1 })
      await servers[0].videos.duplicate({ id: videoUUID, token, expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413 })

      await servers[0].users.update({ userId, videoQuota: 2 * videoSize + 2 * trackSize + 1 })
      const { uuid } = await servers[0].videos.duplicate({ id: videoUUID, token })
      await waitJobs(servers)

      const { videoQuotaUsed } = await servers[0].users.getMyQuotaUsed({ token })
      expect(videoQuotaUsed).to.equal(2 * videoSize + 2 * trackSize)

      await servers[0].videos.remove({ id: uuid })
      await waitJobs(servers)
    })

    it('Should count the file that is waiting for its transcoding for a new owner, but not for a copy', async function () {
      this.timeout(120000)

      const { size: inputSize } = await stat(buildAbsoluteFixturePath('sample.ogg'))
      const { userId: receiverId, userChannelId: channelId } = await servers[0].users.generate('quota_pending')

      let copyUUID: string

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'de', fixture: 'sample.ogg', token })

        await servers[0].users.update({ userId: receiverId, videoQuota: videoSize + trackSize + 1 })
        await servers[0].videos.update({
          id: videoUUID,
          attributes: { channelId },
          expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413
        })

        await servers[0].users.update({ userId, videoQuota: 2 * videoSize + 2 * trackSize + inputSize + 1 })
        ;({ uuid: copyUUID } = await servers[0].videos.duplicate({ id: videoUUID, token }))

        await servers[0].users.update({ userId, videoQuota: -1 })
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'de', token })
      await servers[0].videos.remove({ id: copyUUID })
      await waitJobs(servers)
    })

    it('Should check the size of the audio tracks when a user receives the video', async function () {
      this.timeout(60000)

      const { userId: receiverId, token: receiverToken, userChannelId: channelId } = await servers[0].users.generate('quota_receiver')

      await servers[0].changeOwnership.createVideo({ videoId: videoUUID, username: 'quota_receiver', token })
      const { data: [ { id: ownershipId } ] } = await servers[0].changeOwnership.listVideos({ token: receiverToken })

      await servers[0].users.update({ userId: receiverId, videoQuota: videoSize + 1 })
      await servers[0].changeOwnership.acceptVideo({
        ownershipId,
        channelId,
        token: receiverToken,
        expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413
      })

      // Moderators can also move the video in the channel of another user
      await servers[0].changeOwnership.deleteVideo({ ownershipId, token })
      await servers[0].videos.update({
        id: videoUUID,
        attributes: { channelId },
        expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413
      })

      await servers[0].users.update({ userId: receiverId, videoQuota: videoSize + trackSize + 1 })
      await servers[0].videos.update({ id: videoUUID, attributes: { channelId } })

      const { videoQuotaUsed } = await servers[0].users.getMyQuotaUsed({ token: receiverToken })
      expect(videoQuotaUsed).to.equal(videoSize + trackSize)
    })
  })

  describe('Other features', function () {
    let userId: number
    let token: string

    before(async function () {
      ;({ userId, token } = await servers[0].users.generate('features_user'))
    })

    async function uploadWithTrack (name: string) {
      const { uuid } = await servers[0].videos.quickUpload({ name, token })
      await waitJobs(servers)

      await addTrack({ videoId: uuid, language: 'fr', token })
      expect(await listTracks(uuid)).to.have.lengthOf(1)

      return uuid
    }

    async function expectWithoutTracks (videoId: string) {
      for (const server of servers) {
        expect(await server.audioTracks.list({ videoId })).to.deep.equal({ total: 0, data: [] })
      }
    }

    it('Should delete the audio tracks when the file of the video is replaced', async function () {
      this.timeout(120000)

      await servers[0].config.enableFileUpdate()
      const videoId = await uploadWithTrack('replace')

      await servers[0].videos.replaceSourceFile({ videoId, token, fixture: 'video_short_360p.mp4' })
      await waitJobs(servers)

      await expectWithoutTracks(videoId)
    })

    it('Should delete the audio tracks when the video is edited in the studio', async function () {
      this.timeout(120000)

      await servers[0].config.enableStudio()
      const videoId = await uploadWithTrack('studio')

      await servers[0].videoStudio.createEditionTasks({ videoId, token, tasks: [ { name: 'cut', options: { start: 1, end: 3 } } ] })
      await waitJobs(servers)

      await expectWithoutTracks(videoId)
    })

    it('Should not have links to the audio tracks in the archive of the user', async function () {
      this.timeout(120000)

      await uploadWithTrack('export')

      await servers[0].config.enableUserExport()
      await servers[0].userExports.request({ userId, withVideoFiles: false })
      await servers[0].userExports.waitForCreation({ userId })

      const outbox = await parseAPOutbox(await downloadZIP(servers[0], userId))
      const { object } = findVideoObjectInOutbox(outbox, 'export')

      expect(object.audioTrack).to.deep.equal([])

      await servers[0].userExports.deleteAllArchives({ userId })
    })

    it('Should automatically block the video of a user when an audio track is added', async function () {
      this.timeout(120000)

      const { uuid } = await servers[0].videos.quickUpload({ name: 'auto block', token })
      await waitJobs(servers)

      await servers[0].config.enableAutoBlacklist()

      try {
        await addTrack({ videoId: uuid, language: 'fr', token })

        const video = await servers[0].videos.getWithToken({ id: uuid })
        expect(video.blacklisted).to.be.true
      } finally {
        await servers[0].config.disableAutoBlacklist()
      }

      await servers[0].videos.remove({ id: uuid })
    })
  })

  describe('On object storage', function () {
    if (areMockObjectStorageTestsDisabled()) return

    const objectStorage = new ObjectStorageCommand()

    before(async function () {
      this.timeout(120000)

      // We check that the directories are empty
      await servers[0].videos.removeAll()
      await waitJobs(servers)

      await objectStorage.prepareDefaultMockBuckets()

      await servers[0].kill()
      await servers[0].run(objectStorage.getDefaultMockConfig())
    })

    runSuite(() => objectStorage.getMockPlaylistBaseUrl())

    it('Should move the audio tracks between the storages', async function () {
      this.timeout(120000)

      await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: true })

      const videoUUID = await upload()
      await addTrack({ videoId: videoUUID, language: 'fr' })

      const check = (objectStorageBaseUrl?: string) => {
        return completeCheckAudioTracks({
          servers,
          videoUUID,
          audioTracks: [ { language: 'fr', label: 'French' } ],
          originalAudio: { name: 'Audio' },
          objectStorageBaseUrl
        })
      }

      await check(objectStorage.getMockPlaylistBaseUrl())

      for (const target of [ '--to-file-system', '--to-object-storage' ]) {
        const [ before ] = await listTracks(videoUUID)

        await servers[0].cli.execWithEnv(
          `npm run create-move-file-storage-job -- ${target} -v ${videoUUID}`,
          objectStorage.getDefaultMockConfig()
        )
        await waitJobs(servers)

        await check(
          target === '--to-object-storage'
            ? objectStorage.getMockPlaylistBaseUrl()
            : undefined
        )

        await makeRawRequest({ url: before.fileUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      }
    })

    after(async function () {
      await objectStorage.cleanupMock()
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
