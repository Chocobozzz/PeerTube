/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode, UserRole } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  makePostBodyRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test transcoding API validators', function () {
  let servers: PeerTubeServer[]

  let userToken: string
  let moderatorToken: string

  let remoteId: string
  let validId: string

  // ---------------------------------------------------------------

  before(async function () {
    this.timeout(240000)

    servers = await createMultipleServers(2)
    await setAccessTokensToServers(servers)

    await doubleFollow(servers[0], servers[1])

    userToken = await servers[0].users.generateUserAndToken('user', UserRole.USER)
    moderatorToken = await servers[0].users.generateUserAndToken('moderator', UserRole.MODERATOR)

    {
      const { uuid } = await servers[1].videos.quickUpload({ name: 'remote video' })
      remoteId = uuid
    }

    {
      const { uuid } = await servers[0].videos.quickUpload({ name: 'both 1' })
      validId = uuid
    }

    await waitJobs(servers)

    await servers[0].config.enableTranscoding()
  })

  it('Should not run transcoding of a unknown video', async function () {
    await servers[0].videos.runTranscoding({ videoId: 404, transcodingType: 'hls', expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    await servers[0].videos.runTranscoding({ videoId: 404, transcodingType: 'web-video', expectedStatus: HttpStatusCode.NOT_FOUND_404 })
  })

  it('Should not run transcoding of a remote video', async function () {
    const expectedStatus = HttpStatusCode.BAD_REQUEST_400

    await servers[0].videos.runTranscoding({ videoId: remoteId, transcodingType: 'hls', expectedStatus })
    await servers[0].videos.runTranscoding({ videoId: remoteId, transcodingType: 'web-video', expectedStatus })
  })

  it('Should not run transcoding by a non admin user', async function () {
    const expectedStatus = HttpStatusCode.FORBIDDEN_403

    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'hls', token: userToken, expectedStatus })
    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'web-video', token: moderatorToken, expectedStatus })
  })

  it('Should not run transcoding without transcoding type', async function () {
    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: undefined, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
  })

  it('Should not run transcoding with an incorrect transcoding type', async function () {
    const expectedStatus = HttpStatusCode.BAD_REQUEST_400

    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'toto' as any, expectedStatus })
  })

  it('Should not run transcoding if the instance disabled it', async function () {
    const expectedStatus = HttpStatusCode.BAD_REQUEST_400

    await servers[0].config.disableTranscoding()

    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'hls', expectedStatus })
    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'web-video', expectedStatus })
  })

  it('Should run transcoding', async function () {
    this.timeout(120_000)

    await servers[0].config.enableTranscoding()

    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'hls' })
    await waitJobs(servers)

    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'web-video', forceTranscoding: true })
    await waitJobs(servers)
  })

  it('Should not run transcoding on a video that is already being transcoded if forceTranscoding is not set', async function () {
    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'web-video' })

    const expectedStatus = HttpStatusCode.CONFLICT_409
    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'web-video', expectedStatus })

    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'web-video', forceTranscoding: true })
  })

  it('Should accept only one of several concurrent requests', async function () {
    this.timeout(120_000)

    for (const transcodingType of [ 'web-video', 'hls' ] as const) {
      await waitJobs(servers)

      const responses = await Promise.all(
        Array.from({ length: 5 }, () => {
          return makePostBodyRequest({
            url: servers[0].url,
            path: '/api/v1/videos/' + validId + '/transcoding',
            token: servers[0].accessToken,
            fields: { transcodingType },
            expectedStatus: null
          })
        })
      )

      expect(responses.map(r => r.status).sort((a, b) => a - b)).to.deep.equal([
        HttpStatusCode.NO_CONTENT_204,
        ...Array.from({ length: 4 }, () => HttpStatusCode.CONFLICT_409)
      ])
    }
  })

  it('Should not run transcoding between the audio job and the video jobs when audio and video are split', async function () {
    this.timeout(240_000)

    await waitJobs(servers)
    await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: true })

    await servers[0].videos.removeHLSPlaylist({ videoId: validId })
    await waitJobs(servers)

    await servers[0].videos.runTranscoding({ videoId: validId, transcodingType: 'hls' })

    let status: number

    do {
      await wait(25)

      const res = await makePostBodyRequest({
        url: servers[0].url,
        path: '/api/v1/videos/' + validId + '/transcoding',
        token: servers[0].accessToken,
        fields: { transcodingType: 'web-video' },
        expectedStatus: null
      })

      status = res.status
    } while (status === HttpStatusCode.CONFLICT_409)

    expect(status).to.equal(HttpStatusCode.NO_CONTENT_204)

    // The new request must only be accepted when all the HLS resolutions have been generated
    const { streamingPlaylists } = await servers[0].videos.get({ id: validId })
    expect(streamingPlaylists).to.have.lengthOf(1)
    expect(streamingPlaylists[0].files.map(f => f.resolution.id)).to.have.members([ 720, 240, 0 ])
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
