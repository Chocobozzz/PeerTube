/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { getAllFiles, wait } from '@peertube/peertube-core-utils'
import {
  HttpStatusCode,
  HttpStatusCodeType,
  LiveVideo,
  UserRole,
  VideoDetails,
  VideoPrivacy,
  VideoPrivacyType,
  VideoResolution
} from '@peertube/peertube-models'
import {
  cleanupTests,
  createSingleServer,
  findExternalSavedVideo,
  makeRawRequest,
  PeerTubeServer,
  sendRTMPStream,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  stopFfmpeg,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expectStartWith } from '@tests/shared/checks.js'
import { magnetUriDecode, parseTorrentVideo } from '@tests/shared/p2p.js'
import { checkVideoFileTokenReinjection } from '@tests/shared/streaming-playlists.js'
import { expect } from 'chai'
import { get } from 'http'
import { basename } from 'path'

describe('Test video static file privacy', function () {
  let server: PeerTubeServer
  let editorToken: string
  let userToken: string

  before(async function () {
    this.timeout(50000)

    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])
    await setDefaultVideoChannel([ server ])

    userToken = await server.users.generateUserAndToken('user')
    editorToken = await server.channelCollaborators.createEditor('editor', 'root_channel')
  })

  describe('VOD static file path', function () {
    function runSuite () {
      async function checkPrivateFiles (uuid: string) {
        const video = await server.videos.getWithToken({ id: uuid })

        for (const file of video.files) {
          expect(file.fileDownloadUrl).to.not.include('/private/')
          expectStartWith(file.fileUrl, server.url + '/static/web-videos/private/')

          const torrent = await parseTorrentVideo(server, file)
          expect(torrent.urlList).to.have.lengthOf(0)

          const magnet = await magnetUriDecode(file.magnetUri)
          expect(magnet.urlList).to.have.lengthOf(0)

          await makeRawRequest({ url: file.fileUrl, token: server.accessToken, expectedStatus: HttpStatusCode.OK_200 })
        }

        const hls = video.streamingPlaylists[0]
        if (hls) {
          expectStartWith(hls.playlistUrl, server.url + '/static/streaming-playlists/hls/private/')
          expectStartWith(hls.segmentsSha256Url, server.url + '/static/streaming-playlists/hls/private/')

          await makeRawRequest({ url: hls.playlistUrl, token: server.accessToken, expectedStatus: HttpStatusCode.OK_200 })
          await makeRawRequest({ url: hls.segmentsSha256Url, token: server.accessToken, expectedStatus: HttpStatusCode.OK_200 })
        }
      }

      async function checkPublicFiles (uuid: string) {
        const video = await server.videos.get({ id: uuid })

        for (const file of getAllFiles(video)) {
          expect(file.fileDownloadUrl).to.not.include('/private/')
          expect(file.fileUrl).to.not.include('/private/')

          const torrent = await parseTorrentVideo(server, file)
          expect(torrent.urlList[0]).to.not.include('private')

          const magnet = await magnetUriDecode(file.magnetUri)
          expect(magnet.urlList[0]).to.not.include('private')

          await makeRawRequest({ url: file.fileUrl, expectedStatus: HttpStatusCode.OK_200 })
          await makeRawRequest({ url: torrent.urlList[0], expectedStatus: HttpStatusCode.OK_200 })
          await makeRawRequest({ url: magnet.urlList[0], expectedStatus: HttpStatusCode.OK_200 })
        }

        const hls = video.streamingPlaylists[0]
        if (hls) {
          expect(hls.playlistUrl).to.not.include('private')
          expect(hls.segmentsSha256Url).to.not.include('private')

          await makeRawRequest({ url: hls.playlistUrl, expectedStatus: HttpStatusCode.OK_200 })
          await makeRawRequest({ url: hls.segmentsSha256Url, expectedStatus: HttpStatusCode.OK_200 })
        }
      }

      it('Should upload a private/internal/password protected video and have a private static path', async function () {
        this.timeout(120000)

        for (const privacy of [ VideoPrivacy.PRIVATE, VideoPrivacy.INTERNAL ]) {
          const { uuid } = await server.videos.quickUpload({ name: 'video', privacy })
          await waitJobs([ server ])

          await checkPrivateFiles(uuid)
        }

        const { uuid } = await server.videos.quickUpload({
          name: 'video',
          privacy: VideoPrivacy.PASSWORD_PROTECTED,
          videoPasswords: [ 'my super password' ]
        })
        await waitJobs([ server ])

        await checkPrivateFiles(uuid)
      })

      it('Should upload a public video and update it as private/internal to have a private static path', async function () {
        this.timeout(120000)

        for (const privacy of [ VideoPrivacy.PRIVATE, VideoPrivacy.INTERNAL ]) {
          const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.PUBLIC })
          await waitJobs([ server ])

          await server.videos.update({ id: uuid, attributes: { privacy } })
          await waitJobs([ server ])

          await checkPrivateFiles(uuid)
        }
      })

      it('Should upload a private video and update it to unlisted to have a public static path', async function () {
        this.timeout(120000)

        const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.PRIVATE })
        await waitJobs([ server ])

        await server.videos.update({ id: uuid, attributes: { privacy: VideoPrivacy.UNLISTED } })
        await waitJobs([ server ])

        await checkPublicFiles(uuid)
      })

      it('Should upload an internal video and update it to internal unlisted to have a public static path', async function () {
        this.timeout(120000)

        const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.INTERNAL })
        await waitJobs([ server ])

        await server.videos.update({ id: uuid, attributes: { privacy: VideoPrivacy.INTERNAL_UNLISTED } })
        await waitJobs([ server ])

        await checkPublicFiles(uuid)
      })

      it('Should upload an internal video and update it to public to have a public static path', async function () {
        this.timeout(120000)

        const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.INTERNAL })
        await waitJobs([ server ])

        await server.videos.update({ id: uuid, attributes: { privacy: VideoPrivacy.PUBLIC } })
        await waitJobs([ server ])

        await checkPublicFiles(uuid)
      })

      it('Should upload an internal video and schedule a public publish', async function () {
        this.timeout(120000)

        const attributes = {
          name: 'video',
          privacy: VideoPrivacy.PRIVATE,
          scheduleUpdate: {
            updateAt: new Date(Date.now() + 1000).toISOString(),
            privacy: VideoPrivacy.PUBLIC
          }
        }

        const { uuid } = await server.videos.upload({ attributes })

        await waitJobs([ server ])
        await wait(1000)
        await server.debug.sendCommand({ body: { command: 'process-update-videos-scheduler' } })

        await waitJobs([ server ])

        await checkPublicFiles(uuid)
      })
    }

    describe('Without transcoding', function () {
      runSuite()
    })

    describe('With transcoding', function () {
      before(async function () {
        await server.config.enableMinimumTranscoding()
      })

      runSuite()
    })
  })

  describe('VOD static file right check', function () {
    let unrelatedFileToken: string

    async function checkVideoFiles (options: {
      id: string
      expectedStatus: HttpStatusCodeType
      token: string
      videoFileToken: string
      videoPassword?: string
    }) {
      const { id, expectedStatus, token, videoFileToken, videoPassword } = options

      const video = await server.videos.getWithToken({ id })

      for (const file of getAllFiles(video)) {
        for (const url of [ file.fileUrl, file.fileDownloadUrl ]) {
          await makeRawRequest({ url, token, expectedStatus })

          await makeRawRequest({ url, query: { videoFileToken }, expectedStatus })

          if (videoPassword) {
            const headers = { 'x-peertube-video-password': videoPassword }
            await makeRawRequest({ url, headers, expectedStatus })
          }
        }
      }

      const hls = video.streamingPlaylists[0]

      for (const url of [ hls.playlistUrl, hls.segmentsSha256Url ]) {
        await makeRawRequest({ url, token, expectedStatus })
        await makeRawRequest({ url, query: { videoFileToken }, expectedStatus })

        if (videoPassword) {
          const headers = { 'x-peertube-video-password': videoPassword }
          await makeRawRequest({ url, token: null, headers, expectedStatus })
        }
      }
    }

    before(async function () {
      await server.config.enableMinimumTranscoding()

      const { uuid } = await server.videos.quickUpload({ name: 'another video' })
      unrelatedFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid })
    })

    it('Should not be able to access a private video files without user token and file token', async function () {
      this.timeout(120000)

      const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.PRIVATE })
      await waitJobs([ server ])

      await checkVideoFiles({ id: uuid, expectedStatus: HttpStatusCode.UNAUTHORIZED_401, token: null, videoFileToken: null })
    })

    it('Should not be able to access password protected video files without user token, file token and password', async function () {
      this.timeout(120000)
      const videoPassword = 'my super password'

      const { uuid } = await server.videos.quickUpload({
        name: 'password protected video',
        privacy: VideoPrivacy.PASSWORD_PROTECTED,
        videoPasswords: [ videoPassword ]
      })
      await waitJobs([ server ])

      await checkVideoFiles({
        id: uuid,
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401,
        token: null,
        videoFileToken: null,
        videoPassword: null
      })
    })

    it('Should not be able to access an password video files with incorrect user token, file token and password', async function () {
      this.timeout(120000)
      const videoPassword = 'my super password'

      const { uuid } = await server.videos.quickUpload({
        name: 'password protected video',
        privacy: VideoPrivacy.PASSWORD_PROTECTED,
        videoPasswords: [ videoPassword ]
      })
      await waitJobs([ server ])

      await checkVideoFiles({
        id: uuid,
        expectedStatus: HttpStatusCode.FORBIDDEN_403,
        token: userToken,
        videoFileToken: unrelatedFileToken,
        videoPassword: 'incorrectPassword'
      })
    })

    it('Should not be able to access an private video files without appropriate user token and file token', async function () {
      this.timeout(120000)

      const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.PRIVATE })
      await waitJobs([ server ])

      await checkVideoFiles({
        id: uuid,
        expectedStatus: HttpStatusCode.FORBIDDEN_403,
        token: userToken,
        videoFileToken: unrelatedFileToken
      })
    })

    it('Should be able to access a private video files with appropriate user token or file token', async function () {
      this.timeout(120000)

      const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.PRIVATE })
      await waitJobs([ server ])

      for (const token of [ server.accessToken, editorToken ]) {
        const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token })

        await checkVideoFiles({ id: uuid, expectedStatus: HttpStatusCode.OK_200, token, videoFileToken })
      }
    })

    it('Should be able to access a password protected video files with appropriate user token or file token', async function () {
      this.timeout(120000)
      const videoPassword = 'my super password'

      const { uuid } = await server.videos.quickUpload({
        name: 'video',
        privacy: VideoPrivacy.PASSWORD_PROTECTED,
        videoPasswords: [ videoPassword ]
      })

      const videoFileToken = await server.videoToken.getVideoFileToken({ token: null, videoId: uuid, videoPassword })

      await waitJobs([ server ])

      await checkVideoFiles({ id: uuid, expectedStatus: HttpStatusCode.OK_200, token: server.accessToken, videoFileToken, videoPassword })
      await checkVideoFiles({ id: uuid, expectedStatus: HttpStatusCode.OK_200, token: editorToken, videoFileToken, videoPassword })
    })

    it('Should not reuse the access check of a public web video file for a private HLS file', async function () {
      this.timeout(120000)

      const { uuid: publicUUID } = await server.videos.quickUpload({ name: 'public video' })
      const { uuid: privateUUID } = await server.videos.quickUpload({ name: 'private video', privacy: VideoPrivacy.PRIVATE })
      await waitJobs([ server ])

      const publicVideo = await server.videos.get({ id: publicUUID })
      const privateVideo = await server.videos.getWithToken({ id: privateUUID })

      const publicFilename = basename(publicVideo.files[0].fileUrl)
      const privateHLSPath = new URL(privateVideo.streamingPlaylists[0].playlistUrl).pathname

      const webVideoPath = '/static/web-videos/private/' + publicFilename
      await makeRawRequest({
        url: server.url + webVideoPath,
        query: { a: 'x-' + privateUUID },
        headers: { 'x-peertube-video-password': 'x' },
        expectedStatus: HttpStatusCode.NOT_FOUND_404
      })

      await makeRawRequest({
        url: server.url + privateHLSPath,
        headers: { 'x-peertube-video-password': 'x-' + webVideoPath + '?a=x' },
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })
    })

    it('Should reinject video file token', async function () {
      this.timeout(120000)

      const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.PRIVATE })

      const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid })
      await waitJobs([ server ])

      {
        const video = await server.videos.getWithToken({ id: uuid })
        const hls = video.streamingPlaylists[0]
        const query = { videoFileToken }
        const { text } = await makeRawRequest({ url: hls.playlistUrl, query, expectedStatus: HttpStatusCode.OK_200 })

        expect(text).to.not.include(videoFileToken)
      }

      {
        await checkVideoFileTokenReinjection({
          server,
          videoUUID: uuid,
          videoFileToken,
          resolutions: [ 240, 720 ],
          isLive: false
        })
      }
    })

    it('Should be able to access a private video of another user with an admin user token or file token', async function () {
      this.timeout(120000)

      const { uuid } = await server.videos.quickUpload({ name: 'video', token: userToken, privacy: VideoPrivacy.PRIVATE })
      const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid })

      await waitJobs([ server ])

      await checkVideoFiles({ id: uuid, expectedStatus: HttpStatusCode.OK_200, token: server.accessToken, videoFileToken })
    })

    it('Should refuse the file token of a user that lost the right to see the video', async function () {
      this.timeout(120000)

      const { token: adminToken, userId } = await server.users.generate('admin_to_demote', UserRole.ADMINISTRATOR)

      const { uuid } = await server.videos.quickUpload({ name: 'video', token: userToken, privacy: VideoPrivacy.PRIVATE })
      await waitJobs([ server ])

      const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: adminToken })

      const video = await server.videos.getWithToken({ id: uuid })
      const url = video.files[0].fileUrl

      await makeRawRequest({ url, query: { videoFileToken }, expectedStatus: HttpStatusCode.OK_200 })

      await server.users.update({ userId, role: UserRole.USER })

      // Wait for the expiration of the access decision cached for a few seconds
      await wait(11000)

      await makeRawRequest({ url, query: { videoFileToken }, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    describe('Revoked user tokens', function () {
      let url: string
      let uuid: string

      before(async function () {
        this.timeout(120000)

        // Any logged in user can see an internal video
        const video = await server.videos.quickUpload({ name: 'internal video', privacy: VideoPrivacy.INTERNAL })
        uuid = video.uuid

        await waitJobs([ server ])

        url = (await server.videos.getWithToken({ id: uuid })).files[0].fileUrl
      })

      it('Should refuse the file tokens of a blocked user or of the sessions revoked by a password change', async function () {
        this.timeout(120000)

        const { token: blockedToken, userId: blockedUserId } = await server.users.generate('user_to_block')
        const { token: passwordToken } = await server.users.generate('user_changing_password')
        const otherSessionToken = await server.login.getAccessToken({ username: 'user_changing_password', password: 'password' })

        const blockedFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: blockedToken })
        const passwordFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: passwordToken })
        const otherSessionFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: otherSessionToken })

        for (const videoFileToken of [ blockedFileToken, passwordFileToken, otherSessionFileToken ]) {
          await makeRawRequest({ url, query: { videoFileToken }, expectedStatus: HttpStatusCode.OK_200 })
        }

        await server.users.banUser({ userId: blockedUserId })
        await server.users.updateMe({ token: passwordToken, currentPassword: 'password', password: 'new password' })

        await wait(11000)

        for (const videoFileToken of [ blockedFileToken, otherSessionFileToken ]) {
          await makeRawRequest({ url, query: { videoFileToken }, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
        }

        // The session that changed the password is kept, and so are its file tokens
        await makeRawRequest({ url, query: { videoFileToken: passwordFileToken }, expectedStatus: HttpStatusCode.OK_200 })

        {
          await server.users.unbanUser({ userId: blockedUserId })
          await makeRawRequest({ url, query: { videoFileToken: blockedFileToken }, expectedStatus: HttpStatusCode.FORBIDDEN_403 })

          const newToken = await server.login.getAccessToken({ username: 'user_to_block', password: 'password' })
          const newVideoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: newToken })
          await makeRawRequest({ url, query: { videoFileToken: newVideoFileToken }, expectedStatus: HttpStatusCode.OK_200 })
        }

        {
          const newVideoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: passwordToken })
          await makeRawRequest({ url, query: { videoFileToken: newVideoFileToken }, expectedStatus: HttpStatusCode.OK_200 })
        }
      })
    })

    describe('Revoked video tokens', function () {
      async function uploadVideo (attributes: { privacy: VideoPrivacyType, videoPasswords?: string[] }) {
        const { uuid } = await server.videos.quickUpload({ name: 'video', ...attributes })
        await waitJobs([ server ])

        return uuid
      }

      async function checkWebVideoFile (uuid: string, videoFileToken: string, expectedStatus: HttpStatusCodeType) {
        const video = await server.videos.getWithToken({ id: uuid })

        await makeRawRequest({ url: video.files[0].fileUrl, query: { videoFileToken }, expectedStatus })
      }

      async function checkHLSFiles (uuid: string, videoFileToken: string, expectedStatus: HttpStatusCodeType) {
        const video = await server.videos.getWithToken({ id: uuid })
        const hls = video.streamingPlaylists[0]

        for (const url of [ hls.playlistUrl, hls.segmentsSha256Url, hls.files[0].fileUrl ]) {
          await makeRawRequest({ url, query: { videoFileToken }, expectedStatus })
        }
      }

      it('Should keep the file tokens of a password protected video if its passwords did not change', async function () {
        this.timeout(120000)

        const uuid = await uploadVideo({ privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ 'password 1', 'password 2' ] })

        const anonymousFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: null, videoPassword: 'password 1' })
        const userFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: userToken, videoPassword: 'password 1' })

        for (const videoFileToken of [ anonymousFileToken, userFileToken ]) {
          await checkWebVideoFile(uuid, videoFileToken, HttpStatusCode.OK_200)
        }

        await server.videoPasswords.updateAll({ videoId: uuid, passwords: [ 'password 2', 'password 1' ] })
        await server.videos.update({
          id: uuid,
          attributes: { privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ 'password 1', 'password 2' ] }
        })
        await server.videoPasswords.addOne({ videoId: uuid, password: 'password 3' })

        for (const videoFileToken of [ anonymousFileToken, userFileToken ]) {
          await checkHLSFiles(uuid, videoFileToken, HttpStatusCode.OK_200)
        }
      })

      it('Should refuse the file tokens of a password protected video after its passwords are replaced', async function () {
        this.timeout(120000)

        const uuid = await uploadVideo({ privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ 'password 1', 'password 2' ] })

        const anonymousFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: null, videoPassword: 'password 1' })
        const userFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: userToken, videoPassword: 'password 1' })
        const ownerFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid })

        for (const videoFileToken of [ anonymousFileToken, userFileToken, ownerFileToken ]) {
          await checkWebVideoFile(uuid, videoFileToken, HttpStatusCode.OK_200)
        }

        await server.videoPasswords.updateAll({ videoId: uuid, passwords: [ 'password 2', 'password 3' ] })

        for (const videoFileToken of [ anonymousFileToken, userFileToken, ownerFileToken ]) {
          await checkHLSFiles(uuid, videoFileToken, HttpStatusCode.FORBIDDEN_403)
        }

        await server.videoToken.create({
          videoId: uuid,
          token: null,
          videoPassword: 'password 1',
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })

        {
          const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: null, videoPassword: 'password 2' })
          await checkHLSFiles(uuid, videoFileToken, HttpStatusCode.OK_200)
        }

        {
          const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid })
          await checkHLSFiles(uuid, videoFileToken, HttpStatusCode.OK_200)
        }
      })

      it('Should refuse the file tokens of a password protected video after one of its passwords is deleted', async function () {
        this.timeout(120000)

        const uuid = await uploadVideo({ privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ 'password 1', 'password 2' ] })

        const anonymousFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: null, videoPassword: 'password 1' })
        await checkWebVideoFile(uuid, anonymousFileToken, HttpStatusCode.OK_200)

        const { data } = await server.videoPasswords.list({ videoId: uuid })
        const password = data.find(p => p.password === 'password 1')
        await server.videoPasswords.remove({ videoId: uuid, id: password.id })

        await checkHLSFiles(uuid, anonymousFileToken, HttpStatusCode.FORBIDDEN_403)

        const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: null, videoPassword: 'password 2' })
        await checkHLSFiles(uuid, videoFileToken, HttpStatusCode.OK_200)
      })

      it('Should refuse the file tokens of a password protected video after its passwords are updated with the video', async function () {
        this.timeout(120000)

        const uuid = await uploadVideo({ privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ 'password 1' ] })

        const anonymousFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: null, videoPassword: 'password 1' })
        await checkWebVideoFile(uuid, anonymousFileToken, HttpStatusCode.OK_200)

        await server.videos.update({ id: uuid, attributes: { privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ 'password 2' ] } })

        await checkHLSFiles(uuid, anonymousFileToken, HttpStatusCode.FORBIDDEN_403)
      })

      it('Should refuse the file tokens generated before a video becomes password protected', async function () {
        this.timeout(120000)

        // Any logged in user can see an internal video and get a file token
        const uuid = await uploadVideo({ privacy: VideoPrivacy.INTERNAL })

        const userFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: userToken })
        await checkWebVideoFile(uuid, userFileToken, HttpStatusCode.OK_200)

        await server.videos.update({ id: uuid, attributes: { privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ 'password 1' ] } })

        await checkHLSFiles(uuid, userFileToken, HttpStatusCode.FORBIDDEN_403)

        const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: userToken, videoPassword: 'password 1' })
        await checkHLSFiles(uuid, videoFileToken, HttpStatusCode.OK_200)
      })
    })
  })

  describe('Live static file path and check', function () {
    let normalLiveId: string
    let normalLive: LiveVideo

    let permanentLiveId: string
    let permanentLive: LiveVideo

    let passwordProtectedLiveId: string
    let passwordProtectedLive: LiveVideo

    const correctPassword = 'my super password'

    let unrelatedFileToken: string

    async function checkLiveFiles (options: { live: LiveVideo, liveId: string, videoPassword?: string }) {
      const { live, liveId, videoPassword } = options
      const ffmpegCommand = sendRTMPStream({ rtmpBaseUrl: live.rtmpUrl, streamKey: live.streamKey })
      await server.live.waitUntilPublished({ videoId: liveId })

      const video = await server.videos.getWithToken({ id: liveId })

      const fileToken = await server.videoToken.getVideoFileToken({ videoId: video.uuid })
      const editorFileToken = await server.videoToken.getVideoFileToken({ videoId: video.uuid, token: editorToken })

      const hls = video.streamingPlaylists[0]

      for (const url of [ hls.playlistUrl, hls.segmentsSha256Url ]) {
        expectStartWith(url, server.url + '/static/streaming-playlists/hls/private/')

        await makeRawRequest({ url, token: server.accessToken, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url, query: { videoFileToken: fileToken }, expectedStatus: HttpStatusCode.OK_200 })

        await makeRawRequest({ url, token: editorToken, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url, query: { videoFileToken: editorFileToken }, expectedStatus: HttpStatusCode.OK_200 })

        await makeRawRequest({ url, token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
        await makeRawRequest({ url, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
        await makeRawRequest({ url, query: { videoFileToken: unrelatedFileToken }, expectedStatus: HttpStatusCode.FORBIDDEN_403 })

        if (videoPassword) {
          await makeRawRequest({ url, headers: { 'x-peertube-video-password': videoPassword }, expectedStatus: HttpStatusCode.OK_200 })
          await makeRawRequest({
            url,
            headers: { 'x-peertube-video-password': 'incorrectPassword' },
            expectedStatus: HttpStatusCode.FORBIDDEN_403
          })
        }
      }

      await stopFfmpeg(ffmpegCommand)
    }

    async function checkReplay (replay: VideoDetails) {
      const fileToken = await server.videoToken.getVideoFileToken({ videoId: replay.uuid })
      const editorFileToken = await server.videoToken.getVideoFileToken({ videoId: replay.uuid, token: editorToken })

      const hls = replay.streamingPlaylists[0]
      expect(hls.files).to.not.have.lengthOf(0)

      for (const file of hls.files) {
        await makeRawRequest({ url: file.fileUrl, token: server.accessToken, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url: file.fileUrl, query: { videoFileToken: fileToken }, expectedStatus: HttpStatusCode.OK_200 })

        await makeRawRequest({ url: file.fileUrl, token: editorToken, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url: file.fileUrl, query: { videoFileToken: editorFileToken }, expectedStatus: HttpStatusCode.OK_200 })

        await makeRawRequest({ url: file.fileUrl, token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
        await makeRawRequest({ url: file.fileUrl, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
        await makeRawRequest({
          url: file.fileUrl,
          query: { videoFileToken: unrelatedFileToken },
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })
      }

      for (const url of [ hls.playlistUrl, hls.segmentsSha256Url ]) {
        expectStartWith(url, server.url + '/static/streaming-playlists/hls/private/')

        await makeRawRequest({ url, token: server.accessToken, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url, query: { videoFileToken: fileToken }, expectedStatus: HttpStatusCode.OK_200 })

        await makeRawRequest({ url, token: editorToken, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url, query: { videoFileToken: editorFileToken }, expectedStatus: HttpStatusCode.OK_200 })

        await makeRawRequest({ url, token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
        await makeRawRequest({ url, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
        await makeRawRequest({ url, query: { videoFileToken: unrelatedFileToken }, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
      }
    }

    before(async function () {
      await server.config.enableMinimumTranscoding()

      const { uuid } = await server.videos.quickUpload({ name: 'another video' })
      unrelatedFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid })

      await server.config.enableLive({
        allowReplay: true,
        transcoding: true,
        resolutions: 'min'
      })

      {
        const { video, live } = await server.live.quickCreate({
          saveReplay: true,
          permanentLive: false,
          privacy: VideoPrivacy.PRIVATE
        })
        normalLiveId = video.uuid
        normalLive = live
      }

      {
        const { video, live } = await server.live.quickCreate({
          saveReplay: true,
          permanentLive: true,
          privacy: VideoPrivacy.PRIVATE
        })
        permanentLiveId = video.uuid
        permanentLive = live
      }

      {
        const { video, live } = await server.live.quickCreate({
          saveReplay: false,
          permanentLive: false,
          privacy: VideoPrivacy.PASSWORD_PROTECTED,
          videoPasswords: [ correctPassword ]
        })
        passwordProtectedLiveId = video.uuid
        passwordProtectedLive = live
      }
    })

    it('Should create a private normal live and have a private static path', async function () {
      this.timeout(240000)

      await checkLiveFiles({ live: normalLive, liveId: normalLiveId })
    })

    it('Should create a private permanent live and have a private static path', async function () {
      this.timeout(240000)

      await checkLiveFiles({ live: permanentLive, liveId: permanentLiveId })
    })

    it('Should create a password protected live and have a private static path', async function () {
      this.timeout(240000)

      await checkLiveFiles({ live: passwordProtectedLive, liveId: passwordProtectedLiveId, videoPassword: correctPassword })
    })

    it('Should reinject video file token on permanent live', async function () {
      this.timeout(240000)

      const ffmpegCommand = sendRTMPStream({ rtmpBaseUrl: permanentLive.rtmpUrl, streamKey: permanentLive.streamKey })
      await server.live.waitUntilPublished({ videoId: permanentLiveId })

      const video = await server.videos.getWithToken({ id: permanentLiveId })
      const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: video.uuid })
      const hls = video.streamingPlaylists[0]

      {
        const query = { videoFileToken }
        const { text } = await makeRawRequest({ url: hls.playlistUrl, query, expectedStatus: HttpStatusCode.OK_200 })

        expect(text).to.not.include(videoFileToken)
      }

      {
        await checkVideoFileTokenReinjection({
          server,
          videoUUID: permanentLiveId,
          videoFileToken,
          resolutions: [ VideoResolution.H_720P, VideoResolution.H_240P ],
          isLive: true
        })
      }

      await stopFfmpeg(ffmpegCommand)
    })

    it('Should have created a replay of the normal live with a private static path', async function () {
      this.timeout(240000)

      await server.live.waitUntilReplacedByReplay({ videoId: normalLiveId })

      const replay = await server.videos.getWithToken({ id: normalLiveId })
      await checkReplay(replay)
    })

    it('Should have created a replay of the permanent live with a private static path', async function () {
      this.timeout(240000)

      await server.live.waitUntilWaiting({ videoId: permanentLiveId })
      await waitJobs([ server ])

      const replayFromList = await findExternalSavedVideo(server, permanentLiveId)
      const replay = await server.videos.getWithToken({ id: replayFromList.id })

      await checkReplay(replay)
    })
  })

  describe('Alternative spellings of private paths', function () {
    // Use a raw request: URL parsers normalize some of these paths
    function getStatus (path: string) {
      return new Promise<number>((resolve, reject) => {
        get({ host: server.hostname, port: server.port, path }, res => {
          res.resume()
          resolve(res.statusCode)
        }).on('error', reject)
      })
    }

    it('Should not serve private files through the public static routes', async function () {
      this.timeout(120000)

      await server.config.enableMinimumTranscoding()

      const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.PRIVATE })
      await waitJobs([ server ])

      const video = await server.videos.getWithToken({ id: uuid })

      const fileUrls = [ video.files[0].fileUrl, video.streamingPlaylists[0].files[0].fileUrl ]

      for (const fileUrl of fileUrls) {
        const path = new URL(fileUrl).pathname

        expect(await getStatus(path)).to.equal(HttpStatusCode.UNAUTHORIZED_401)

        for (const spelling of [ '%70rivate', '/private', '%2Fprivate', 'x/../private', 'x/%2e%2e/private', 'x/..%2Fprivate' ]) {
          expect(await getStatus(path.replace('private', spelling)), spelling).to.equal(HttpStatusCode.NOT_FOUND_404)
        }
      }
    })
  })

  describe('With static file right check disabled', function () {
    let videoUUID: string

    before(async function () {
      this.timeout(240000)

      await server.kill()

      await server.run({
        static_files: {
          private_files_require_auth: false
        }
      })

      const { uuid } = await server.videos.quickUpload({ name: 'video', privacy: VideoPrivacy.INTERNAL })
      videoUUID = uuid

      await waitJobs([ server ])
    })

    it('Should not check auth for private static files', async function () {
      const video = await server.videos.getWithToken({ id: videoUUID })

      for (const file of getAllFiles(video)) {
        await makeRawRequest({ url: file.fileUrl, expectedStatus: HttpStatusCode.OK_200 })
      }

      const hls = video.streamingPlaylists[0]
      await makeRawRequest({ url: hls.playlistUrl, expectedStatus: HttpStatusCode.OK_200 })
      await makeRawRequest({ url: hls.segmentsSha256Url, expectedStatus: HttpStatusCode.OK_200 })
    })
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
