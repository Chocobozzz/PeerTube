/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { AbuseState, AdminAbuse, HttpStatusCode, UserRegistrationState } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  PeerTubeServer,
  setAccessTokensToServers,
  waitJobs
} from '@peertube/peertube-server-commands'
import { waitUntil } from '@tests/shared/checks.js'
import { expect } from 'chai'

const SPAM = 'akismet-guaranteed-spam'

describe('Official plugin Akismet', function () {
  let servers: PeerTubeServer[]
  let videoUUID: string

  before(async function () {
    this.timeout(30000)

    servers = await createMultipleServers(2)
    await setAccessTokensToServers(servers)

    await servers[0].plugins.install({
      npmName: 'peertube-plugin-akismet'
    })

    // AKISMET_KEY is a repository secret: forks never have it (push/PR CI already skips this
    // suite via test.yml), but a fork's own *schedule* trigger does run it against the fork's
    // context, which has no access to the upstream secret. Skip instead of failing the build.
    if (!process.env.AKISMET_KEY) return this.skip()

    await servers[0].plugins.updateSettings({
      npmName: 'peertube-plugin-akismet',
      settings: {
        'akismet-api-key': process.env.AKISMET_KEY
      }
    })

    await doubleFollow(servers[0], servers[1])
  })

  describe('Local threads/replies', function () {
    // The plugin never checks comments of administrators and moderators
    let userToken: string

    before(async function () {
      const { uuid } = await servers[0].videos.quickUpload({ name: 'video 1' })
      videoUUID = uuid

      userToken = await servers[0].users.generateUserAndToken('commenter')
    })

    it('Should not detect a thread as spam', async function () {
      await servers[0].comments.createThread({ token: userToken, videoId: videoUUID, text: 'this is my comment' })
    })

    it('Should not detect a reply as spam', async function () {
      await servers[0].comments.addReplyToLastThread({ token: userToken, text: 'this is my reply to your comment' })
    })

    it('Should detect a thread as spam', async function () {
      await servers[0].comments.createThread({
        token: userToken,
        videoId: videoUUID,
        text: 'akismet-guaranteed-spam',
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should detect a reply as spam', async function () {
      await servers[0].comments.addReplyToLastThread({
        token: userToken,
        text: 'akismet-guaranteed-spam',
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should not check staff comments', async function () {
      await servers[0].comments.createThread({ videoId: videoUUID, text: 'akismet-guaranteed-spam' })
      await servers[0].comments.addReplyToLastThread({ text: 'akismet-guaranteed-spam' })
    })
  })

  describe('Remote threads/replies', function () {
    before(async function () {
      this.timeout(60000)

      const { uuid } = await servers[0].videos.quickUpload({ name: 'video 1' })
      videoUUID = uuid

      await waitJobs(servers)
    })

    it('Should not detect a thread as spam', async function () {
      this.timeout(30000)

      await servers[1].comments.createThread({ videoId: videoUUID, text: 'remote comment 1' })
      await waitJobs(servers)

      const { data } = await servers[0].comments.listThreads({ videoId: videoUUID })
      expect(data).to.have.lengthOf(1)
    })

    it('Should not detect a reply as spam', async function () {
      this.timeout(30000)

      await servers[1].comments.addReplyToLastThread({ text: 'I agree with you' })
      await waitJobs(servers)

      const { data } = await servers[0].comments.listThreads({ videoId: videoUUID })
      expect(data).to.have.lengthOf(1)

      const tree = await servers[0].comments.getThread({ videoId: videoUUID, threadId: data[0].id })
      expect(tree.children).to.have.lengthOf(1)
    })

    it('Should detect a thread as spam', async function () {
      this.timeout(30000)

      await servers[1].comments.createThread({ videoId: videoUUID, text: 'akismet-guaranteed-spam' })
      await waitJobs(servers)

      const { data } = await servers[0].comments.listThreads({ videoId: videoUUID })
      expect(data).to.have.lengthOf(1)
    })

    it('Should detect a thread as spam', async function () {
      this.timeout(30000)

      await servers[1].comments.addReplyToLastThread({ text: 'akismet-guaranteed-spam' })
      await waitJobs(servers)

      const { data } = await servers[0].comments.listThreads({ videoId: videoUUID })
      expect(data).to.have.lengthOf(1)

      const thread = data[0]
      const tree = await servers[0].comments.getThread({ videoId: videoUUID, threadId: thread.id })
      expect(tree.children).to.have.lengthOf(1)
    })
  })

  describe('Profiles', function () {
    let userToken: string

    async function updateProfileSettings (options: { local: boolean, remote: boolean }) {
      await servers[0].plugins.updateSettings({
        npmName: 'peertube-plugin-akismet',
        settings: {
          'akismet-api-key': process.env.AKISMET_KEY,
          'akismet-enable-check-local-profiles': options.local,
          'akismet-enable-check-remote-profiles': options.remote
        }
      })
    }

    async function listProfileAbuses (server: PeerTubeServer) {
      const { data } = await server.abuses.getAdminList({ count: 100, sort: 'createdAt' })

      return data.filter(a => a.reason.includes('Akismet considers the profile'))
    }

    function getReasonIntro (abuse: AdminAbuse) {
      return abuse.reason.split(':\n\n')[0]
    }

    async function checkProfileAbuses (count: number) {
      // Profile hooks are not awaited
      await wait(2000)

      let abuses: AdminAbuse[]
      await waitUntil(async () => {
        abuses = await listProfileAbuses(servers[0])

        return abuses.length === count
      }, `Expected ${count} profile abuses`)

      return abuses
    }

    before(async function () {
      userToken = await servers[0].users.generateUserAndToken('profile_user')

      await updateProfileSettings({ local: true, remote: false })
    })

    it('Should not report regular local profiles', async function () {
      await servers[0].users.updateMe({ token: userToken, displayName: 'Regular user', description: 'I like videos about cats' })
      await servers[0].channels.update({
        token: userToken,
        channelName: 'profile_user_channel',
        attributes: { displayName: 'Cat videos', description: 'Videos of my cats', support: 'Thank you' }
      })

      await checkProfileAbuses(0)
    })

    it('Should report local spam profiles', async function () {
      await servers[0].users.updateMe({ token: userToken, displayName: SPAM, description: SPAM })
      await servers[0].channels.create({
        token: userToken,
        attributes: { name: 'profile_spam_channel', displayName: SPAM, description: SPAM, support: SPAM }
      })
      await servers[0].channels.update({
        token: userToken,
        channelName: 'profile_user_channel',
        attributes: { displayName: SPAM, description: SPAM, support: SPAM }
      })

      const abuses = await checkProfileAbuses(3)

      for (const abuse of abuses) {
        expect(abuse.reporterAccount.name).to.equal('peertube')
        expect(abuse.flaggedAccount.name).to.equal('profile_user')
        expect(abuse.predefinedReasons).to.deep.equal([ 'spamOrMisleading' ])
        expect(abuse.state.id).to.equal(AbuseState.PENDING)
      }

      expect(abuses.map(a => getReasonIntro(a))).to.have.members([
        'Akismet considers the profile of this account as SPAM',
        `Channel ${SPAM} (profile_spam_channel@${servers[0].host}): Akismet considers the profile of this channel as SPAM`,
        `Channel ${SPAM} (profile_user_channel@${servers[0].host}): Akismet considers the profile of this channel as SPAM`
      ])
    })

    it('Should not check profiles again on avatar/banner updates', async function () {
      await servers[0].users.updateMyAvatar({ token: userToken, fixture: 'avatar.png' })
      await servers[0].channels.updateImage({
        token: userToken,
        channelName: 'profile_user_channel',
        fixture: 'banner.jpg',
        type: 'banner'
      })

      await checkProfileAbuses(3)
    })

    it('Should not check staff profiles', async function () {
      await servers[0].users.updateMe({ displayName: SPAM, description: SPAM })
      await servers[0].channels.update({ channelName: 'profile_spam_channel', attributes: { description: SPAM } })

      await checkProfileAbuses(3)
    })

    it('Should not check local profiles if disabled', async function () {
      await updateProfileSettings({ local: false, remote: false })

      await servers[0].users.updateMe({ token: userToken, displayName: SPAM, description: SPAM })

      await checkProfileAbuses(3)
    })

    it('Should not check remote profiles by default', async function () {
      this.timeout(30000)

      await updateProfileSettings({ local: true, remote: false })

      await servers[1].channels.update({ channelName: 'root_channel', attributes: { displayName: SPAM, description: SPAM } })
      await waitJobs(servers)

      await checkProfileAbuses(3)
    })

    it('Should report remote spam profiles without forwarding the reports', async function () {
      this.timeout(60000)

      await updateProfileSettings({ local: true, remote: true })

      await servers[1].users.updateMe({ displayName: SPAM, description: SPAM })

      // Channel discovered when receiving videos
      const { id: channelId } = await servers[1].channels.create({
        attributes: { name: 'remote_spam_channel', displayName: SPAM, description: SPAM, support: SPAM }
      })
      await servers[1].videos.quickUpload({ name: 'remote spam channel video', channelId })

      await waitJobs(servers)

      const abuses = (await checkProfileAbuses(5)).slice(3)

      for (const abuse of abuses) {
        expect(abuse.flaggedAccount.name).to.equal('root')
        expect(abuse.flaggedAccount.host).to.equal(servers[1].host)
      }

      expect(abuses.map(a => getReasonIntro(a))).to.have.members([
        'Akismet considers the profile of this account as SPAM',
        `Channel ${SPAM} (remote_spam_channel@${servers[1].host}): Akismet considers the profile of this channel as SPAM`
      ])

      await waitJobs(servers)
      expect(await listProfileAbuses(servers[1])).to.have.lengthOf(0)
    })
  })

  describe('Signup', function () {
    before(async function () {
      await servers[0].config.updateExistingConfig({
        newConfig: {
          signup: {
            enabled: true,
            limit: -1
          }
        }
      })
    })

    it('Should allow signup', async function () {
      await servers[0].registrations.register({
        username: 'user1',
        displayName: 'user 1'
      })
    })

    it('Should detect a signup as SPAM', async function () {
      await servers[0].registrations.register({
        username: 'user2',
        displayName: 'user 2',
        email: 'akismet-guaranteed-spam@example.com',
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should detect a signup as SPAM and set it as approval', async function () {
      await servers[0].plugins.updateSettings({
        npmName: 'peertube-plugin-akismet',
        settings: {
          'akismet-api-key': process.env.AKISMET_KEY,
          'akismet-spam-marked-user-registration-strategy': 'mark-for-approval'
        }
      })

      const { state } = await servers[0].registrations.register({
        username: 'user2',
        displayName: 'user 2',
        email: 'akismet-guaranteed-spam@example.com',
        expectedStatus: HttpStatusCode.OK_200
      })

      expect(state.id).to.equal(UserRegistrationState.PENDING)
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
