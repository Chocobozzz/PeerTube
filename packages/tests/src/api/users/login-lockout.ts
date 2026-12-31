/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode, PeerTubeProblemDocument, ServerErrorCode } from '@peertube/peertube-models'
import {
  cleanupTests,
  ConfigCommand,
  createSingleServer,
  PeerTubeServer,
  setAccessTokensToServers,
  TwoFactorCommand,
  waitJobs
} from '@peertube/peertube-server-commands'
import { MockSmtpServer } from '@tests/shared/mock-servers/mock-email.js'
import { expect } from 'chai'

describe('Test login lockout', function () {
  let server: PeerTubeServer

  const userUsername = 'user1'
  const userEmail = userUsername + '@example.com'
  let userId: number
  let userPassword: string
  let userToken: string

  const emails: object[] = []
  let emailPort: number

  // Sync with rates_limit.login_lockout in config/test.yaml (window is 5 seconds on a test instance)
  const maxFailures = 10
  const maxFailuresPerIP = 3
  const lifetimeMs = 5000

  // A locked account must return the exact same error as invalid credentials: a distinct status/code here
  // would let an attacker use the lockout itself as a username-enumeration oracle
  function expectGenericInvalidGrant (body: PeerTubeProblemDocument) {
    expect(body.code).to.equal(ServerErrorCode.INVALID_GRANT)
  }

  function expectLockedAccountEmailsCount (count: number) {
    expect(emails).to.have.lengthOf(count)
    if (count === 0) return

    const email = emails[count - 1]
    expect(email['to'][0]['address']).to.equal(userEmail)
    expect(email['subject']).to.contain('temporarily locked')
    expect(email['text']).to.contain(userUsername)
  }

  // A single IP's failures only count towards the account lock up to maxFailuresPerIP, so spread
  // failures across a new fake IP every maxFailuresPerIP calls to actually reach the account threshold
  function xForwardedForAt (index: number) {
    const ipIndex = Math.floor(index / maxFailuresPerIP) + 1

    return `0.0.0.${ipIndex},127.0.0.1`
  }

  async function failLogin (password: string, otpToken?: string, xForwardedFor?: string) {
    const { body } = await server.login.loginAndGetResponse({
      user: { username: userUsername, password },
      otpToken,
      xForwardedFor,
      expectedStatus: HttpStatusCode.BAD_REQUEST_400
    })

    return body as unknown as PeerTubeProblemDocument
  }

  async function failLoginsSpreadOverIPs (count: number, password: string, otpToken?: string) {
    for (let i = 0; i < count; i++) {
      await failLogin(password, otpToken, xForwardedForAt(i))
    }
  }

  // Even with the correct password/OTP, a locked account must still be rejected, with a body
  // indistinguishable from a plain wrong-credentials response (see expectGenericInvalidGrant)
  async function expectLockedLogin (password: string, otpToken?: string) {
    const { body } = await server.login.loginAndGetResponse({
      user: { username: userUsername, password },
      otpToken,
      expectedStatus: HttpStatusCode.BAD_REQUEST_400
    })

    expectGenericInvalidGrant(body)
  }

  async function getMedianFailedLoginDuration (username: string) {
    const durations: number[] = []

    for (let i = 0; i < 9; i++) {
      const start = performance.now()

      await server.login.loginAndGetResponse({
        user: { username, password: 'invalid password' },
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })

      durations.push(performance.now() - start)
    }

    return durations.sort((a, b) => a - b)[4]
  }

  async function expectSameFailedLoginDuration (username: string, existingUsername: string) {
    const existing = await getMedianFailedLoginDuration(existingUsername)
    const tested = await getMedianFailedLoginDuration(username)

    expect(tested, `${username}: ${tested}ms, ${existingUsername}: ${existing}ms`).to.be.greaterThan(existing / 2)
  }

  before(async function () {
    this.timeout(30000)

    emailPort = await MockSmtpServer.Instance.collectEmails(emails)

    // Increase the IP based login rate limit so this test only triggers the per-account lockout
    server = await createSingleServer(1, {
      rates_limit: {
        login: {
          window: '5 minutes',
          max: 1000
        }
      },
      ...ConfigCommand.getEmailOverrideConfig(emailPort)
    })

    await setAccessTokensToServers([ server ])

    const res = await server.users.generate(userUsername)
    userId = res.userId
    userPassword = res.password
    userToken = res.token
  })

  it('Should not lock the account below the failure threshold', async function () {
    this.timeout(30000)

    await failLoginsSpreadOverIPs(maxFailures - 1, 'invalid password')

    await server.login.login({
      user: { username: userUsername, password: userPassword },
      expectedStatus: HttpStatusCode.OK_200
    })

    await waitJobs(server)
    expectLockedAccountEmailsCount(0)
  })

  it('Should have reset the counter on successful login', async function () {
    this.timeout(30000)

    await failLoginsSpreadOverIPs(maxFailures - 1, 'invalid password')

    await server.login.login({
      user: { username: userUsername, password: userPassword },
      expectedStatus: HttpStatusCode.OK_200
    })

    await waitJobs(server)
    expectLockedAccountEmailsCount(0)
  })

  it('Should not lock the account from a single IP alone', async function () {
    this.timeout(30000)

    for (let i = 0; i < maxFailures * 2; i++) {
      await failLogin('invalid password')
    }

    await server.login.login({
      user: { username: userUsername, password: userPassword },
      expectedStatus: HttpStatusCode.OK_200
    })

    await waitJobs(server)
    expectLockedAccountEmailsCount(0)
  })

  it('Should not lock the account from a single IPv6 subnet alone', async function () {
    this.timeout(30000)

    for (let i = 0; i < maxFailures * 2; i++) {
      await failLogin('invalid password', undefined, `2001:db8:0:1::${i + 1},127.0.0.1`)
    }

    await server.login.login({
      user: { username: userUsername, password: userPassword },
      expectedStatus: HttpStatusCode.OK_200
    })

    await waitJobs(server)
    expectLockedAccountEmailsCount(0)
  })

  it('Should not reveal that an account does not exist with the response time', async function () {
    this.timeout(30000)

    await expectSameFailedLoginDuration('a-username-that-does-not-exist', 'root')
    await expectSameFailedLoginDuration('does-not-exist@example.com', 'root')
  })

  it('Should lock the account after too many failures without leaking it over HTTP', async function () {
    this.timeout(30000)

    const { body: unknownUserBody } = await server.login.loginAndGetResponse({
      user: { username: 'a-username-that-does-not-exist', password: 'whatever' },
      expectedStatus: HttpStatusCode.BAD_REQUEST_400
    })

    await failLoginsSpreadOverIPs(maxFailures, 'invalid password')

    // Even with the correct password
    await expectLockedLogin(userPassword)

    // And of course with an invalid one
    await expectLockedLogin('invalid password')

    // The locked-account error must be indistinguishable from the "unknown username" one: same status,
    // same generic code, same message. Otherwise the lockout itself becomes a username-enumeration oracle
    const { body: lockedBody } = await server.login.loginAndGetResponse({
      user: { username: userUsername, password: userPassword },
      expectedStatus: HttpStatusCode.BAD_REQUEST_400
    })

    const unknownUserProblem = unknownUserBody as unknown as PeerTubeProblemDocument
    const lockedProblem = lockedBody as unknown as PeerTubeProblemDocument

    expectGenericInvalidGrant(unknownUserProblem)
    expectGenericInvalidGrant(lockedProblem)
    expect(lockedProblem.detail).to.equal(unknownUserProblem.detail)

    await expectSameFailedLoginDuration(userUsername, 'root')

    await waitJobs(server)

    // The lock is real, it is just not observable over HTTP: only the account owner's email reveals it
    expectLockedAccountEmailsCount(1)
  })

  it('Should unlock the account after the lockout expired', async function () {
    this.timeout(30000)

    await wait(lifetimeMs + 2000)

    await server.login.login({
      user: { username: userUsername, password: userPassword },
      expectedStatus: HttpStatusCode.OK_200
    })
  })

  it('Should also lock the account on OTP failures', async function () {
    this.timeout(60000)

    // Enable two factor auth
    const { otpRequest } = await server.twoFactor.request({ userId, token: userToken, currentPassword: userPassword })
    await server.twoFactor.confirmRequest({
      userId,
      token: userToken,
      otpToken: TwoFactorCommand.buildOTP({ secret: otpRequest.secret }).generate(),
      requestToken: otpRequest.requestToken
    })

    for (let i = 0; i < maxFailures; i++) {
      const body = await failLogin(userPassword, '123456', xForwardedForAt(i))
      expect(body.code).to.equal(ServerErrorCode.INVALID_TWO_FACTOR)
    }

    // Locked, even with the correct password and OTP token, and still the same generic error
    await expectLockedLogin(userPassword, TwoFactorCommand.buildOTP({ secret: otpRequest.secret }).generate())

    await wait(lifetimeMs + 2000)

    await server.login.loginAndGetResponse({
      user: { username: userUsername, password: userPassword },
      otpToken: TwoFactorCommand.buildOTP({ secret: otpRequest.secret }).generate(),
      expectedStatus: HttpStatusCode.OK_200
    })

    await waitJobs(server)

    // The previous lock (password failures) already sent 1 email, this OTP-triggered lock sends a 2nd one
    expectLockedAccountEmailsCount(2)
  })

  it('Should not exceed the failure threshold with parallel requests', async function () {
    this.timeout(30000)

    await wait(lifetimeMs + 2000)

    await Promise.all(
      Array.from({ length: maxFailures * 2 }, (_, i) => failLogin('invalid password', undefined, xForwardedForAt(i * maxFailuresPerIP)))
    )

    await waitJobs(server)

    // Every failure above the threshold would send another email
    expectLockedAccountEmailsCount(3)

    await wait(lifetimeMs + 2000)
  })

  // Login lockout is disabled by default
  describe('When login lockout is disabled', function () {
    it('Should never lock an account however many failures it gets', async function () {
      this.timeout(30000)

      await server.kill()
      await server.run({
        rates_limit: {
          login: { window: '5 minutes', max: 1000 },
          login_lockout: { enabled: false }
        },
        ...ConfigCommand.getEmailOverrideConfig(emailPort)
      })

      const { password: otherUserPassword } = await server.users.generate('user2')

      const emailsCountBefore = emails.length

      for (let i = 0; i < maxFailures * 2; i++) {
        await server.login.loginAndGetResponse({
          user: { username: 'user2', password: 'invalid password' },
          xForwardedFor: xForwardedForAt(i),
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      }

      await server.login.login({
        user: { username: 'user2', password: otherUserPassword },
        expectedStatus: HttpStatusCode.OK_200
      })

      await waitJobs(server)

      expect(emails).to.have.lengthOf(emailsCountBefore)
    })

    it('Should still limit invalid OTP codes per account', async function () {
      this.timeout(60000)

      const { userId: otherUserId, token: otherUserToken, password: otherUserPassword } = await server.users.generate('user_otp')

      const { otpRequest } = await server.twoFactor.request({
        userId: otherUserId,
        token: otherUserToken,
        currentPassword: otherUserPassword
      })
      await server.twoFactor.confirmRequest({
        userId: otherUserId,
        token: otherUserToken,
        otpToken: TwoFactorCommand.buildOTP({ secret: otpRequest.secret }).generate(),
        requestToken: otpRequest.requestToken
      })

      const login = (otpToken: string, i = 0) => {
        return server.login.loginAndGetResponse({
          user: { username: 'user_otp', password: otherUserPassword },
          otpToken,
          xForwardedFor: xForwardedForAt(i),
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        }).then(({ body }) => body as unknown as PeerTubeProblemDocument)
      }

      // Sync with OTP.MAX_ATTEMPTS: parallel requests must not exceed it
      const bodies = await Promise.all(Array.from({ length: 12 }, (_, i) => login('123456', i)))
      for (const body of bodies) {
        expect(body.code).to.equal(ServerErrorCode.INVALID_TWO_FACTOR)
      }
      expect(bodies.filter(b => b.detail.includes('Too many'))).to.have.lengthOf(2)

      // Even with the right code
      {
        const body = await login(TwoFactorCommand.buildOTP({ secret: otpRequest.secret }).generate())
        expect(body.detail).to.contain('Too many')
      }

      // Sync with OTP.ATTEMPTS_WINDOW_MS of a test instance
      await wait(7000)

      await server.login.loginAndGetResponse({
        user: { username: 'user_otp', password: otherUserPassword },
        otpToken: TwoFactorCommand.buildOTP({ secret: otpRequest.secret }).generate(),
        expectedStatus: HttpStatusCode.OK_200
      })
    })
  })

  describe('When root auth is disabled', function () {
    it('Should not send a login lockout notification for repeated failed root logins', async function () {
      this.timeout(30000)

      await server.kill()
      await server.run({
        user: { disable_root_auth: true },
        rates_limit: {
          login: { window: '5 minutes', max: 1000 }
        },
        ...ConfigCommand.getEmailOverrideConfig(emailPort)
      })

      const emailsCountBefore = emails.length

      for (let i = 0; i < maxFailures * 2; i++) {
        const { body } = await server.login.loginAndGetResponse({
          user: { username: 'root', password: 'whatever password' },
          xForwardedFor: xForwardedForAt(i),
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })

        expectGenericInvalidGrant(body)
      }

      await expectSameFailedLoginDuration('root', userUsername)

      // Can't use waitJobs because root tokens were invalidated
      await wait(2000)

      expect(emails).to.have.lengthOf(emailsCountBefore)
    })
  })

  after(async function () {
    await MockSmtpServer.Instance.kill()

    await cleanupTests([ server ])
  })
})
