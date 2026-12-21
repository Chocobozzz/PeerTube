/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { HttpStatusCode, ServerErrorCode, UserRegistrationState, UserRole } from '@peertube/peertube-models'
import {
  cleanupTests,
  ConfigCommand,
  createSingleServer,
  PeerTubeServer,
  setAccessTokensToServers,
  waitJobs
} from '@peertube/peertube-server-commands'
import { MockSmtpServer } from '@tests/shared/mock-servers/mock-email.js'
import { expect } from 'chai'

describe('Test registrations', function () {
  let server: PeerTubeServer

  const emails: object[] = []
  let emailPort: number

  before(async function () {
    this.timeout(30000)

    emailPort = await MockSmtpServer.Instance.collectEmails(emails)

    server = await createSingleServer(1, ConfigCommand.getEmailOverrideConfig(emailPort))

    await setAccessTokensToServers([ server ])
    await server.config.enableSignup(false)
    await server.config.updateExistingConfig({
      newConfig: {
        instance: {
          defaultLanguage: 'fr'
        }
      }
    })
  })

  describe('Direct registrations of a new user', function () {
    let user1Token: string

    it('Should register a new user', async function () {
      const user = { displayName: 'super user 1', username: 'user_1', password: 'my super password' }
      const channel = { name: 'my_user_1_channel', displayName: 'my channel rocks' }

      await server.registrations.register({ ...user, channel })
    })

    it('Should be able to login with this registered user', async function () {
      const user1 = { username: 'user_1', password: 'my super password' }

      user1Token = await server.login.getAccessToken(user1)
    })

    it('Should have the correct display name', async function () {
      const user = await server.users.getMyInfo({ token: user1Token })
      expect(user.account.displayName).to.equal('super user 1')
    })

    it('Should have the correct video quota', async function () {
      const user = await server.users.getMyInfo({ token: user1Token })
      expect(user.videoQuota).to.equal(5 * 1024 * 1024)
    })

    it('Should have created the channel', async function () {
      const { displayName } = await server.channels.get({ channelName: 'my_user_1_channel' })

      expect(displayName).to.equal('my channel rocks')
    })

    it('Should remove me', async function () {
      {
        const { data } = await server.users.list()
        expect(data.find(u => u.username === 'user_1')).to.not.be.undefined
      }

      await server.users.deleteMe({ token: user1Token })

      {
        const { data } = await server.users.list()
        expect(data.find(u => u.username === 'user_1')).to.be.undefined
      }
    })
  })

  describe('Eventual registration requests', function () {
    let id1: number
    let id2: number

    before(async function () {
      this.timeout(60000)

      await server.config.enableSignup(true)
    })

    it('Should request a registration without a channel', async function () {
      await server.registrations.register({
        username: 'request_user2',
        displayName: 'my super request_user 2',
        email: 'request_user2@example.com',
        password: 'request_user2password',
        registrationReason: 'registration reason 2'
      })

      const registrations = await server.registrations.list()
      id1 = registrations.data[0].id
    })

    it('Should request a registration with a channel', async function () {
      await server.registrations.register({
        username: 'request_user3',
        displayName: 'my super request_user 3',
        channel: {
          displayName: 'my request_user 3 channel',
          name: 'super_request_user3_channel'
        },
        email: 'request_user3@example.com',
        password: 'request_user3password',
        registrationReason: 'registration reason 3'
      })

      const registrations = await server.registrations.list()
      id2 = registrations.data[0].id
    })

    it('Should list these registration requests', async function () {
      const { total, data } = await server.registrations.list({ sort: '-createdAt' })
      expect(total).to.equal(2)
      expect(data).to.have.lengthOf(2)

      {
        expect(data[1].id).to.equal(id1)
        expect(data[1].username).to.equal('request_user2')
        expect(data[1].accountDisplayName).to.equal('my super request_user 2')

        expect(data[1].channelDisplayName).to.be.null
        expect(data[1].channelHandle).to.be.null

        expect(data[1].createdAt).to.exist
        expect(data[1].updatedAt).to.exist

        expect(data[1].email).to.equal('request_user2@example.com')
        expect(data[1].emailVerified).to.be.null

        expect(data[1].moderationResponse).to.be.null
        expect(data[1].registrationReason).to.equal('registration reason 2')
        expect(data[1].state.id).to.equal(UserRegistrationState.PENDING)
        expect(data[1].state.label).to.equal('Pending')
        expect(data[1].user).to.be.null
      }

      {
        expect(data[0].id).to.equal(id2)
        expect(data[0].username).to.equal('request_user3')
        expect(data[0].accountDisplayName).to.equal('my super request_user 3')

        expect(data[0].channelDisplayName).to.equal('my request_user 3 channel')
        expect(data[0].channelHandle).to.equal('super_request_user3_channel')

        expect(data[0].createdAt).to.exist
        expect(data[0].updatedAt).to.exist

        expect(data[0].email).to.equal('request_user3@example.com')
        expect(data[0].emailVerified).to.be.null

        expect(data[0].moderationResponse).to.be.null
        expect(data[0].registrationReason).to.equal('registration reason 3')
        expect(data[0].state.id).to.equal(UserRegistrationState.PENDING)
        expect(data[0].state.label).to.equal('Pending')
        expect(data[0].user).to.be.null
      }
    })

    after(async function () {
      const registrations = await server.registrations.list()

      for (const reg of registrations.data) {
        await server.registrations.delete({ id: reg.id })
      }
    })
  })

  describe('Registration requests', function () {
    let id2: number
    let id3: number
    let id4: number

    let user2Token: string
    let user3Token: string

    before(async function () {
      this.timeout(60000)

      await server.config.enableSignup(true)

      {
        await server.registrations.requestRegistration({
          username: 'user4',
          registrationReason: 'registration reason 4'
        })

        const registrations = await server.registrations.list()
        id4 = registrations.data[0].id
      }
    })

    it('Should request a registration without a channel', async function () {
      {
        await server.registrations.requestRegistration({
          username: 'user2',
          displayName: 'my super user 2',
          email: 'user2@example.com',
          password: 'user2password',
          registrationReason: 'registration reason 2'
        })

        const registrations = await server.registrations.list()
        id2 = registrations.data[0].id
      }
    })

    it('Should request a registration with a channel', async function () {
      await server.registrations.requestRegistration({
        username: 'user3',
        displayName: 'my super user 3',
        channel: {
          displayName: 'my user 3 channel',
          name: 'super_user3_channel'
        },
        email: 'user3@example.com',
        password: 'user3password',
        registrationReason: 'registration reason 3'
      })

      const registrations = await server.registrations.list()
      id3 = registrations.data[0].id
    })

    it('Should list these registration requests', async function () {
      {
        const { total, data } = await server.registrations.list({ sort: '-createdAt' })
        expect(total).to.equal(3)
        expect(data).to.have.lengthOf(3)

        {
          expect(data[0].id).to.equal(id3)
          expect(data[0].username).to.equal('user3')
          expect(data[0].accountDisplayName).to.equal('my super user 3')

          expect(data[0].channelDisplayName).to.equal('my user 3 channel')
          expect(data[0].channelHandle).to.equal('super_user3_channel')

          expect(data[0].createdAt).to.exist
          expect(data[0].updatedAt).to.exist

          expect(data[0].email).to.equal('user3@example.com')
          expect(data[0].emailVerified).to.be.null

          expect(data[0].moderationResponse).to.be.null
          expect(data[0].moderationComment).to.be.null
          expect(data[0].moderationEmailSent).to.be.null
          expect(data[0].processedAt).to.be.null
          expect(data[0].previousRejections).to.deep.equal([])
          expect(data[0].registrationReason).to.equal('registration reason 3')
          expect(data[0].state.id).to.equal(UserRegistrationState.PENDING)
          expect(data[0].state.label).to.equal('Pending')
          expect(data[0].user).to.be.null
        }

        {
          expect(data[1].id).to.equal(id2)
          expect(data[1].username).to.equal('user2')
          expect(data[1].accountDisplayName).to.equal('my super user 2')

          expect(data[1].channelDisplayName).to.be.null
          expect(data[1].channelHandle).to.be.null

          expect(data[1].createdAt).to.exist
          expect(data[1].updatedAt).to.exist

          expect(data[1].email).to.equal('user2@example.com')
          expect(data[1].emailVerified).to.be.null

          expect(data[1].moderationResponse).to.be.null
          expect(data[1].registrationReason).to.equal('registration reason 2')
          expect(data[1].state.id).to.equal(UserRegistrationState.PENDING)
          expect(data[1].state.label).to.equal('Pending')
          expect(data[1].user).to.be.null
        }

        {
          expect(data[2].username).to.equal('user4')
        }
      }

      {
        const { total, data } = await server.registrations.list({ count: 1, start: 1, sort: 'createdAt' })

        expect(total).to.equal(3)
        expect(data).to.have.lengthOf(1)
        expect(data[0].id).to.equal(id2)
      }

      {
        const { total, data } = await server.registrations.list({ search: 'user3' })
        expect(total).to.equal(1)
        expect(data).to.have.lengthOf(1)
        expect(data[0].id).to.equal(id3)
      }
    })

    it('Should reject a registration request', async function () {
      await server.registrations.reject({ id: id4, moderationResponse: 'I do not want id 4 on this instance' })
    })

    it('Should have sent an email to the user explaining the registration has been rejected', async function () {
      this.timeout(50000)

      await waitJobs([ server ])

      const email = emails.find(e => e['to'][0]['address'] === 'user4@example.com')
      expect(email).to.exist

      expect(email['subject']).to.contain('été rejetée')
      expect(email['text']).to.contain('été rejetée')
      expect(email['text']).to.contain('I do not want id 4 on this instance')
    })

    it('Should accept registration requests', async function () {
      await server.registrations.accept({ id: id2, moderationResponse: 'Welcome id 2' })
      await server.registrations.accept({ id: id3, moderationResponse: 'Welcome id 3' })
    })

    it('Should have sent an email to the user explaining the registration has been accepted', async function () {
      this.timeout(50000)

      await waitJobs([ server ])

      {
        const email = emails.find(e => e['to'][0]['address'] === 'user2@example.com')
        expect(email).to.exist

        expect(email['subject']).to.contain('été acceptée')
        expect(email['text']).to.contain('été acceptée')
        expect(email['text']).to.contain('Welcome id 2')
      }

      {
        const email = emails.find(e => e['to'][0]['address'] === 'user3@example.com')
        expect(email).to.exist

        expect(email['subject']).to.contain('été acceptée')
        expect(email['text']).to.contain('été acceptée')
        expect(email['text']).to.contain('Welcome id 3')
      }
    })

    it('Should login with these users', async function () {
      user2Token = await server.login.getAccessToken({ username: 'user2', password: 'user2password' })
      user3Token = await server.login.getAccessToken({ username: 'user3', password: 'user3password' })
    })

    it('Should have created the appropriate attributes for user 2', async function () {
      const me = await server.users.getMyInfo({ token: user2Token })

      expect(me.username).to.equal('user2')
      expect(me.account.displayName).to.equal('my super user 2')
      expect(me.videoQuota).to.equal(5 * 1024 * 1024)
      expect(me.videoChannels[0].name).to.equal('user2_channel')
      expect(me.videoChannels[0].displayName).to.equal('Main user2 channel')
      expect(me.role.id).to.equal(UserRole.USER)
      expect(me.email).to.equal('user2@example.com')
      expect(me.language).to.be.null
    })

    it('Should have created the appropriate attributes for user 3', async function () {
      const me = await server.users.getMyInfo({ token: user3Token })

      expect(me.username).to.equal('user3')
      expect(me.account.displayName).to.equal('my super user 3')
      expect(me.videoQuota).to.equal(5 * 1024 * 1024)
      expect(me.videoChannels[0].name).to.equal('super_user3_channel')
      expect(me.videoChannels[0].displayName).to.equal('my user 3 channel')
      expect(me.role.id).to.equal(UserRole.USER)
      expect(me.email).to.equal('user3@example.com')
      expect(me.language).to.be.null
    })

    it('Should list these accepted/rejected registration requests', async function () {
      const { data } = await server.registrations.list({ sort: 'createdAt' })
      const { data: users } = await server.users.list()

      {
        expect(data[0].id).to.equal(id4)
        expect(data[0].state.id).to.equal(UserRegistrationState.REJECTED)
        expect(data[0].state.label).to.equal('Rejected')

        expect(data[0].moderationResponse).to.equal('I do not want id 4 on this instance')
        expect(data[0].moderationEmailSent).to.be.true
        expect(data[0].processedAt).to.exist
        expect(data[0].user).to.be.null

        expect(users.find(u => u.username === 'user4')).to.not.exist
      }

      {
        expect(data[1].id).to.equal(id2)
        expect(data[1].state.id).to.equal(UserRegistrationState.ACCEPTED)
        expect(data[1].state.label).to.equal('Accepted')

        expect(data[1].moderationResponse).to.equal('Welcome id 2')
        expect(data[1].moderationEmailSent).to.be.true
        expect(data[1].processedAt).to.exist
        expect(data[1].user).to.exist

        const user2 = users.find(u => u.username === 'user2')
        expect(data[1].user.id).to.equal(user2.id)
      }

      {
        expect(data[2].id).to.equal(id3)
        expect(data[2].state.id).to.equal(UserRegistrationState.ACCEPTED)
        expect(data[2].state.label).to.equal('Accepted')

        expect(data[2].moderationResponse).to.equal('Welcome id 3')
        expect(data[2].user).to.exist

        const user3 = users.find(u => u.username === 'user3')
        expect(data[2].user.id).to.equal(user3.id)
      }
    })

    it('Should sort registration requests by processed date, with pending registrations last', async function () {
      await server.registrations.requestRegistration({ username: 'user_pending', registrationReason: 'tt' })

      for (const sort of [ 'processedAt', '-processedAt' ]) {
        const { data } = await server.registrations.list({ sort, count: 100 })

        expect(data.map(r => r.username)).to.have.lengthOf(4)
        expect(data[data.length - 1].username).to.equal('user_pending')

        const firstUsername = sort === 'processedAt' ? 'user4' : 'user3'
        expect(data[0].username).to.equal(firstUsername)
      }

      const { data } = await server.registrations.list({ search: 'user_pending' })
      await server.registrations.delete({ id: data[0].id })
    })

    it('Should filter these registration requests', async function () {
      const { total, data } = await server.registrations.list({ sort: 'createdAt', stateOneOf: [ UserRegistrationState.ACCEPTED ] })
      expect(total).to.equal(2)
      expect(data).to.have.lengthOf(2)

      for (const d of data) {
        expect(d.state.id).to.equal(UserRegistrationState.ACCEPTED)
      }
    })

    it('Should delete a registration', async function () {
      await server.registrations.delete({ id: id2 })
      await server.registrations.delete({ id: id3 })

      const { total, data } = await server.registrations.list()
      expect(total).to.equal(1)
      expect(data).to.have.lengthOf(1)
      expect(data[0].id).to.equal(id4)

      const { data: users } = await server.users.list()

      for (const username of [ 'user2', 'user3' ]) {
        expect(users.find(u => u.username === username)).to.exist
      }
    })

    it('Should be able to prevent email delivery on accept/reject', async function () {
      this.timeout(50000)

      let id1: number
      let id2: number

      {
        await server.registrations.requestRegistration({
          username: 'user7',
          email: 'user7@example.com',
          registrationReason: 'tt'
        })

        const registrations = await server.registrations.list()
        id1 = registrations.data[0].id
      }
      {
        await server.registrations.requestRegistration({
          username: 'user8',
          email: 'user8@example.com',
          registrationReason: 'tt'
        })

        const registrations = await server.registrations.list()
        id2 = registrations.data[0].id
      }

      await server.registrations.accept({ id: id1, moderationResponse: 'tt', preventEmailDelivery: true })
      await server.registrations.reject({ id: id2, moderationResponse: 'tt', preventEmailDelivery: true })

      await waitJobs([ server ])

      const filtered = emails.filter(e => {
        const address = e['to'][0]['address']
        return address === 'user7@example.com' || address === 'user8@example.com'
      })

      expect(filtered).to.have.lengthOf(0)

      for (const id of [ id1, id2 ]) {
        const { data } = await server.registrations.list({ count: 100 })
        expect(data.find(r => r.id === id).moderationEmailSent).to.be.false
      }
    })

    it('Should accept/reject registrations without a moderation response', async function () {
      this.timeout(50000)

      for (const username of [ 'user11', 'user12' ]) {
        await server.registrations.requestRegistration({ username, email: username + '@example.com', registrationReason: 'tt' })
      }

      const { data } = await server.registrations.list({ search: 'user1', count: 100 })

      await server.registrations.accept({ id: data.find(r => r.username === 'user11').id })
      await server.registrations.reject({ id: data.find(r => r.username === 'user12').id, moderationResponse: '' })

      await waitJobs([ server ])

      {
        const { data } = await server.registrations.list({ search: 'user1', count: 100 })

        for (const username of [ 'user11', 'user12' ]) {
          const registration = data.find(r => r.username === username)

          expect(registration.moderationResponse).to.be.null
          expect(registration.moderationEmailSent).to.be.true
        }
      }

      {
        const email = emails.find(e => e['to'][0]['address'] === 'user11@example.com')
        expect(email['text']).to.contain('été acceptée')
        expect(email['text']).to.not.contain('Les modérateurs vous ont envoyé')
      }

      {
        const email = emails.find(e => e['to'][0]['address'] === 'user12@example.com')
        expect(email['text']).to.contain('été rejetée')
        expect(email['text']).to.not.contain('Les modérateurs vous ont envoyé')
      }
    })

    it('Should accept a previously rejected registration', async function () {
      this.timeout(50000)

      await server.registrations.requestRegistration({
        username: 'user13',
        email: 'user13@example.com',
        password: 'user13password',
        registrationReason: 'tt',
        channel: { name: 'user13_channel', displayName: 'user 13 channel' }
      })

      const { data } = await server.registrations.list({ search: 'user13' })
      const id = data[0].id

      await server.registrations.reject({ id, preventEmailDelivery: true, moderationComment: 'Looks like spam' })

      const { data: [ rejected ] } = await server.registrations.list({ search: 'user13' })
      expect(rejected.state.id).to.equal(UserRegistrationState.REJECTED)
      expect(rejected.moderationEmailSent).to.be.false
      expect(rejected.moderationComment).to.equal('Looks like spam')

      await server.registrations.accept({ id, moderationResponse: 'Sorry, our mistake' })
      await waitJobs([ server ])

      const { data: [ accepted ] } = await server.registrations.list({ search: 'user13' })
      expect(accepted.id).to.equal(id)
      expect(accepted.state.id).to.equal(UserRegistrationState.ACCEPTED)
      expect(accepted.moderationResponse).to.equal('Sorry, our mistake')
      expect(accepted.moderationEmailSent).to.be.true
      expect(accepted.moderationComment).to.be.null
      expect(new Date(accepted.processedAt).getTime()).to.be.above(new Date(rejected.processedAt).getTime())
      expect(accepted.user).to.exist

      // The rejection is kept in the history
      expect(accepted.previousRejections).to.have.lengthOf(1)

      const previous = accepted.previousRejections[0]
      expect(previous.username).to.equal('user13')
      expect(previous.moderationResponse).to.be.null
      expect(previous.moderationComment).to.equal('Looks like spam')
      expect(previous.moderationEmailSent).to.be.false
      expect(new Date(previous.processedAt).getTime()).to.equal(new Date(rejected.processedAt).getTime())

      const token = await server.login.getAccessToken({ username: 'user13', password: 'user13password' })
      const me = await server.users.getMyInfo({ token })
      expect(me.videoChannels[0].name).to.equal('user13_channel')

      const userEmails = emails.filter(e => e['to'][0]['address'] === 'user13@example.com')
      expect(userEmails).to.have.lengthOf(1)
      expect(userEmails[0]['text']).to.contain('été acceptée')
      expect(userEmails[0]['text']).to.contain('Sorry, our mistake')
      expect(userEmails[0]['text']).to.contain('Les modérateurs vous ont envoyé')
      expect(userEmails[0]['text']).to.not.contain('Looks like spam')
    })

    it('Should update the moderation comment of a registration', async function () {
      const { data: [ { id } ] } = await server.registrations.list({ search: 'user13' })

      await server.registrations.update({ id, moderationComment: 'Not spam, our mistake' })

      {
        const { data: [ registration ] } = await server.registrations.list({ search: 'user13' })
        expect(registration.moderationComment).to.equal('Not spam, our mistake')
      }

      await server.registrations.update({ id, moderationComment: '' })

      {
        const { data: [ registration ] } = await server.registrations.list({ search: 'user13' })
        expect(registration.moderationComment).to.be.null
      }
    })

    it('Should request a registration without a channel, that will conflict with an already existing channel', async function () {
      let id1: number
      let id2: number

      {
        await server.registrations.requestRegistration({
          registrationReason: 'tt',
          username: 'user5',
          password: 'user5password',
          channel: {
            displayName: 'channel 6',
            name: 'user6_channel'
          }
        })

        const registrations = await server.registrations.list()
        id1 = registrations.data[0].id
      }

      {
        await server.registrations.requestRegistration({
          registrationReason: 'tt',
          username: 'user6',
          password: 'user6password'
        })

        const registrations = await server.registrations.list()
        id2 = registrations.data[0].id
      }

      await server.registrations.accept({ id: id1, moderationResponse: 'tt' })
      await server.registrations.accept({ id: id2, moderationResponse: 'tt' })

      const user5Token = await server.login.getAccessToken('user5', 'user5password')
      const user6Token = await server.login.getAccessToken('user6', 'user6password')

      const user5 = await server.users.getMyInfo({ token: user5Token })
      const user6 = await server.users.getMyInfo({ token: user6Token })

      expect(user5.videoChannels[0].name).to.equal('user6_channel')
      expect(user6.videoChannels[0].name).to.equal('user6_channel-1')
    })
  })

  describe('Registration request state and conflicts', function () {
    let user9Id: number

    const user9 = { username: 'user9', password: 'user9password' }

    async function expectLoginCode (user: { username: string, password: string }, code: string) {
      const body = await server.login.login({ user, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })

      expect(body.code).to.equal(code)
    }

    before(async function () {
      await server.config.enableSignup(true)

      await server.registrations.requestRegistration({
        ...user9,

        email: 'user9@example.com',
        registrationReason: 'tt',
        channel: {
          displayName: 'user 9 channel',
          name: 'user9_channel'
        }
      })

      const { data } = await server.registrations.list({ search: 'user9' })
      user9Id = data[0].id
    })

    it('Should not give the state of a pending registration without its password', async function () {
      for (const username of [ 'user9', 'user9@example.com', 'USER9@example.com' ]) {
        await expectLoginCode({ username, password: 'bad password' }, ServerErrorCode.INVALID_GRANT)
        await expectLoginCode({ username, password: user9.password }, ServerErrorCode.ACCOUNT_WAITING_FOR_APPROVAL)
      }
    })

    it('Should fail to request a registration that conflicts with a pending registration', async function () {
      const base = { registrationReason: 'tt', expectedStatus: HttpStatusCode.CONFLICT_409 }

      await server.registrations.requestRegistration({ ...base, username: 'user9', email: 'user9_other@example.com' })
      await server.registrations.requestRegistration({ ...base, username: 'user9_other', email: 'User9@example.com' })
      await server.registrations.requestRegistration({ ...base, username: 'user9_channel' })
      await server.registrations.requestRegistration({
        ...base,
        username: 'user9_other',
        channel: { name: 'user9_channel', displayName: 'channel' }
      })
    })

    it('Should not give the state of a rejected registration without its password', async function () {
      await server.registrations.reject({ id: user9Id, moderationResponse: 'tt', moderationComment: 'first rejection' })

      await expectLoginCode({ username: 'user9', password: 'bad password' }, ServerErrorCode.INVALID_GRANT)
      await expectLoginCode({ username: 'user9', password: user9.password }, ServerErrorCode.ACCOUNT_APPROVAL_REJECTED)
    })

    it('Should request a registration that conflicts with a rejected registration, and delete the rejected one', async function () {
      const body = await server.registrations.requestRegistration({
        username: 'user9',
        email: 'USER9@example.com',
        password: 'user9newpassword',
        registrationReason: 'my new request',
        channel: {
          displayName: 'user 9 channel',
          name: 'user9_channel'
        }
      })

      const { data } = await server.registrations.list({ search: 'user9' })
      expect(data).to.have.lengthOf(1)

      expect(data[0].previousRejections).to.have.lengthOf(1)

      const previous = data[0].previousRejections[0]
      expect(previous.username).to.equal('user9')
      expect(previous.email).to.equal('user9@example.com')
      expect(previous.channelHandle).to.equal('user9_channel')
      expect(previous.registrationReason).to.equal('tt')
      expect(previous.moderationResponse).to.equal('tt')
      expect(previous.moderationComment).to.equal('first rejection')
      expect(previous.moderationEmailSent).to.be.true
      expect(previous.createdAt).to.exist
      expect(previous.processedAt).to.exist
      expect(previous).to.not.have.property('password')

      expect(data[0].id).to.not.equal(user9Id)
      expect(data[0].username).to.equal('user9')
      expect(data[0].email).to.equal('USER9@example.com')
      expect(data[0].channelHandle).to.equal('user9_channel')
      expect(data[0].registrationReason).to.equal('my new request')
      expect(data[0].state.id).to.equal(UserRegistrationState.PENDING)

      expect(body).to.not.have.property('previousRejections')
      expect(body).to.not.have.property('moderationComment')

      // Not the password of the deleted registration anymore
      await expectLoginCode({ username: 'user9', password: user9.password }, ServerErrorCode.INVALID_GRANT)
      await expectLoginCode({ username: 'user9', password: 'user9newpassword' }, ServerErrorCode.ACCOUNT_WAITING_FOR_APPROVAL)
    })

    it('Should delete a rejected registration that only conflicts on its channel name', async function () {
      const { data: before } = await server.registrations.list({ search: 'user9' })
      await server.registrations.reject({ id: before[0].id, moderationResponse: 'tt' })

      await server.registrations.requestRegistration({
        username: 'user10',
        registrationReason: 'tt',
        channel: {
          displayName: 'user 10 channel',
          name: 'user9_channel'
        }
      })

      const { data } = await server.registrations.list({ count: 100 })
      expect(data.find(r => r.id === before[0].id)).to.not.exist

      const user10 = data.find(r => r.username === 'user10')
      expect(user10.channelHandle).to.equal('user9_channel')
      // Another user: don't keep the history of user9 rejections
      expect(user10.previousRejections).to.deep.equal([])
    })

    it('Should keep the history of multiple rejections of the same user', async function () {
      async function requestAndReject (options: { username: string, email: string, moderationComment: string }) {
        await server.registrations.requestRegistration({ ...options, registrationReason: 'tt' })

        const { data } = await server.registrations.list({ search: options.username })
        await server.registrations.reject({ id: data[0].id, moderationComment: options.moderationComment })
      }

      await requestAndReject({ username: 'user14', email: 'user14@example.com', moderationComment: 'rejection 1' })
      // Same username
      await requestAndReject({ username: 'user14', email: 'user14_other@example.com', moderationComment: 'rejection 2' })
      // Same email
      await server.registrations.requestRegistration({
        username: 'user14_new',
        email: 'USER14_other@example.com',
        registrationReason: 'tt'
      })

      const { data } = await server.registrations.list({ search: 'user14' })
      expect(data).to.have.lengthOf(1)
      expect(data[0].username).to.equal('user14_new')

      // Most recent first
      expect(data[0].previousRejections.map(r => r.moderationComment)).to.deep.equal([ 'rejection 2', 'rejection 1' ])
      expect(data[0].previousRejections.map(r => r.email)).to.deep.equal([ 'user14_other@example.com', 'user14@example.com' ])
    })
  })

  after(async function () {
    await MockSmtpServer.Instance.kill()

    await cleanupTests([ server ])
  })
})
