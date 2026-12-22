import { getHLS } from '@peertube/peertube-core-utils'
import { HttpStatusCode, VideoPrivacy } from '@peertube/peertube-models'
import {
  PeerTubeServer,
  cleanupTests,
  createSingleServer,
  makeGetRequest,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test generate download API validator', function () {
  let server: PeerTubeServer

  before(async function () {
    this.timeout(120000)

    server = await createSingleServer(1, { download_generate_video: { max_parallel_downloads: 2 } })
    await setAccessTokensToServers([ server ])
    await setDefaultVideoChannel([ server ])
  })

  describe('Download rights', function () {
    let userFileToken: string
    let editorFileToken: string

    let videoId: string
    let videoFileIds: number[]

    let userToken: string
    let anotherUserToken: string
    let editorToken: string

    before(async function () {
      this.timeout(60000)

      userToken = await server.users.generateUserAndToken('user')
      anotherUserToken = await server.users.generateUserAndToken('another_user')
      editorToken = await server.channelCollaborators.createEditor('editor', 'user_channel')

      const { uuid } = await server.videos.quickUpload({ name: 'video', token: userToken, privacy: VideoPrivacy.PRIVATE })
      videoId = uuid

      userFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: userToken })
      editorFileToken = await server.videoToken.getVideoFileToken({ videoId: uuid, token: editorToken })

      const video = await server.videos.getWithToken({ id: uuid })
      videoFileIds = [ video.files[0].id ]

      await waitJobs([ server ])
    })

    it('Should fail without user token or video file token', async function () {
      await server.videos.generateDownload({ videoId, videoFileIds, token: null, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    })

    it('Should fail with an invalid user token', async function () {
      await server.videos.generateDownload({ videoId, videoFileIds, token: 'toto', expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    })

    it('Should fail with an invalid video file token', async function () {
      const query = { videoFileToken: 'toto' }

      await server.videos.generateDownload({ videoId, videoFileIds, token: null, query, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    it('Should fail with user token of another user', async function () {
      await server.videos.generateDownload({ videoId, videoFileIds, token: anotherUserToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    it('Should fail with video file token of another video', async function () {
      const { uuid: otherVideo } = await server.videos.quickUpload({ name: 'other video', token: userToken })
      const videoFileToken = await server.videoToken.getVideoFileToken({ videoId: otherVideo, token: userToken })
      const query = { videoFileToken }

      await server.videos.generateDownload({ videoId, videoFileIds, token: null, query, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    it('Should succeed with a valid user token', async function () {
      for (const token of [ server.accessToken, userToken, editorToken ]) {
        await server.videos.generateDownload({ videoId, videoFileIds, token })
      }
    })

    it('Should succeed with a valid query token', async function () {
      await server.videos.generateDownload({ videoId, videoFileIds, token: null, query: { videoFileToken: userFileToken } })
      await server.videos.generateDownload({ videoId, videoFileIds, token: null, query: { videoFileToken: editorFileToken } })
    })
  })

  describe('Download params', function () {
    let videoId: string
    let videoStreamIds: number[]
    let audioStreamId: number

    before(async function () {
      this.timeout(60000)

      await server.config.enableMinimumTranscoding({ hls: true, splitAudioAndVideo: true })

      const { uuid } = await server.videos.quickUpload({ name: 'video' })
      videoId = uuid

      await waitJobs([ server ])

      const video = await server.videos.get({ id: uuid })

      videoStreamIds = getHLS(video).files.filter(f => !f.hasAudio).map(f => f.id)
      audioStreamId = getHLS(video).files.find(f => !!f.hasAudio).id
    })

    it('Should fail with invalid video id', async function () {
      await server.videos.generateDownload({ videoId: 42, videoFileIds: [ 41 ], expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should fail with invalid videoFileIds query', async function () {
      const tests = [
        undefined,
        [],
        [ 40, 41, 42 ]
      ]

      for (const videoFileIds of tests) {
        await server.videos.generateDownload({ videoId, videoFileIds, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
      }
    })

    it('Should fail with multiple video files', async function () {
      const videoFileIds = videoStreamIds

      await server.videos.generateDownload({ videoId, videoFileIds, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
    })

    it('Should succeed with the correct params', async function () {
      const videoFileIds = [ audioStreamId, videoStreamIds[0] ]

      await server.videos.generateDownload({ videoId, videoFileIds })
    })
  })

  describe('Download rate limit', function () {
    let videoId: string
    let fileId: number

    before(async function () {
      this.timeout(60000)

      await server.kill()

      await server.run({
        download_generate_video: {
          max_parallel_downloads: 2
        }
      })

      const { uuid } = await server.videos.quickUpload({ name: 'video' })
      videoId = uuid
      await waitJobs([ server ])

      const video = await server.videos.get({ id: uuid })
      fileId = video.files[0].id
    })

    it('Should succeed with a single download', async function () {
      const videoFileIds = [ fileId ]

      for (let i = 0; i < 3; i++) {
        await server.videos.generateDownload({ videoId, videoFileIds })
      }
    })

    it('Should fail with too many parallel downloads', async function () {
      const videoFileIds = [ fileId ]

      const results = await Promise.all(
        Array.from({ length: 10 }, () => {
          return makeGetRequest({
            url: server.url,
            path: '/download/videos/generate/' + videoId,
            query: { videoFileIds },
            token: server.accessToken,
            expectedStatus: null
          })
        })
      )

      const statuses = results.map(r => r.status)
      expect(statuses.filter(s => s !== HttpStatusCode.OK_200 && s !== HttpStatusCode.TOO_MANY_REQUESTS_429)).to.have.lengthOf(0)

      expect(statuses).to.include(HttpStatusCode.OK_200)
      expect(statuses).to.include(HttpStatusCode.TOO_MANY_REQUESTS_429)
    })
  })

  describe('Crawlers', function () {
    const crawlerUserAgents = [
      'meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)'
    ]

    const otherUserAgents = [
      'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
      'curl/8.17.0',

      // Podcast apps and directories
      'AntennaPod/3.10.0',
      'iTMS',
      'Podcasts/1555.2.1 CFNetwork/1335.0.3 Darwin/21.6.0',
      'AppleCoreMedia/1.0.0.21E236 (iPhone; U; CPU OS 17_4 like Mac OS X; fr_fr)',
      'Spotify/1.0',
      'PocketCasts/1.0 (Pocket Casts Feed Parser; +http://pocketcasts.com/)',
      'Overcast/1.0 Podcast Sync (+http://overcast.fm/)',
      'Podcastindex.org/1.0',

      // Feed readers
      'Feedly/1.0 (+http://www.feedly.com/fetcher.html; 1 subscribers)',
      'FeedFetcher-Google; (+http://www.google.com/feedfetcher.html)'
    ]

    let videoId: string
    let videoFileIds: number[]

    before(async function () {
      this.timeout(60000)

      const { uuid } = await server.videos.quickUpload({ name: 'crawlers' })
      videoId = uuid

      await waitJobs([ server ])

      const video = await server.videos.get({ id: uuid })
      videoFileIds = [ video.files[0].id ]
    })

    it('Should refuse crawlers by default', async function () {
      for (const userAgent of crawlerUserAgents) {
        await server.videos.generateDownload({
          videoId,
          videoFileIds,
          headers: { 'User-Agent': userAgent },
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })
      }
    })

    it('Should not refuse browsers, podcast apps and feed readers', async function () {
      for (const userAgent of otherUserAgents) {
        await server.videos.generateDownload({ videoId, videoFileIds, headers: { 'User-Agent': userAgent } })
      }
    })

    it('Should not refuse crawlers if disabled by the admin', async function () {
      this.timeout(60000)

      await server.kill()
      await server.run({ download_generate_video: { max_parallel_downloads: 2, block_crawlers: false } })

      for (const userAgent of crawlerUserAgents) {
        await server.videos.generateDownload({ videoId, videoFileIds, headers: { 'User-Agent': userAgent } })
      }
    })
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
