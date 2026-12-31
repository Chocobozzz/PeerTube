/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { ChangeOwnershipState, HttpStatusCode, VideoPrivacy } from '@peertube/peertube-models'
import {
  ChangeOwnershipCommand,
  cleanupTests,
  createMultipleServers,
  createSingleServer,
  doubleFollow,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test video change ownership - nominal', function () {
  let servers: PeerTubeServer[] = []

  const firstUser = 'first'
  const secondUser = 'second'

  let firstUserToken = ''
  let firstUserChannelId: number

  let secondUserToken = ''
  let secondUserChannelId: number

  let unrelatedUserToken = ''

  let firstUserEditorToken = ''
  let secondUserEditorToken = ''

  let lastRequestId: number

  let liveId: number

  let command: ChangeOwnershipCommand

  before(async function () {
    this.timeout(240000)

    servers = await createMultipleServers(2)
    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    await servers[0].config.updateExistingConfig({
      newConfig: {
        transcoding: {
          enabled: false
        },
        live: {
          enabled: true
        }
      }
    })

    firstUserToken = await servers[0].users.generateUserAndToken(firstUser)
    secondUserToken = await servers[0].users.generateUserAndToken(secondUser)
    unrelatedUserToken = await servers[0].users.generateUserAndToken('unrelated')

    firstUserEditorToken = await servers[0].channelCollaborators.createEditor('first_user_editor', firstUser + '_channel')
    secondUserEditorToken = await servers[0].channelCollaborators.createEditor('second_user_editor', secondUser + '_channel')

    {
      const { videoChannels } = await servers[0].users.getMyInfo({ token: firstUserToken })
      firstUserChannelId = videoChannels[0].id
    }

    {
      const { videoChannels } = await servers[0].users.getMyInfo({ token: secondUserToken })
      secondUserChannelId = videoChannels[0].id
    }

    {
      const attributes = {
        name: 'my super name',
        description: 'my super description'
      }
      const { id } = await servers[0].videos.upload({ token: firstUserToken, attributes })

      servers[0].store.videoCreated = await servers[0].videos.get({ id })
    }

    {
      const attributes = { name: 'live', channelId: firstUserChannelId, privacy: VideoPrivacy.PUBLIC }
      const video = await servers[0].live.create({ token: firstUserToken, fields: attributes })

      liveId = video.id
    }

    command = servers[0].changeOwnership

    await doubleFollow(servers[0], servers[1])
  })

  it('Should not have video change ownership', async function () {
    for (const token of [ firstUserToken, secondUserToken, unrelatedUserToken ]) {
      const body = await command.listVideos({ token })

      expect(body.total).to.equal(0)
      expect(body.data).to.be.an('array')
      expect(body.data.length).to.equal(0)
    }
  })

  it('Should send a request to change ownership of a video', async function () {
    await command.createVideo({ token: firstUserToken, videoId: servers[0].store.videoCreated.id, username: secondUser })
  })

  it('Should correctly list ownership change', async function () {
    {
      const body = await command.listVideos({ token: unrelatedUserToken })

      expect(body.total).to.equal(0)
      expect(body.data).to.be.an('array')
      expect(body.data.length).to.equal(0)
    }

    for (const token of [ firstUserToken, secondUserToken ]) {
      const body = await command.listVideos({ token })

      expect(body.total).to.equal(1)
      expect(body.data).to.be.an('array')
      expect(body.data.length).to.equal(1)

      const entry = body.data[0]

      expect(entry.createdAt).to.exist
      expect(entry.id).to.exist
      expect(entry.initiatorAccount.name).to.equal(firstUser)
      expect(entry.nextOwnerAccount.name).to.equal(secondUser)

      expect(entry.state.id).to.equal(ChangeOwnershipState.PENDING)
      expect(entry.video.name).to.equal('my super name')
      expect(entry.video.uuid).to.exist
      expect(entry.video.shortUUID).to.exist
      expect(entry.video.nsfw).to.be.true
      expect(entry.video.isLive).to.be.false
      expect(entry.video.publishedAt).to.exist
      expect(entry.video.thumbnails).to.have.length.above(2)

      lastRequestId = body.data[0].id
    }
  })

  it('Should not be possible to refuse the change of ownership from first user', async function () {
    await command.refuseVideo({ token: firstUserToken, ownershipId: lastRequestId, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
  })

  it('Should be possible to refuse the change of ownership from second user', async function () {
    await command.refuseVideo({ token: secondUserToken, ownershipId: lastRequestId })
  })

  it('Should send a new request to change ownership of a video', async function () {
    await command.createVideo({ token: firstUserToken, videoId: servers[0].store.videoCreated.id, username: secondUser })
  })

  it('Should return two requests to change ownership for the second user', async function () {
    {
      const body = await command.listVideos({ token: unrelatedUserToken })

      expect(body.total).to.equal(0)
      expect(body.data).to.be.an('array')
      expect(body.data.length).to.equal(0)
    }

    for (const token of [ firstUserToken, secondUserToken ]) {
      const body = await command.listVideos({ token })

      expect(body.total).to.equal(2)
      expect(body.data).to.be.an('array')
      expect(body.data.length).to.equal(2)

      lastRequestId = body.data[0].id
    }
  })

  it('Should correctly sort/paginate ownership change list', async function () {
    const body = await command.listVideos({ token: secondUserToken, start: 1, count: 1, sort: 'createdAt' })

    expect(body.total).to.equal(2)
    expect(body.data).to.be.an('array')
    expect(body.data.length).to.equal(1)

    const entry = body.data[0]
    expect(entry.state.id).to.equal(ChangeOwnershipState.PENDING)
  })

  it('Should list change ownership requests for collaborators', async function () {
    const body = await command.listVideos({ token: firstUserEditorToken })

    expect(body.total).to.equal(2)
    expect(body.data).to.be.an('array')
    expect(body.data.length).to.equal(2)
  })

  it('Should not list change ownership requests for collaborators of a channel of next owner', async function () {
    const body = await command.listVideos({ token: secondUserEditorToken })

    expect(body.total).to.equal(0)
    expect(body.data).to.be.an('array')
    expect(body.data.length).to.equal(0)
  })

  it('Should not be possible to accept the change of ownership from first user', async function () {
    await command.acceptVideo({
      token: firstUserToken,
      ownershipId: lastRequestId,
      channelId: secondUserChannelId,
      expectedStatus: HttpStatusCode.FORBIDDEN_403
    })
  })

  it('Should be possible to accept the change of ownership from second user', async function () {
    await command.acceptVideo({ token: secondUserToken, ownershipId: lastRequestId, channelId: secondUserChannelId })

    await waitJobs(servers)
  })

  it('Should have the channel of the video updated', async function () {
    for (const server of servers) {
      const video = await server.videos.get({ id: servers[0].store.videoCreated.uuid })

      expect(video.name).to.equal('my super name')
      expect(video.channel.displayName).to.equal('Main second channel')
      expect(video.channel.name).to.equal('second_channel')
    }
  })

  it('Should send a request to change ownership of a live', async function () {
    await command.createVideo({ token: firstUserToken, videoId: liveId, username: secondUser })

    const body = await command.listVideos({ token: secondUserToken })

    expect(body.total).to.equal(3)
    expect(body.data.length).to.equal(3)

    lastRequestId = body.data[0].id
  })

  it('Should delete an ownership change request', async function () {
    const { data } = await command.listOfVideo({ videoId: liveId })
    const ownershipChangeId = data[0].id

    await command.deleteVideo({ ownershipId: ownershipChangeId, token: firstUserToken })

    const bodyAfterDelete = await command.listOfVideo({ videoId: liveId, state: ChangeOwnershipState.PENDING })
    expect(bodyAfterDelete.total).to.equal(0)
  })

  it('Should accept a live ownership change', async function () {
    const { streamKey: oldStreamKey } = await servers[0].live.get({ token: firstUserToken, videoId: liveId })

    await command.createVideo({ token: firstUserToken, videoId: liveId, username: secondUser })
    const body = await command.listVideos({ token: secondUserToken })
    lastRequestId = body.data[0].id

    await command.acceptVideo({ token: secondUserToken, ownershipId: lastRequestId, channelId: secondUserChannelId })

    const { streamKey: newStreamKey } = await servers[0].live.get({ token: secondUserToken, videoId: liveId })
    expect(newStreamKey).to.exist
    expect(newStreamKey).to.not.equal(oldStreamKey)

    await waitJobs(servers)

    for (const server of servers) {
      const video = await server.videos.get({ id: servers[0].store.videoCreated.uuid })

      expect(video.name).to.equal('my super name')
      expect(video.channel.displayName).to.equal('Main second channel')
      expect(video.channel.name).to.equal('second_channel')
    }
  })

  it('Should list ownership changes for a specific video', async function () {
    const body = await command.listOfVideo({ videoId: servers[0].store.videoCreated.id })

    expect(body.total).to.equal(2)
    expect(body.data).to.be.an('array')
    expect(body.data.length).to.equal(2)
    expect(body.data[0].video.id).to.equal(servers[0].store.videoCreated.id)

    expect(body.data.map(i => i.status)).to.have.members([ 'ACCEPTED', 'REFUSED' ])
    expect(body.data.map(i => i.state.label)).to.have.members([ 'Accepted', 'Rejected' ])
    expect(body.data.map(i => i.state.id)).to.have.members([ ChangeOwnershipState.ACCEPTED, ChangeOwnershipState.REJECTED ])
  })

  it('Should list ownership changes with state filter', async function () {
    const body = await command.listOfVideo({
      videoId: servers[0].store.videoCreated.id,
      state: ChangeOwnershipState.ACCEPTED
    })

    expect(body.total).to.equal(1)

    expect(body.data[0].status).to.equal('ACCEPTED')
    expect(body.data[0].state.id).to.equal(ChangeOwnershipState.ACCEPTED)
    expect(body.data[0].state.label).to.equal('Accepted')
  })

  describe('Pending requests of a removed collaborator', function () {
    let videoId: string

    async function checkPending (total: number, id = videoId) {
      const body = await command.listOfVideo({ videoId: id, state: ChangeOwnershipState.PENDING })
      expect(body.total).to.equal(total)
    }

    before(async function () {
      const { uuid } = await servers[0].videos.quickUpload({ name: 'pending request', token: firstUserToken })
      videoId = uuid
    })

    it('Should only delete requests sent by a removed collaborator', async function () {
      const channel = firstUser + '_channel'
      const { data } = await servers[0].channelCollaborators.list({ channel })
      const { id } = data.find(c => c.account.name === 'first_user_editor')

      const { uuid: ownerVideoId } = await servers[0].videos.quickUpload({ name: 'owner request', token: firstUserToken })
      await command.createVideo({ token: firstUserToken, videoId: ownerVideoId, username: 'unrelated' })

      await command.createVideo({ token: firstUserEditorToken, videoId, username: 'unrelated' })
      await checkPending(1)

      await servers[0].channelCollaborators.remove({ channel, id, token: firstUserToken })
      await checkPending(0)

      const { data: remaining } = await command.listVideos({ token: unrelatedUserToken })
      expect(remaining).to.have.lengthOf(1)
      expect(remaining[0].video.uuid).to.equal(ownerVideoId)
    })

    it('Should also delete these requests if the video has been moved to another channel', async function () {
      const oldChannel = firstUser + '_channel'
      const newChannel = firstUser + '_channel_2'
      const editor = 'moved_video_editor'

      const { id: newChannelId } = await servers[0].channels.create({ token: firstUserToken, attributes: { name: newChannel } })
      const editorToken = await servers[0].users.generateUserAndToken(editor)

      // The request was sent in the old channel: the editor is removed from the old channel, and then from the new one
      for (const removedFrom of [ oldChannel, newChannel ]) {
        for (const channel of [ oldChannel, newChannel ]) {
          const { data } = await servers[0].channelCollaborators.list({ channel })
          if (data.some(c => c.account.name === editor)) continue

          await servers[0].channelCollaborators.addEditor({ channel, editor, editorToken })
        }

        const { uuid } = await servers[0].videos.quickUpload({ name: 'moved video', token: firstUserToken })
        const { uuid: ownerVideoId } = await servers[0].videos.quickUpload({ name: 'moved owner video', token: firstUserToken })

        await command.createVideo({ token: editorToken, videoId: uuid, username: 'unrelated' })
        await command.createVideo({ token: firstUserToken, videoId: ownerVideoId, username: 'unrelated' })

        for (const id of [ uuid, ownerVideoId ]) {
          await servers[0].videos.update({ token: firstUserToken, id, attributes: { channelId: newChannelId } })
        }

        await checkPending(1, uuid)

        const { data } = await servers[0].channelCollaborators.list({ channel: removedFrom })
        const { id } = data.find(c => c.account.name === editor)
        await servers[0].channelCollaborators.remove({ channel: removedFrom, id, token: firstUserToken })

        await checkPending(0, uuid)
        await checkPending(1, ownerVideoId)
      }
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})

describe('Test video change ownership - quota too small', function () {
  let server: PeerTubeServer
  const firstUser = 'first'
  const secondUser = 'second'

  let firstUserToken = ''
  let secondUserToken = ''
  let lastRequestId: number

  before(async function () {
    this.timeout(50000)

    // Run one server
    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])

    await server.users.create({ username: secondUser, videoQuota: 10 })

    firstUserToken = await server.users.generateUserAndToken(firstUser)
    secondUserToken = await server.login.getAccessToken(secondUser)

    // Upload some videos on the server
    const attributes = {
      name: 'my super name',
      description: 'my super description'
    }
    await server.videos.upload({ token: firstUserToken, attributes })

    await waitJobs(server)

    const { data } = await server.videos.list()
    expect(data.length).to.equal(1)

    server.store.videoCreated = data.find(video => video.name === 'my super name')
  })

  it('Should send a request to change ownership of a video', async function () {
    await server.changeOwnership.createVideo({ token: firstUserToken, videoId: server.store.videoCreated.id, username: secondUser })
  })

  it('Should not be possible to accept the change of ownership from second user because of exceeded quota', async function () {
    const body = await server.changeOwnership.listVideos({ token: secondUserToken })
    lastRequestId = body.data[0].id

    const { videoChannels } = await server.users.getMyInfo({ token: secondUserToken })
    const channelId = videoChannels[0].id

    await server.changeOwnership.acceptVideo({
      token: secondUserToken,
      ownershipId: lastRequestId,
      channelId,
      expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413
    })
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
