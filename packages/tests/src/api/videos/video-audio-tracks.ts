/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { getHLS } from '@peertube/peertube-core-utils'
import { HttpStatusCode, VideoAudioTrackState, VideoPrivacy, VideoResolution } from '@peertube/peertube-models'
import { areMockObjectStorageTestsDisabled } from '@peertube/peertube-node-utils'
import { cleanupTests, makeRawRequest, ObjectStorageCommand, PeerTubeServer, waitJobs } from '@peertube/peertube-server-commands'
import {
  addAudioTrack,
  completeCheckAudioTracks,
  createAudioTrackServers,
  listAudioTracks,
  uploadVideoForTracks
} from '@tests/shared/audio-tracks.js'
import { checkDirectoryIsEmpty, checkPersistentTmpIsEmpty, checkTmpIsEmpty } from '@tests/shared/directories.js'
import { completeCheckHlsPlaylist } from '@tests/shared/streaming-playlists.js'
import { expect } from 'chai'
import { join } from 'path'

describe('Test video audio tracks', function () {
  let servers: PeerTubeServer[]
  let userToken: string

  before(async function () {
    this.timeout(120000)

    servers = await createAudioTrackServers()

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
      original: { name: string, language?: string }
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

      videoUUID = await uploadVideoForTracks(servers)
    })

    it('Should not have additional audio tracks by default', async function () {
      await checkTracks([], originalAudio)
    })

    it('Should add the audio of an audio file', async function () {
      this.timeout(120000)

      await addAudioTrack(servers, { videoId: videoUUID, language: 'de', label: german.label, fixture: 'sample.ogg' })

      await checkTracks([ german ], originalAudio)
    })

    it('Should add the audio of a video file and use the language as label', async function () {
      this.timeout(120000)

      await addAudioTrack(servers, { videoId: videoUUID, language: 'fr', fixture: 'video_short.mp4' })

      await checkTracks([ german, french ], originalAudio)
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

      await addAudioTrack(servers, { videoId: videoUUID, language: 'es', label: 'German (2)', fixture: 'sample.ogg' })
      await addAudioTrack(servers, { videoId: videoUUID, language: 'it', label: 'German', fixture: 'sample.ogg' })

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

      const before = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'de')

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'de', label: newGerman.label, fixture: 'video_short.mp4' })

        // Viewers can listen to the previous one in the meantime
        const during = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'de')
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
        const before = await listAudioTracks(servers, videoUUID)

        await servers[0].videos.update({ id: videoUUID, attributes: { privacy, language: null } })
        await waitJobs(servers)

        const after = await listAudioTracks(servers, videoUUID)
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

      await addAudioTrack(servers, { videoId: videoUUID, language: 'es', label, fixture: 'sample.ogg' })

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

      const deleted = (await listAudioTracks(servers, videoUUID)).find(a => a.language.id === 'de')

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'de' })
      await waitJobs(servers)

      await checkTracks([ french ], originalAudio)

      await makeRawRequest({ url: deleted.fileUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      await makeRawRequest({ url: deleted.playlistUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should duplicate the audio tracks of a video', async function () {
      this.timeout(120000)

      const { uuid } = await servers[0].videos.duplicate({ id: videoUUID })
      await waitJobs(servers)

      const sourceTracks = await listAudioTracks(servers, videoUUID)
      const copyTracks = await listAudioTracks(servers, uuid)

      expect(copyTracks.map(a => a.size)).to.deep.equal(sourceTracks.map(a => a.size))
      expect(copyTracks[0].fileUrl).to.not.equal(sourceTracks[0].fileUrl)

      await completeCheckAudioTracks({ servers: [ servers[0] ], videoUUID: uuid, audioTracks: [ french ], originalAudio })

      await servers[0].videos.remove({ id: uuid })
      await waitJobs(servers)
    })

    it('Should delete all the files with the video', async function () {
      this.timeout(60000)

      const [ audioTrack ] = await listAudioTracks(servers, videoUUID)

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

      videoUUID = await uploadVideoForTracks(servers)

      const { files: webVideoFiles, streamingPlaylists } = await servers[0].videos.get({ id: videoUUID })
      expect(streamingPlaylists[0].files.every(f => f.hasAudio && f.hasVideo)).to.be.true

      await addAudioTrack(servers, { videoId: videoUUID, language: 'fr', fixture: 'sample.ogg' })

      await checkTracks([ french ], originalAudio)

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

      await checkTracks([ french ], originalAudio)

      const hls = getHLS(await servers[0].videos.get({ id: videoUUID }))
      expect(hls.files.filter(f => f.hasVideo).some(f => f.hasAudio)).to.be.false
    })

    it('Should delete the audio tracks with the HLS playlist', async function () {
      this.timeout(120000)

      const [ audioTrack ] = await listAudioTracks(servers, videoUUID)

      await servers[0].videos.removeHLSPlaylist({ videoId: videoUUID })
      await waitJobs(servers)

      expect(await listAudioTracks(servers, videoUUID)).to.have.lengthOf(0)

      const { data } = await servers[1].audioTracks.list({ videoId: videoUUID })
      expect(data).to.have.lengthOf(0)

      await makeRawRequest({ url: audioTrack.fileUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should add an audio track to a video without audio', async function () {
      this.timeout(120000)

      videoUUID = await uploadVideoForTracks(servers, { fixture: 'video_short_no_audio.mp4' })

      await addAudioTrack(servers, { videoId: videoUUID, language: 'fr', fixture: 'sample.ogg' })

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

      const videoUUID = await uploadVideoForTracks(servers)
      await addAudioTrack(servers, { videoId: videoUUID, language: 'fr', fixture: 'sample.ogg' })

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
        const [ before ] = await listAudioTracks(servers, videoUUID)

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
