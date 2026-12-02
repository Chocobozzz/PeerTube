/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'

describe('Test AP actor kind change (account <-> channel)', function () {
  let servers: PeerTubeServer[] = []
  let sqlCommandServer2: SQLCommand

  before(async function () {
    this.timeout(240000)

    servers = await createMultipleServers(2)

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    for (const server of servers) {
      await server.config.disableTranscoding()
    }

    await doubleFollow(servers[0], servers[1])

    sqlCommandServer2 = new SQLCommand(servers[1])
  })

  describe('Remote account replaced by a channel with the same name', function () {
    let accountVideoUUID: string
    let channelVideoUUID: string

    before(async function () {
      this.timeout(120000)

      {
        const { token } = await servers[1].users.generate('rebind')
        accountVideoUUID = (await servers[1].videos.quickUpload({ name: 'video of rebind account', token })).uuid
      }

      const { token, userChannelId, userChannelName } = await servers[1].users.generate('other_user')

      await waitJobs(servers)

      await servers[0].accounts.get({ accountName: 'rebind@' + servers[1].host })
      await servers[0].videos.get({ id: accountVideoUUID })

      await sqlCommandServer2.setActorField(servers[1].url + '/accounts/rebind', 'preferredUsername', 'rebind_deleted')

      const channelUrl = servers[1].url + '/video-channels/' + userChannelName
      await sqlCommandServer2.setActorField(channelUrl, 'preferredUsername', 'rebind')
      await sqlCommandServer2.setActorField(channelUrl, 'url', servers[1].url + '/video-channels/rebind')

      channelVideoUUID = (await servers[1].videos.quickUpload({ name: 'video of rebind channel', token, channelId: userChannelId })).uuid

      await waitJobs(servers)
    })

    it('Should have created the remote channel and its video', async function () {
      const video = await servers[0].videos.get({ id: channelVideoUUID })
      expect(video.channel.name).to.equal('rebind')

      const channel = await servers[0].channels.get({ channelName: 'rebind@' + servers[1].host })
      expect(channel.url).to.equal(servers[1].url + '/video-channels/rebind')
    })

    it('Should have deleted the stale remote account', async function () {
      await servers[0].accounts.get({ accountName: 'rebind@' + servers[1].host, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      await servers[0].videos.get({ id: accountVideoUUID, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })
  })

  describe('Remote channel replaced by an account with the same URL', function () {
    let channelVideoUUID: string
    let channelName: string
    let channelUrl: string

    before(async function () {
      this.timeout(120000)

      const { token, userChannelName } = await servers[1].users.generate('kind_user')
      channelName = userChannelName
      channelUrl = servers[1].url + '/video-channels/' + channelName

      channelVideoUUID = (await servers[1].videos.quickUpload({ name: 'video of kind channel', token })).uuid

      await waitJobs(servers)

      await servers[0].channels.get({ channelName: channelName + '@' + servers[1].host })
      await servers[0].videos.get({ id: channelVideoUUID })

      await sqlCommandServer2.setActorField(channelUrl, 'type', 'Person')

      // Wait refresh min interval
      await wait(10000)
    })

    it('Should replace the remote channel by an account when fetching the actor', async function () {
      this.timeout(60000)

      const body = await servers[0].search.searchChannels({ search: channelUrl, token: servers[0].accessToken })
      expect(body.total).to.equal(0)

      await waitJobs(servers)

      await servers[0].channels.get({ channelName: channelName + '@' + servers[1].host, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      await servers[0].videos.get({ id: channelVideoUUID, expectedStatus: HttpStatusCode.NOT_FOUND_404 })

      const account = await servers[0].accounts.get({ accountName: channelName + '@' + servers[1].host })
      expect(account.url).to.equal(channelUrl)
    })
  })

  after(async function () {
    await sqlCommandServer2.cleanup()

    await cleanupTests(servers)
  })
})
