/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode } from '@peertube/peertube-models'
import {
  cleanupTests,
  createSingleServer,
  makeGetRequest,
  PeerTubeServer,
  setAccessTokensToServers
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test application behind a reverse proxy', function () {
  let server: PeerTubeServer
  let userAccessToken: string
  let videoId: string

  before(async function () {
    this.timeout(60000)

    const config = {
      rates_limit: {
        api: {
          max: 50,
          window: 5000
        },
        signup: {
          max: 3,
          window: 5000
        },
        signup_conflict: {
          max: 5,
          window: 5000
        },
        login: {
          max: 20
        }
      },
      signup: {
        limit: 20
      }
    }

    server = await createSingleServer(1, config)
    await setAccessTokensToServers([ server ])

    userAccessToken = await server.users.generateUserAndToken('user')

    const { uuid } = await server.videos.upload({ waitTorrentGeneration: false })
    videoId = uuid
  })

  function processViews () {
    return server.debug.sendCommand({ body: { command: 'process-video-stats-buffer' } })
  }

  it('Should view a video only once with the same IP by default', async function () {
    this.timeout(40000)

    await server.views.simulateView({ id: videoId })
    await server.views.simulateView({ id: videoId })

    await processViews()

    const video = await server.videos.get({ id: videoId })
    expect(video.views).to.equal(1)
  })

  it('Should view a video 2 times with the X-Forwarded-For header set', async function () {
    this.timeout(20000)

    await server.views.simulateView({ id: videoId, xForwardedFor: '0.0.0.1,127.0.0.1' })
    await server.views.simulateView({ id: videoId, xForwardedFor: '0.0.0.2,127.0.0.1' })

    await processViews()

    const video = await server.videos.get({ id: videoId })
    expect(video.views).to.equal(3)
  })

  it('Should view a video only once with the same client IP in the X-Forwarded-For header', async function () {
    this.timeout(20000)

    await server.views.simulateView({ id: videoId, xForwardedFor: '0.0.0.4,0.0.0.3,::ffff:127.0.0.1' })
    await server.views.simulateView({ id: videoId, xForwardedFor: '0.0.0.5,0.0.0.3,127.0.0.1' })

    await processViews()

    const video = await server.videos.get({ id: videoId })
    expect(video.views).to.equal(4)
  })

  it('Should view a video two times with a different client IP in the X-Forwarded-For header', async function () {
    this.timeout(20000)

    await server.views.simulateView({ id: videoId, xForwardedFor: '0.0.0.8,0.0.0.6,127.0.0.1' })
    await server.views.simulateView({ id: videoId, xForwardedFor: '0.0.0.8,0.0.0.7,127.0.0.1' })

    await processViews()

    const video = await server.videos.get({ id: videoId })
    expect(video.views).to.equal(6)
  })

  it('Should rate limit logins', async function () {
    this.timeout(30000)

    // Reset the API rate limit window
    await wait(7000)

    // Use an account that does not exist so the IP rate limiter is tested, not the per-account login lockout
    const user = { username: 'unknown-user', password: 'fail' }

    for (let i = 0; i < 18; i++) {
      await server.login.login({ user, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
    }

    await server.login.login({ user, expectedStatus: HttpStatusCode.TOO_MANY_REQUESTS_429 })
  })

  it('Should rate limit signup', async function () {
    for (let i = 0; i < 10; i++) {
      try {
        await server.registrations.register({ username: 'test' + i })
      } catch {
        // empty
      }
    }

    await server.registrations.register({ username: 'test42', expectedStatus: HttpStatusCode.TOO_MANY_REQUESTS_429 })
  })

  it('Should not rate limit failed signup', async function () {
    this.timeout(30000)

    await wait(7000)

    for (let i = 0; i < 3; i++) {
      await server.registrations.register({ username: 'test' + i, expectedStatus: HttpStatusCode.CONFLICT_409 })
    }

    await server.registrations.register({ username: 'test43', expectedStatus: HttpStatusCode.OK_200 })
  })

  it('Should rate limit signup conflicts', async function () {
    this.timeout(30000)

    await wait(7000)

    // Other failures are not taken into account
    for (let i = 0; i < 10; i++) {
      await server.registrations.register({ username: 'test' + i, password: 'a', expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
    }

    // Do not allow to know if an email is registered
    for (let i = 0; i < 5; i++) {
      await server.registrations.register({
        username: 'unknown_user_' + i,
        email: 'test43@example.com',
        expectedStatus: HttpStatusCode.CONFLICT_409
      })
    }

    await server.registrations.register({
      username: 'unknown_user_5',
      email: 'test43@example.com',
      expectedStatus: HttpStatusCode.TOO_MANY_REQUESTS_429
    })
    await server.registrations.register({ username: 'test44', expectedStatus: HttpStatusCode.TOO_MANY_REQUESTS_429 })

    await wait(7000)

    await server.registrations.register({ username: 'test44', expectedStatus: HttpStatusCode.OK_200 })
  })

  it('Should rate limit API calls', async function () {
    this.timeout(30000)

    await wait(7000)

    for (let i = 0; i < 100; i++) {
      try {
        await server.videos.get({ id: videoId })
      } catch {
        // don't care if it fails
      }
    }

    const res = await makeGetRequest({
      url: server.url,
      path: '/api/v1/videos/' + videoId,
      expectedStatus: HttpStatusCode.TOO_MANY_REQUESTS_429
    })

    expect(res.headers['content-type']).to.contain('application/problem+json')
    expect(res.body.status).to.equal(HttpStatusCode.TOO_MANY_REQUESTS_429)
    expect(res.body.detail).to.equal('Too many requests, please try again later.')
  })

  it('Should rate limit API calls with a user but not with an admin', async function () {
    await server.videos.get({ id: videoId, token: userAccessToken, expectedStatus: HttpStatusCode.TOO_MANY_REQUESTS_429 })

    await server.videos.get({ id: videoId, token: server.accessToken, expectedStatus: HttpStatusCode.OK_200 })
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
