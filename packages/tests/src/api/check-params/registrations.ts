import { omit } from '@peertube/peertube-core-utils'
import { HttpStatusCode, HttpStatusCodeType, UserRegistrationState, UserRole } from '@peertube/peertube-models'
import { checkBadCountPagination, checkBadSort, checkBadStartPagination } from '@tests/shared/checks.js'
import {
  cleanupTests,
  createSingleServer,
  makeGetRequest,
  makePostBodyRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultAccountAvatar,
  setDefaultChannelAvatar
} from '@peertube/peertube-server-commands'

describe('Test registrations API validators', function () {
  let server: PeerTubeServer
  let userToken: string
  let moderatorToken: string

  // ---------------------------------------------------------------

  before(async function () {
    this.timeout(30000)

    server = await createSingleServer(1)

    await setAccessTokensToServers([ server ])
    await setDefaultAccountAvatar([ server ])
    await setDefaultChannelAvatar([ server ])

    await server.config.enableSignup(false)
    ;({ token: moderatorToken } = await server.users.generate('moderator', UserRole.MODERATOR))
    ;({ token: userToken } = await server.users.generate('user', UserRole.USER))
  })

  describe('Register', function () {
    const registrationPath = '/api/v1/users/register'
    const registrationRequestPath = '/api/v1/users/registrations/request'

    const baseCorrectParams = {
      username: 'user3',
      displayName: 'super user',
      email: 'test3@example.com',
      password: 'my super password',
      registrationReason: 'my super registration reason'
    }

    describe('When registering a new user or requesting user registration', function () {
      async function check (fields: any, expectedStatus: HttpStatusCodeType = HttpStatusCode.BAD_REQUEST_400) {
        await server.config.enableSignup(false)
        await makePostBodyRequest({ url: server.url, path: registrationPath, fields, expectedStatus })

        await server.config.enableSignup(true)
        await makePostBodyRequest({ url: server.url, path: registrationRequestPath, fields, expectedStatus })
      }

      it('Should fail with a too small username', async function () {
        const fields = { ...baseCorrectParams, username: '' }

        await check(fields)
      })

      it('Should fail with a too long username', async function () {
        const fields = { ...baseCorrectParams, username: 'super'.repeat(50) }

        await check(fields)
      })

      it('Should fail with an incorrect username', async function () {
        const fields = { ...baseCorrectParams, username: 'my username' }

        await check(fields)
      })

      it('Should fail with a missing email', async function () {
        const fields = omit(baseCorrectParams, [ 'email' ])

        await check(fields)
      })

      it('Should fail with an invalid email', async function () {
        const fields = { ...baseCorrectParams, email: 'test_example.com' }

        await check(fields)
      })

      it('Should fail with a too small password', async function () {
        const fields = { ...baseCorrectParams, password: 'bla' }

        await check(fields)
      })

      it('Should fail with a too long password', async function () {
        const fields = { ...baseCorrectParams, password: 'super'.repeat(61) }

        await check(fields)
      })

      it('Should fail if we register a user with the same username', async function () {
        const fields = { ...baseCorrectParams, username: 'root' }

        await check(fields, HttpStatusCode.CONFLICT_409)
      })

      it('Should fail with a "peertube" username', async function () {
        const fields = { ...baseCorrectParams, username: 'peertube' }

        await check(fields, HttpStatusCode.CONFLICT_409)
      })

      it('Should fail if we register a user with the same email', async function () {
        const emails = [
          'admin' + server.internalServerNumber + '@example.com',
          'Admin' + server.internalServerNumber + '@example.com'
        ]

        for (const email of emails) {
          const fields = { ...baseCorrectParams, email }

          await check(fields, HttpStatusCode.CONFLICT_409)
        }
      })

      it('Should fail with a bad display name', async function () {
        const fields = { ...baseCorrectParams, displayName: 'a'.repeat(150) }

        await check(fields)
      })

      it('Should fail with a bad channel name', async function () {
        const fields = { ...baseCorrectParams, channel: { name: '[]azf', displayName: 'toto' } }

        await check(fields)
      })

      it('Should fail with a bad channel display name', async function () {
        const fields = { ...baseCorrectParams, channel: { name: 'toto', displayName: '' } }

        await check(fields)
      })

      it('Should fail with a bad signup client', async function () {
        const fields = { ...baseCorrectParams, signupClient: 'my-app' }

        await check(fields)
      })

      it('Should fail with a channel name that is the same as username', async function () {
        const source = { username: 'super_user', channel: { name: 'super_user', displayName: 'display name' } }
        const fields = { ...baseCorrectParams, ...source }

        await check(fields)
      })

      it('Should fail with an existing channel', async function () {
        const attributes = { name: 'existing_channel', displayName: 'hello', description: 'super description' }
        await server.channels.create({ attributes })

        const fields = { ...baseCorrectParams, channel: { name: 'existing_channel', displayName: 'toto' } }

        await check(fields, HttpStatusCode.CONFLICT_409)
      })

      it('Should fail on a server with registration disabled', async function () {
        this.timeout(60000)

        await server.config.updateExistingConfig({
          newConfig: {
            signup: {
              enabled: false
            }
          }
        })

        await server.registrations.register({ username: 'user4', expectedStatus: HttpStatusCode.FORBIDDEN_403 })
        await server.registrations.requestRegistration({
          username: 'user4',
          registrationReason: 'reason',
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })
      })

      it('Should fail if the user limit is reached', async function () {
        this.timeout(60000)

        const { total } = await server.users.list()

        await server.config.enableSignup(false, total)
        await server.registrations.register({ username: 'user42', expectedStatus: HttpStatusCode.FORBIDDEN_403 })

        await server.config.enableSignup(true, total)
        await server.registrations.requestRegistration({
          username: 'user42',
          registrationReason: 'reason',
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })
      })

      it('Should succeed if the user limit is not reached', async function () {
        this.timeout(60000)

        const { total } = await server.users.list()

        await server.config.enableSignup(false, total + 1)
        await server.registrations.register({ username: 'user43', expectedStatus: HttpStatusCode.OK_200 })

        await server.config.enableSignup(true, total + 2)
        await server.registrations.register({
          username: 'user44',
          registrationReason: 'reason',
          expectedStatus: HttpStatusCode.OK_200
        })
      })
    })

    describe('On direct registration', function () {
      it('Should succeed with the correct params', async function () {
        await server.config.enableSignup(false)

        const fields = {
          username: 'user_direct_1',
          displayName: 'super user direct 1',
          email: 'user_direct_1@example.com',
          password: 'my super password',
          channel: { name: 'super_user_direct_1_channel', displayName: 'super user direct 1 channel' }
        }

        await makePostBodyRequest({ url: server.url, path: registrationPath, fields, expectedStatus: HttpStatusCode.OK_200 })
      })

      it('Should fail if the instance requires approval', async function () {
        this.timeout(60000)

        await server.config.enableSignup(true)
        await server.registrations.register({ username: 'user42', expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
      })
    })

    describe('On registration request', function () {
      before(async function () {
        this.timeout(60000)

        await server.config.enableSignup(true)
      })

      it('Should fail with an invalid registration reason', async function () {
        for (const registrationReason of [ '', 't', 't'.repeat(5000) ]) {
          await server.registrations.requestRegistration({
            username: 'user_request_1',
            registrationReason,
            expectedStatus: HttpStatusCode.BAD_REQUEST_400
          })
        }
      })

      it('Should succeed with the correct params', async function () {
        await server.registrations.requestRegistration({
          username: 'user_request_2',
          registrationReason: 'tt',
          channel: {
            displayName: 'my user request 2 channel',
            name: 'user_request_2_channel'
          }
        })
      })

      it('Should fail if the username is already awaiting registration approval', async function () {
        await server.registrations.requestRegistration({
          username: 'user_request_2',
          registrationReason: 'tt',
          channel: {
            displayName: 'my user request 42 channel',
            name: 'user_request_42_channel'
          },
          expectedStatus: HttpStatusCode.CONFLICT_409
        })
      })

      it('Should fail if the email is already awaiting registration approval', async function () {
        for (const email of [ 'user_request_2@example.com', 'user_requesT_2@example.com' ]) {
          await server.registrations.requestRegistration({
            username: 'user42',
            email,
            registrationReason: 'tt',
            channel: {
              displayName: 'my user request 42 channel',
              name: 'user_request_42_channel'
            },
            expectedStatus: HttpStatusCode.CONFLICT_409
          })
        }
      })

      it('Should fail if the channel is already awaiting registration approval', async function () {
        await server.registrations.requestRegistration({
          username: 'user42',
          registrationReason: 'tt',
          channel: {
            displayName: 'my user request 2 channel',
            name: 'user_request_2_channel'
          },
          expectedStatus: HttpStatusCode.CONFLICT_409
        })
      })

      it('Should fail if the instance does not require approval', async function () {
        this.timeout(60000)

        await server.config.enableSignup(false)

        await server.registrations.requestRegistration({
          username: 'user42',
          registrationReason: 'toto',
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      })
    })
  })

  describe('Registrations accept/reject', function () {
    let id1: number
    let id2: number

    before(async function () {
      this.timeout(60000)

      await server.config.enableSignup(true)
      await server.registrations.requestRegistration({ username: 'request_2', registrationReason: 'toto' })

      {
        const registrations = await server.registrations.list()
        id1 = registrations.data[0].id
      }

      {
        await server.registrations.requestRegistration({ username: 'request_3', registrationReason: 'toto' })
        const registrations = await server.registrations.list()
        id2 = registrations.data[0].id
      }
    })

    it('Should fail to accept/reject registration without token', async function () {
      const options = { id: id1, moderationResponse: 'tt', token: null, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 }
      await server.registrations.accept(options)
      await server.registrations.reject(options)
    })

    it('Should fail to accept/reject registration with a non moderator user', async function () {
      const options = { id: id1, moderationResponse: 'tt', token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 }
      await server.registrations.accept(options)
      await server.registrations.reject(options)
    })

    it('Should fail to accept/reject registration with a bad registration id', async function () {
      {
        const options = { id: 't' as any, moderationResponse: 'tt', token: moderatorToken, expectedStatus: HttpStatusCode.BAD_REQUEST_400 }
        await server.registrations.accept(options)
        await server.registrations.reject(options)
      }

      {
        const options = { id: 42, moderationResponse: 'tt', token: moderatorToken, expectedStatus: HttpStatusCode.NOT_FOUND_404 }
        await server.registrations.accept(options)
        await server.registrations.reject(options)
      }
    })

    it('Should fail to accept/reject registration with a bad moderation response', async function () {
      for (const moderationResponse of [ 't', 't'.repeat(5000) ]) {
        const options = { id: id1, moderationResponse, token: moderatorToken, expectedStatus: HttpStatusCode.BAD_REQUEST_400 }
        await server.registrations.accept(options)
        await server.registrations.reject(options)
      }
    })

    it('Should succeed to accept a registration', async function () {
      await server.registrations.accept({ id: id1, moderationResponse: 'tt', token: moderatorToken })
    })

    it('Should succeed to reject a registration', async function () {
      await server.registrations.reject({ id: id2, moderationResponse: 'tt', token: moderatorToken })
    })

    it('Should fail to accept/reject an accepted registration', async function () {
      const options = { id: id1, moderationResponse: 'tt', token: moderatorToken, expectedStatus: HttpStatusCode.CONFLICT_409 }
      await server.registrations.accept(options)
      await server.registrations.reject(options)
    })

    it('Should fail to reject a rejected registration', async function () {
      await server.registrations.reject({
        id: id2,
        moderationResponse: 'tt',
        token: moderatorToken,
        expectedStatus: HttpStatusCode.CONFLICT_409
      })
    })

    it('Should fail to accept a registration if a user with the same username or email has been created since', async function () {
      await server.registrations.requestRegistration({ username: 'accept_conflict_1', registrationReason: 'toto' })
      await server.registrations.requestRegistration({ username: 'accept_conflict_2', registrationReason: 'toto' })

      const { data } = await server.registrations.list({ search: 'accept_conflict_' })
      const idUsername = data.find(r => r.username === 'accept_conflict_1').id
      const idEmail = data.find(r => r.username === 'accept_conflict_2').id

      await server.registrations.reject({ id: idEmail, token: moderatorToken })

      await server.users.create({ username: 'accept_conflict_1' })
      await server.users.create({ username: 'other_accept_conflict_2', email: 'accept_conflict_2@example.com' })

      for (const id of [ idUsername, idEmail ]) {
        await server.registrations.accept({ id, token: moderatorToken, expectedStatus: HttpStatusCode.CONFLICT_409 })
      }
    })

    it('Should fail to accept a registration if a channel with the same name has been created since', async function () {
      await server.registrations.requestRegistration({
        username: 'accept_conflict_3',
        registrationReason: 'toto',
        channel: { name: 'accept_conflict_3_channel', displayName: 'channel' }
      })

      const { data } = await server.registrations.list({ search: 'accept_conflict_3' })

      await server.channels.create({ attributes: { name: 'accept_conflict_3_channel' } })

      await server.registrations.accept({ id: data[0].id, token: moderatorToken, expectedStatus: HttpStatusCode.CONFLICT_409 })
    })

    it('Should succeed to accept/reject without a moderation response', async function () {
      await server.registrations.requestRegistration({ username: 'no_response_1', registrationReason: 'toto' })
      await server.registrations.requestRegistration({ username: 'no_response_2', registrationReason: 'toto' })

      const { data } = await server.registrations.list({ search: 'no_response_' })

      await server.registrations.accept({ id: data.find(r => r.username === 'no_response_1').id, token: moderatorToken })
      await server.registrations.reject({
        id: data.find(r => r.username === 'no_response_2').id,
        moderationResponse: '',
        token: moderatorToken
      })
    })

    it('Should succeed to accept a rejected registration', async function () {
      await server.registrations.accept({ id: id2, moderationResponse: 'tt', token: moderatorToken })

      await server.registrations.accept({
        id: id2,
        moderationResponse: 'tt',
        token: moderatorToken,
        expectedStatus: HttpStatusCode.CONFLICT_409
      })
      await server.registrations.reject({
        id: id2,
        moderationResponse: 'tt',
        token: moderatorToken,
        expectedStatus: HttpStatusCode.CONFLICT_409
      })
    })
  })

  describe('Registrations update', function () {
    let id: number

    before(async function () {
      await server.registrations.requestRegistration({ username: 'update_1', registrationReason: 'toto' })

      const { data } = await server.registrations.list({ search: 'update_1' })
      id = data[0].id
    })

    it('Should fail to update a registration without token', async function () {
      await server.registrations.update({ id, moderationComment: 'tt', token: null, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    })

    it('Should fail to update a registration with a non moderator user', async function () {
      await server.registrations.update({ id, moderationComment: 'tt', token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    it('Should fail to update a registration with a bad registration id', async function () {
      await server.registrations.update({ id: 't' as any, moderationComment: 'tt', expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
      await server.registrations.update({ id: 42000, moderationComment: 'tt', expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should fail to update a registration with a bad moderation comment', async function () {
      for (const moderationComment of [ 't', 't'.repeat(5000), 42 as any ]) {
        await server.registrations.update({ id, moderationComment, token: moderatorToken, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
      }
    })

    it('Should fail to accept/reject a registration with a bad moderation comment', async function () {
      for (const moderationComment of [ 't', 't'.repeat(5000) ]) {
        const options = { id, moderationComment, token: moderatorToken, expectedStatus: HttpStatusCode.BAD_REQUEST_400 }

        await server.registrations.accept(options)
        await server.registrations.reject(options)
      }
    })

    it('Should succeed to update a registration', async function () {
      await server.registrations.update({ id, moderationComment: 'tt', token: moderatorToken })
      await server.registrations.update({ id, moderationComment: '', token: moderatorToken })
      await server.registrations.update({ id, moderationComment: null, token: moderatorToken })
    })
  })

  describe('Registrations deletion', function () {
    let id1: number
    let id2: number
    let id3: number

    before(async function () {
      {
        await server.registrations.requestRegistration({ username: 'request_4', registrationReason: 'toto' })
        const registrations = await server.registrations.list()
        id1 = registrations.data[0].id
      }

      {
        await server.registrations.requestRegistration({ username: 'request_5', registrationReason: 'toto' })
        const registrations = await server.registrations.list()
        id2 = registrations.data[0].id
      }

      {
        await server.registrations.requestRegistration({ username: 'request_6', registrationReason: 'toto' })
        const registrations = await server.registrations.list()
        id3 = registrations.data[0].id
      }

      await server.registrations.accept({ id: id2, moderationResponse: 'tt' })
      await server.registrations.reject({ id: id3, moderationResponse: 'tt' })
    })

    it('Should fail to delete registration without token', async function () {
      await server.registrations.delete({ id: id1, token: null, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    })

    it('Should fail to delete registration with a non moderator user', async function () {
      await server.registrations.delete({ id: id1, token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    it('Should fail to delete registration with a bad registration id', async function () {
      await server.registrations.delete({ id: 't' as any, token: moderatorToken, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
      await server.registrations.delete({ id: 42, token: moderatorToken, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should succeed with the correct params', async function () {
      await server.registrations.delete({ id: id1, token: moderatorToken })
      await server.registrations.delete({ id: id2, token: moderatorToken })
      await server.registrations.delete({ id: id3, token: moderatorToken })
    })
  })

  describe('Listing registrations', function () {
    const path = '/api/v1/users/registrations'

    it('Should fail with a bad start pagination', async function () {
      await checkBadStartPagination(server.url, path, server.accessToken)
    })

    it('Should fail with a bad count pagination', async function () {
      await checkBadCountPagination(server.url, path, server.accessToken)
    })

    it('Should fail with an incorrect sort', async function () {
      await checkBadSort(server.url, path, server.accessToken)
    })

    it('Should fail with a non authenticated user', async function () {
      await server.registrations.list({
        token: null,
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })
    })

    it('Should fail with a non admin user', async function () {
      await server.registrations.list({
        token: userToken,
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should fail with an invalid stateOneOf', async function () {
      await makeGetRequest({
        url: server.url,
        path,
        token: moderatorToken,
        query: { stateOneOf: 'invalid' },
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })
    })

    it('Should succeed with the correct params', async function () {
      await server.registrations.list({
        token: moderatorToken,
        search: 'toto'
      })
    })

    it('Should succeed with emailVerified filter', async function () {
      await server.registrations.list({ token: moderatorToken, emailVerified: true })
      await server.registrations.list({ token: moderatorToken, emailVerified: false })
    })

    it('Should succeed with stateOneOf filter', async function () {
      await server.registrations.list({
        token: moderatorToken,
        stateOneOf: [ UserRegistrationState.ACCEPTED, UserRegistrationState.REJECTED ]
      })
    })
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
