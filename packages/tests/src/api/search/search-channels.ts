/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { expect } from 'chai'
import { NSFWFlag, VideoChannel, VideoPrivacy } from '@peertube/peertube-models'
import {
  cleanupTests,
  createSingleServer,
  doubleFollow,
  PeerTubeServer,
  SearchCommand,
  setAccessTokensToServers,
  setDefaultAccountAvatar,
  setDefaultChannelAvatar
} from '@peertube/peertube-server-commands'

describe('Test channels search', function () {
  let server: PeerTubeServer
  let remoteServer: PeerTubeServer
  let command: SearchCommand
  let userToken: string

  before(async function () {
    this.timeout(120000)

    const servers = await Promise.all([
      createSingleServer(1),
      createSingleServer(2)
    ])
    server = servers[0]
    remoteServer = servers[1]

    await setAccessTokensToServers([ server, remoteServer ])
    await setDefaultChannelAvatar(server)
    await setDefaultAccountAvatar(server)

    await servers[0].config.disableTranscoding()
    await servers[1].config.disableTranscoding()

    userToken = await server.users.generateUserAndToken('user1')

    {
      const channel = {
        name: 'squall_channel',
        displayName: 'Squall channel'
      }
      const { id } = await server.channels.create({ attributes: channel })

      await server.videos.upload({ attributes: { name: 'squall video', channelId: id, nsfw: false } })
    }

    {
      const { id } = await server.channels.create({ attributes: { name: 'rinoa_channel', displayName: 'Rinoa channel' } })

      await server.videos.upload({ attributes: { name: 'rinoa video', channelId: id, nsfw: true, nsfwFlags: NSFWFlag.VIOLENT } })
    }

    {
      const { id } = await server.channels.create({ attributes: { name: 'quistis_channel', displayName: 'Quistis channel' } })

      await server.videos.quickUpload({ name: 'quistis video', channelId: id, privacy: VideoPrivacy.INTERNAL })
    }

    {
      const { id } = await server.channels.create({ attributes: { name: 'selphie_channel', displayName: 'Selphie channel' } })

      await server.videos.quickUpload({ name: 'selphie private video', channelId: id, privacy: VideoPrivacy.PRIVATE })

      const { uuid } = await server.videos.quickUpload({ name: 'selphie blocked video', channelId: id })
      await server.blacklist.add({ videoId: uuid })
    }

    {
      await remoteServer.users.create({ username: 'user1' })
      const channel = {
        name: 'zell_channel',
        displayName: 'Zell channel'
      }
      const { id } = await remoteServer.channels.create({ attributes: channel })

      await remoteServer.videos.upload({ attributes: { channelId: id } })
    }

    await doubleFollow(server, remoteServer)

    command = server.search
  })

  it('Should make a simple search and not have results', async function () {
    const body = await command.searchChannels({ search: 'abc' })

    expect(body.total).to.equal(0)
    expect(body.data).to.have.lengthOf(0)
  })

  it('Should make a search and have results', async function () {
    {
      const search = {
        search: 'Squall',
        start: 0,
        count: 1
      }
      const body = await command.advancedChannelSearch({ search })
      expect(body.total).to.equal(1)
      expect(body.data).to.have.lengthOf(1)

      const channel: VideoChannel = body.data[0]
      expect(channel.name).to.equal('squall_channel')
      expect(channel.displayName).to.equal('Squall channel')
    }

    {
      const search = {
        search: 'Squall',
        start: 1,
        count: 1
      }

      const body = await command.advancedChannelSearch({ search })
      expect(body.total).to.equal(1)
      expect(body.data).to.have.lengthOf(0)
    }
  })

  it('Should also search by account display name', async function () {
    {
      const body = await command.searchChannels({ search: 'roat' })
      expect(body.total).to.equal(0)
      expect(body.data).to.have.lengthOf(0)
    }

    {
      const body = await command.searchChannels({ search: 'root' })
      expect(body.data.map(c => c.displayName)).to.have.members([ 'Squall channel', 'Rinoa channel', 'Zell channel' ])
    }
  })

  it('Should not list channels without videos', async function () {
    {
      const body = await command.searchChannels({ search: 'root_channel' })
      expect(body.data.map(c => c.name)).to.not.include('root_channel')
    }

    // Only private and blocked videos
    {
      const body = await command.searchChannels({ search: 'selphie' })
      expect(body.total).to.equal(0)
      expect(body.data).to.have.lengthOf(0)
    }

    // Still listed when fetching specific channels
    {
      const body = await command.advancedChannelSearch({ search: { handles: [ 'root_channel', 'selphie_channel' ] } })
      expect(body.data.map(c => c.name)).to.have.members([ 'root_channel', 'selphie_channel' ])
    }
  })

  it('Should list channels with internal videos only to logged in users', async function () {
    {
      const body = await command.searchChannels({ search: 'Quistis' })
      expect(body.total).to.equal(0)
      expect(body.data).to.have.lengthOf(0)
    }

    {
      const body = await command.searchChannels({ search: 'Quistis', token: userToken })
      expect(body.total).to.equal(1)
      expect(body.data[0].displayName).to.equal('Quistis channel')
    }
  })

  it('Should not list channels without videos according to NSFW query parameters', async function () {
    const check = async (search: Parameters<SearchCommand['advancedChannelSearch']>[0]['search'], exists: boolean) => {
      const body = await command.advancedChannelSearch({ search: { search: 'Rinoa', ...search } })

      expect(body.total).to.equal(exists ? 1 : 0)
      expect(body.data.map(c => c.displayName)).to.deep.equal(exists ? [ 'Rinoa channel' ] : [])
    }

    // Default instance NSFW policy is display
    await check({}, true)
    await check({ nsfw: 'both' }, true)
    await check({ nsfw: 'true' }, true)

    await check({ nsfw: 'false' }, false)
    await check({ nsfw: 'false', nsfwFlagsIncluded: NSFWFlag.EXPLICIT_SEX }, false)
    await check({ nsfw: 'false', nsfwFlagsIncluded: NSFWFlag.VIOLENT }, true)

    await check({ nsfw: 'both', nsfwFlagsExcluded: NSFWFlag.VIOLENT }, false)
    await check({ nsfw: 'true', nsfwFlagsExcluded: NSFWFlag.VIOLENT }, false)
    await check({ nsfw: 'both', nsfwFlagsExcluded: NSFWFlag.EXPLICIT_SEX }, true)

    {
      const body = await command.advancedChannelSearch({ search: { search: 'Squall', nsfw: 'true' } })
      expect(body.total).to.equal(0)
    }
  })

  it('Should not list channels without videos according to the NSFW settings of the user', async function () {
    const check = async (exists: boolean) => {
      const body = await command.searchChannels({ search: 'Rinoa', token: userToken })

      expect(body.total).to.equal(exists ? 1 : 0)
      expect(body.data.map(c => c.displayName)).to.deep.equal(exists ? [ 'Rinoa channel' ] : [])
    }

    await check(true)

    await server.users.updateMe({ token: userToken, nsfwPolicy: 'do_not_list' })
    await check(false)

    await server.users.updateMe({ token: userToken, nsfwFlagsDisplayed: NSFWFlag.VIOLENT })
    await check(true)

    await server.users.updateMe({
      token: userToken,
      nsfwPolicy: 'display',
      nsfwFlagsDisplayed: NSFWFlag.NONE,
      nsfwFlagsHidden: NSFWFlag.VIOLENT
    })
    await check(false)

    await server.users.updateMe({ token: userToken, nsfwFlagsHidden: NSFWFlag.NONE })
    await check(true)
  })

  it('Should filter by host', async function () {
    {
      const search = { search: 'channel', host: remoteServer.host }

      const body = await command.advancedChannelSearch({ search })
      expect(body.total).to.equal(1)
      expect(body.data).to.have.lengthOf(1)
      expect(body.data[0].displayName).to.equal('Zell channel')
    }

    {
      const search = { search: 'Sq', host: server.host }

      const body = await command.advancedChannelSearch({ search })
      expect(body.total).to.equal(1)
      expect(body.data).to.have.lengthOf(1)
      expect(body.data[0].displayName).to.equal('Squall channel')
    }

    {
      const search = { search: 'Squall', host: 'example.com' }

      const body = await command.advancedChannelSearch({ search })
      expect(body.total).to.equal(0)
      expect(body.data).to.have.lengthOf(0)
    }
  })

  it('Should filter by names', async function () {
    {
      const body = await command.advancedChannelSearch({ search: { handles: [ 'squall_channel', 'zell_channel' ] } })
      expect(body.total).to.equal(1)
      expect(body.data).to.have.lengthOf(1)
      expect(body.data[0].displayName).to.equal('Squall channel')
    }

    {
      const body = await command.advancedChannelSearch({ search: { handles: [ 'squall_channel@' + server.host ] } })
      expect(body.total).to.equal(1)
      expect(body.data).to.have.lengthOf(1)
      expect(body.data[0].displayName).to.equal('Squall channel')
    }

    {
      const body = await command.advancedChannelSearch({ search: { handles: [ 'chocobozzz_channel' ] } })
      expect(body.total).to.equal(0)
      expect(body.data).to.have.lengthOf(0)
    }

    {
      const body = await command.advancedChannelSearch({ search: { handles: [ 'squall_channel', 'zell_channel@' + remoteServer.host ] } })
      expect(body.total).to.equal(2)
      expect(body.data).to.have.lengthOf(2)
      expect(body.data[0].displayName).to.equal('Squall channel')
      expect(body.data[1].displayName).to.equal('Zell channel')
    }
  })

  it('Should sort channels by display name', async function () {
    const handles = [ 'zell_channel@' + remoteServer.host, 'root_channel', 'squall_channel' ]
    const expected = [ 'Main root channel', 'Squall channel', 'Zell channel' ]

    {
      const body = await command.advancedChannelSearch({ search: { handles, sort: 'displayName' } })
      expect(body.data.map(c => c.displayName)).to.deep.equal(expected)
    }

    {
      const body = await command.advancedChannelSearch({ search: { handles, sort: '-displayName' } })
      expect(body.data.map(c => c.displayName)).to.deep.equal([ ...expected ].reverse())
    }
  })

  after(async function () {
    await cleanupTests([ server, remoteServer ])
  })
})
