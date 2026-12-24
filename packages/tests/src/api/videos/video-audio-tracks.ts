/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { getHLS, wait } from '@peertube/peertube-core-utils'
import { ffprobePromise } from '@peertube/peertube-ffmpeg'
import { HttpStatusCode, VideoAudioTrackState, VideoPrivacy, VideoResolution } from '@peertube/peertube-models'
import { areMockObjectStorageTestsDisabled } from '@peertube/peertube-node-utils'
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
import { completeCheckAudioTracks } from '@tests/shared/audio-tracks.js'
import { checkDirectoryIsEmpty, checkPersistentTmpIsEmpty, checkTmpIsEmpty } from '@tests/shared/directories.js'
import { completeCheckHlsPlaylist } from '@tests/shared/streaming-playlists.js'
import { expect } from 'chai'
import { readdir, writeFile } from 'fs/promises'
import { join } from 'path'

describe('Test video audio tracks', function () {
  let servers: PeerTubeServer[]
  let userToken: string

  async function upload (options: { fixture?: string, privacy?: typeof VideoPrivacy.PRIVATE } = {}) {
    const { uuid } = await servers[0].videos.upload({ attributes: { name: 'video', language: undefined, ...options } })
    await waitJobs(servers)

    return uuid
  }

  async function addTrack (options: { videoId: string, language: string, label?: string, fixture?: string }) {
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

    function checkTracks (audioTracks: { language: string, label: string }[], original: { name: string, language?: string } = originalAudio) {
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

    it('Should have different names in the playlist when two tracks have the same label', async function () {
      this.timeout(120000)

      await addTrack({ videoId: videoUUID, language: 'es', label: 'German' })

      const { streamingPlaylists } = await servers[0].videos.get({ id: videoUUID })
      const content = await servers[0].streamingPlaylists.get({ url: streamingPlaylists[0].playlistUrl })

      const names = [ ...content.matchAll(/TYPE=AUDIO,GROUP-ID="audio",NAME="([^"]+)"/g) ].map(m => m[1])
      expect(names).to.deep.equal([ 'German', 'Deutsche Fassung', 'German (3)', 'French' ])

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'es' })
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

    it('Should count the audio tracks in the quota of the user', async function () {
      this.timeout(120000)

      const { videoQuotaUsed: before } = await servers[0].users.getMyQuotaUsed()

      await addTrack({ videoId: videoUUID, language: 'pt' })

      const audioTrack = (await listTracks(videoUUID)).find(a => a.language.id === 'pt')
      const { videoQuotaUsed, videoQuotaUsedDaily } = await servers[0].users.getMyQuotaUsed()

      expect(videoQuotaUsed).to.equal(before + audioTrack.size)
      expect(videoQuotaUsedDaily).to.equal(videoQuotaUsed)

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })

      const { videoQuotaUsed: after } = await servers[0].users.getMyQuotaUsed()
      expect(after).to.equal(before)
    })

    it('Should not publish an audio track that is deleted before it is transcoded', async function () {
      this.timeout(120000)

      const { total: failedBefore } = await servers[0].jobs.list({ state: 'failed' })
      const directory = servers[0].getDirectoryPath(join('streaming-playlists', 'hls', videoUUID))
      const filesBefore = await readdir(directory)

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt' })
        await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'pt' })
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

    it('Should have a failed state if the transcoding failed, and accept another file', async function () {
      this.timeout(120000)

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'pt' })

        const directory = servers[0].getDirectoryPath('tmp-persistent')
        const inputFiles = await readdir(directory)
        expect(inputFiles).to.have.lengthOf(1)

        await writeFile(join(directory, inputFiles[0]), 'invalid audio')
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)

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
  })

  describe('On object storage', function () {
    if (areMockObjectStorageTestsDisabled()) return

    const objectStorage = new ObjectStorageCommand()

    before(async function () {
      this.timeout(120000)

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
