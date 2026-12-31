/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { HttpStatusCode, HttpStatusCodeType, ServerErrorCode, UserRole, VideoCreateResult, VideoPrivacy } from '@peertube/peertube-models'
import { buildAbsoluteFixturePath } from '@peertube/peertube-node-utils'
import {
  cleanupTests,
  createSingleServer,
  makeDeleteRequest,
  makeGetRequest,
  makeUploadRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { checkDirectoryIsEmpty, checkPersistentTmpIsEmpty } from '@tests/shared/directories.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'

describe('Test video audio tracks API validator', function () {
  const path = '/api/v1/videos/'

  let server: PeerTubeServer
  let userToken: string
  let editorToken: string
  let moderatorToken: string

  let video: VideoCreateResult
  let privateVideo: VideoCreateResult
  let webVideo: VideoCreateResult
  let passwordVideo: VideoCreateResult

  before(async function () {
    this.timeout(120000)

    server = await createSingleServer(1)

    await setAccessTokensToServers([ server ])
    await setDefaultVideoChannel([ server ])

    webVideo = await server.videos.quickUpload({ name: 'web video' })

    await server.config.enableTranscoding({ hls: true, webVideo: false, resolutions: 'min', splitAudioAndVideo: true })

    video = await server.videos.quickUpload({ name: 'video' })
    privateVideo = await server.videos.quickUpload({ name: 'private', privacy: VideoPrivacy.PRIVATE })
    passwordVideo = await server.videos.quickUpload({
      name: 'password',
      privacy: VideoPrivacy.PASSWORD_PROTECTED,
      videoPasswords: [ 'password' ]
    })

    userToken = await server.users.generateUserAndToken('user1')
    moderatorToken = await server.users.generateUserAndToken('moderator', UserRole.MODERATOR)
    editorToken = await server.channelCollaborators.createEditor('editor', 'root_channel')

    await waitJobs([ server ])
  })

  describe('When adding an audio track', function () {
    function add (options: {
      videoId?: string
      language?: string
      token?: string
      label?: string
      file?: string
      expectedStatus: HttpStatusCodeType
    }) {
      const { videoId, language, label, file, token, expectedStatus } = {
        videoId: video.uuid,
        language: 'fr',
        file: 'sample.ogg',
        token: server.accessToken,

        ...options
      }

      return makeUploadRequest({
        method: 'PUT',
        url: server.url,
        path: `${path}${videoId}/audio-tracks/${language}`,
        token,
        fields: { label },
        attaches: file
          ? { audiofile: buildAbsoluteFixturePath(file) }
          : {},
        expectedStatus
      })
    }

    async function checkBadRequest (options: Omit<Parameters<typeof add>[0], 'expectedStatus'>, error: string) {
      const { body } = await add({ ...options, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })

      expect(body.detail).to.include(error)
    }

    it('Should fail with an invalid video id', async function () {
      await checkBadRequest({ videoId: '4da6fde3-88f7-4d16-b119-108df563d0b06' }, 'videoId')
    })

    it('Should fail with an unknown video', async function () {
      await add({ videoId: '4da6fde3-88f7-4d16-b119-108df5630b06', expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should fail with an unknown language', async function () {
      for (const language of [ '15', 'toString', 'constructor' ]) {
        await checkBadRequest({ language }, 'audioTrackLanguage')
      }
    })

    it('Should fail with an invalid label', async function () {
      for (const label of [ '', '  ', 'a'.repeat(51), 'French\n#EXT-X-MEDIA:TYPE=AUDIO', 'French\r', 'French\u2028' ]) {
        await checkBadRequest({ label }, 'label')
      }
    })

    it('Should fail without access token', async function () {
      await makeUploadRequest({
        method: 'PUT',
        url: server.url,
        path: `${path}${video.uuid}/audio-tracks/fr`,
        fields: {},
        attaches: { audiofile: buildAbsoluteFixturePath('sample.ogg') },
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })
    })

    it('Should fail with a bad access token', async function () {
      await add({ token: 'blabla', expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    })

    it('Should fail with another user', async function () {
      await add({ token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    it('Should fail without file', async function () {
      await add({ file: null, expectedStatus: HttpStatusCode.UNSUPPORTED_MEDIA_TYPE_415 })
    })

    it('Should fail with an unsupported file', async function () {
      for (const file of [ 'subtitle-good1.vtt', 'avatar.png' ]) {
        await add({ file, expectedStatus: HttpStatusCode.UNSUPPORTED_MEDIA_TYPE_415 })
      }
    })

    it('Should fail with a file that does not contain a readable audio stream', async function () {
      for (const file of [ 'video_short_no_audio.mp4', 'video_short_fake.webm' ]) {
        await checkBadRequest({ file }, 'does not contain a readable audio stream')
      }
    })

    it('Should fail with a video that does not have an HLS playlist', async function () {
      await checkBadRequest({ videoId: webVideo.uuid }, 'without an HLS playlist that contains a video stream')
    })

    it('Should fail with a video that only has an audio stream', async function () {
      this.timeout(60000)

      const { uuid } = await server.videos.quickUpload({ name: 'audio only' })
      await waitJobs([ server ])

      const { streamingPlaylists } = await server.videos.get({ id: uuid })

      for (const file of streamingPlaylists[0].files.filter(f => f.hasVideo)) {
        await server.videos.removeHLSFile({ videoId: uuid, fileId: file.id })
      }
      await waitJobs([ server ])

      const { streamingPlaylists: after } = await server.videos.get({ id: uuid })
      expect(after[0].files.map(f => f.hasVideo)).to.deep.equal([ false ])

      await checkBadRequest({ videoId: uuid }, 'without an HLS playlist that contains a video stream')
    })

    it('Should fail if HLS transcoding is disabled', async function () {
      await server.config.enableTranscoding({ hls: false, webVideo: true, resolutions: 'min' })
      await checkBadRequest({}, 'HLS transcoding is disabled')

      await server.config.disableTranscoding()
      await checkBadRequest({}, 'HLS transcoding is disabled')

      await server.config.enableTranscoding({ hls: true, webVideo: false, resolutions: 'min', splitAudioAndVideo: true })
    })

    it('Should fail if the quota of the user is exceeded', async function () {
      this.timeout(60000)

      const token = await server.users.generateUserAndToken('user2')
      const { id: userId } = await server.users.getMyInfo({ token })

      const { uuid } = await server.videos.quickUpload({ name: 'quota', token })
      await waitJobs([ server ])

      await server.users.update({ userId, videoQuota: 1000 })

      const { body } = await add({ videoId: uuid, token, expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413 })
      expect(body.code).to.equal(ServerErrorCode.QUOTA_REACHED)
    })

    it('Should fail if the video is being transcoded', async function () {
      this.timeout(60000)

      const { uuid } = await server.videos.quickUpload({ name: 'transcoding' })
      await waitJobs([ server ])

      await server.jobs.pauseJobQueue()

      try {
        await server.videos.runTranscoding({ videoId: uuid, transcodingType: 'hls' })

        await add({ videoId: uuid, expectedStatus: HttpStatusCode.CONFLICT_409 })
      } finally {
        await server.jobs.resumeJobQueue()
      }

      await waitJobs([ server ])
    })

    it('Should fail if the additional resolutions of a published video are being transcoded', async function () {
      const sqlCommand = new SQLCommand(server)

      const setPendingTranscode = (pendingTranscode: number) => {
        return sqlCommand.updateQuery(
          `UPDATE "videoJobInfo" SET "pendingTranscode" = :pendingTranscode WHERE "videoId" = :videoId`,
          { pendingTranscode, videoId: video.id }
        )
      }

      try {
        await setPendingTranscode(1)

        const { body } = await add({ expectedStatus: HttpStatusCode.CONFLICT_409 })
        expect(body.code).to.equal(ServerErrorCode.VIDEO_ALREADY_BEING_TRANSCODED)
      } finally {
        await setPendingTranscode(0)
        await sqlCommand.cleanup()
      }
    })

    it('Should fail if the audio track of this language is being transcoded', async function () {
      this.timeout(60000)

      await server.jobs.pauseJobQueue()

      try {
        await add({ language: 'de', expectedStatus: HttpStatusCode.NO_CONTENT_204 })
        await add({ language: 'de', expectedStatus: HttpStatusCode.CONFLICT_409 })
        await add({ language: 'es', expectedStatus: HttpStatusCode.NO_CONTENT_204 })
      } finally {
        await server.jobs.resumeJobQueue()
      }

      await waitJobs([ server ])
    })

    it('Should have removed the files of refused requests', async function () {
      await checkDirectoryIsEmpty(server, 'tmp', [ 'plugins-global.css', 'hls', 'resumable-uploads' ])
      await checkPersistentTmpIsEmpty(server)
    })

    it('Should succeed with the correct parameters', async function () {
      this.timeout(120000)

      for (const token of [ server.accessToken, editorToken, moderatorToken ]) {
        await add({ token, label: 'My label', expectedStatus: HttpStatusCode.NO_CONTENT_204 })
        await waitJobs([ server ])
      }
    })
  })

  describe('When listing audio tracks', function () {
    it('Should fail with an invalid video id', async function () {
      const { body } = await makeGetRequest({
        url: server.url,
        path: path + '4da6fde3-88f7-4d16-b119-108df563d0b06/audio-tracks',
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })

      expect(body.detail).to.include('videoId')
    })

    it('Should fail with an unknown video', async function () {
      await makeGetRequest({
        url: server.url,
        path: path + '4da6fde3-88f7-4d16-b119-108df5630b06/audio-tracks',
        expectedStatus: HttpStatusCode.NOT_FOUND_404
      })
    })

    it('Should fail with a private video without token', async function () {
      await server.audioTracks.list({
        videoId: privateVideo.uuid,
        token: null,
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })
    })

    it('Should fail with a private video of another user', async function () {
      await server.audioTracks.list({ videoId: privateVideo.uuid, token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    it('Should fail with a password protected video without the correct password', async function () {
      await server.audioTracks.list({ videoId: passwordVideo.uuid, token: null, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })

      await server.audioTracks.list({
        videoId: passwordVideo.uuid,
        token: null,
        videoPassword: 'bad',
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should succeed with the correct parameters', async function () {
      await server.audioTracks.list({ videoId: video.shortUUID, token: null })
      await server.audioTracks.list({ videoId: webVideo.uuid, token: null })
      await server.audioTracks.list({ videoId: passwordVideo.uuid, token: null, videoPassword: 'password' })

      for (const token of [ server.accessToken, editorToken ]) {
        await server.audioTracks.list({ videoId: privateVideo.uuid, token })
      }
    })
  })

  describe('When deleting an audio track', function () {
    function remove (options: {
      videoId?: string
      language?: string
      token?: string
      expectedStatus: HttpStatusCodeType
    }) {
      const { videoId, language, token, expectedStatus } = {
        videoId: video.uuid,
        language: 'fr',
        token: server.accessToken,

        ...options
      }

      return makeDeleteRequest({
        url: server.url,
        path: `${path}${videoId}/audio-tracks/${language}`,
        token,
        expectedStatus
      })
    }

    it('Should fail with an invalid video id', async function () {
      const { body } = await remove({
        videoId: '4da6fde3-88f7-4d16-b119-108df563d0b06',
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })

      expect(body.detail).to.include('videoId')
    })

    it('Should fail with an unknown video', async function () {
      await remove({ videoId: '4da6fde3-88f7-4d16-b119-108df5630b06', expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should fail with an unknown language', async function () {
      const { body } = await remove({ language: '15', expectedStatus: HttpStatusCode.BAD_REQUEST_400 })

      expect(body.detail).to.include('audioTrackLanguage')
    })

    it('Should fail with a language that does not have an audio track', async function () {
      await remove({ language: 'ar', expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      await remove({ videoId: webVideo.uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should fail with a bad access token', async function () {
      await makeDeleteRequest({
        url: server.url,
        path: `${path}${video.uuid}/audio-tracks/fr`,
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })

      await remove({ token: 'coucou', expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    })

    it('Should fail with another user', async function () {
      await remove({ token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    it('Should succeed with the correct parameters', async function () {
      await remove({ language: 'fr', expectedStatus: HttpStatusCode.NO_CONTENT_204 })
      await remove({ language: 'de', token: editorToken, expectedStatus: HttpStatusCode.NO_CONTENT_204 })
      await remove({ language: 'es', token: moderatorToken, expectedStatus: HttpStatusCode.NO_CONTENT_204 })
    })
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
