/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { expect } from 'chai'
import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode, VideoBlacklistType, VideoPrivacy } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  PeerTubeServer,
  SearchCommand,
  setAccessTokensToServers,
  setDefaultAccountAvatar,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'

describe('Test ActivityPub videos search', function () {
  let servers: PeerTubeServer[]
  let videoServer1UUID: string
  let videoServer2UUID: string

  let command: SearchCommand

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)
    await setDefaultAccountAvatar(servers)

    {
      const { uuid } = await servers[0].videos.upload({ attributes: { name: 'video 1 on server 1' } })
      videoServer1UUID = uuid
    }

    {
      const { uuid } = await servers[1].videos.upload({ attributes: { name: 'video 1 on server 2' } })
      videoServer2UUID = uuid
    }

    await waitJobs(servers)

    command = servers[0].search
  })

  it('Should not find a remote video', async function () {
    {
      const search = servers[1].url + '/videos/watch/43'
      const body = await command.searchVideos({ search, token: servers[0].accessToken })

      expect(body.total).to.equal(0)
      expect(body.data).to.be.an('array')
      expect(body.data).to.have.lengthOf(0)
    }

    {
      // Without token
      const search = servers[1].url + '/videos/watch/' + videoServer2UUID
      const body = await command.searchVideos({ search })

      expect(body.total).to.equal(0)
      expect(body.data).to.be.an('array')
      expect(body.data).to.have.lengthOf(0)
    }
  })

  it('Should search a local video', async function () {
    const search = servers[0].url + '/videos/watch/' + videoServer1UUID
    const body = await command.searchVideos({ search })

    expect(body.total).to.equal(1)
    expect(body.data).to.be.an('array')
    expect(body.data).to.have.lengthOf(1)
    expect(body.data[0].name).to.equal('video 1 on server 1')
  })

  it('Should search a local video with an alternative URL', async function () {
    const search = servers[0].url + '/w/' + videoServer1UUID
    const body1 = await command.searchVideos({ search })
    const body2 = await command.searchVideos({ search, token: servers[0].accessToken })

    for (const body of [ body1, body2 ]) {
      expect(body.total).to.equal(1)
      expect(body.data).to.be.an('array')
      expect(body.data).to.have.lengthOf(1)
      expect(body.data[0].name).to.equal('video 1 on server 1')
    }
  })

  it('Should search a local video with a query in URL', async function () {
    const searches = [
      servers[0].url + '/w/' + videoServer1UUID,
      servers[0].url + '/videos/watch/' + videoServer1UUID
    ]

    for (const search of searches) {
      for (const token of [ undefined, servers[0].accessToken ]) {
        const body = await command.searchVideos({ search: search + '?startTime=4', token })

        expect(body.total).to.equal(1)
        expect(body.data).to.be.an('array')
        expect(body.data).to.have.lengthOf(1)
        expect(body.data[0].name).to.equal('video 1 on server 1')
      }
    }
  })

  it('Should search a remote video', async function () {
    const searches = [
      servers[1].url + '/w/' + videoServer2UUID,
      servers[1].url + '/videos/watch/' + videoServer2UUID
    ]

    for (const search of searches) {
      const body = await command.searchVideos({ search, token: servers[0].accessToken })

      expect(body.total).to.equal(1)
      expect(body.data).to.be.an('array')
      expect(body.data).to.have.lengthOf(1)
      expect(body.data[0].name).to.equal('video 1 on server 2')
    }
  })

  it('Should not list this remote video', async function () {
    const { total, data } = await servers[0].videos.list()
    expect(total).to.equal(1)
    expect(data).to.have.lengthOf(1)
    expect(data[0].name).to.equal('video 1 on server 1')
  })

  it('Should update video of server 2, and refresh it on server 1', async function () {
    this.timeout(120000)

    const channelAttributes = {
      name: 'super_channel',
      displayName: 'super channel'
    }
    const created = await servers[1].channels.create({ attributes: channelAttributes })
    const videoChannelId = created.id

    const attributes = {
      name: 'updated',
      tag: [ 'tag1', 'tag2' ],
      privacy: VideoPrivacy.UNLISTED,
      channelId: videoChannelId
    }
    await servers[1].videos.update({ id: videoServer2UUID, attributes })

    await waitJobs(servers)
    // Expire video
    await wait(10000)

    // Will run refresh async
    const search = servers[1].url + '/videos/watch/' + videoServer2UUID
    await command.searchVideos({ search, token: servers[0].accessToken })

    // Wait refresh
    await wait(5000)

    const body = await command.searchVideos({ search, token: servers[0].accessToken })
    expect(body.total).to.equal(1)
    expect(body.data).to.have.lengthOf(1)

    const video = body.data[0]
    expect(video.name).to.equal('updated')
    expect(video.channel.name).to.equal('super_channel')
    expect(video.privacy.id).to.equal(VideoPrivacy.UNLISTED)
  })

  it('Should delete video of server 2, and delete it on server 1', async function () {
    this.timeout(120000)

    await servers[1].videos.remove({ id: videoServer2UUID })

    await waitJobs(servers)
    // Expire video
    await wait(10000)

    // Will run refresh async
    const search = servers[1].url + '/videos/watch/' + videoServer2UUID
    await command.searchVideos({ search, token: servers[0].accessToken })

    // Wait refresh
    await wait(5000)

    const body = await command.searchVideos({ search, token: servers[0].accessToken })
    expect(body.total).to.equal(0)
    expect(body.data).to.have.lengthOf(0)
  })

  it('Should search remote videos with an auto block policy', async function () {
    this.timeout(60000)

    await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [ 'external-link' ] })

    try {
      const userToken = await servers[0].users.generateUserAndToken('user_auto_block_search')

      const { uuid: allowedUUID } = await servers[1].videos.quickUpload({ name: 'remote video allowed' })
      const { uuid: blockedUUID } = await servers[1].videos.upload({
        attributes: { name: 'remote video blocked', description: 'Check example.com' }
      })
      await waitJobs(servers)

      {
        const body = await command.searchVideos({ search: servers[1].url + '/w/' + allowedUUID, token: userToken })
        expect(body.total).to.equal(1)
        expect(body.data[0].uuid).to.equal(allowedUUID)

        const video = await servers[0].videos.get({ id: allowedUUID, token: userToken })
        expect(video.name).to.equal('remote video allowed')
      }

      {
        await command.searchVideos({
          search: servers[1].url + '/w/' + blockedUUID,
          token: userToken,
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })

        const body = await command.searchVideos({ search: servers[1].url + '/w/' + blockedUUID, token: servers[0].accessToken })
        expect(body.total).to.equal(1)
        expect(body.data[0].uuid).to.equal(blockedUUID)
      }

      await waitJobs(servers)

      const { data } = await servers[0].blacklist.list()
      expect(data.map(b => b.video.uuid)).to.deep.equal([ blockedUUID ])
      expect(data[0].type).to.equal(VideoBlacklistType.AUTO_BY_AUTO_TAG_POLICY)
    } finally {
      await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [] })
    }
  })

  it('Should not leak a private video via URI search', async function () {
    const userToken = await servers[0].users.generateUserAndToken('user_private_search')

    const { uuid } = await servers[0].videos.upload({ attributes: { name: 'private video', privacy: VideoPrivacy.PRIVATE } })
    const search = servers[0].url + '/videos/watch/' + uuid

    // Force path where we load the video from local database
    await servers[0].config.updateExistingConfig({ newConfig: { search: { remoteUri: { users: false, anonymous: false } } } })

    await command.searchVideos({ search, token: undefined, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    await command.searchVideos({ search, token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })

    const body = await command.searchVideos({ search, token: servers[0].accessToken })
    expect(body.total).to.equal(1)
    expect(body.data[0].uuid).to.equal(uuid)
  })

  it('Should require authentication or a password to find a password protected video via URI search', async function () {
    const userToken = await servers[0].users.generateUserAndToken('user_password_video_search')
    const videoPassword = 'my super password'

    const { uuid } = await servers[0].videos.upload({
      attributes: { name: 'password protected video', privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ videoPassword ] }
    })
    const search = servers[0].url + '/videos/watch/' + uuid

    // Force path where we load the video from local database
    await servers[0].config.updateExistingConfig({ newConfig: { search: { remoteUri: { users: false, anonymous: false } } } })

    // No password, no auth
    await command.searchVideos({ search, token: undefined, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    // No password, authenticated but not allowed to bypass it
    await command.searchVideos({ search, token: userToken, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    // Wrong password
    await command.searchVideos({
      search,
      token: undefined,
      videoPassword: 'wrong password',
      expectedStatus: HttpStatusCode.FORBIDDEN_403
    })

    // Correct password, no auth needed
    {
      const body = await command.searchVideos({ search, token: undefined, videoPassword })
      expect(body.total).to.equal(1)
      expect(body.data[0].uuid).to.equal(uuid)
    }

    // Owner can find it without a password
    {
      const body = await command.searchVideos({ search, token: servers[0].accessToken })
      expect(body.total).to.equal(1)
      expect(body.data[0].uuid).to.equal(uuid)
    }
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
