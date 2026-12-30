/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { ChangeOwnershipState, HttpStatusCode, UserRole } from '@peertube/peertube-models'
import { cleanupTests, createSingleServer, PeerTubeServer, setAccessTokensToServers } from '@peertube/peertube-server-commands'
import { checkBadCountPagination, checkBadSort, checkBadStartPagination } from '@tests/shared/checks.js'
import { expect } from 'chai'

describe('Test channel change ownership API validator', function () {
  let server: PeerTubeServer
  let userToken: string
  let anotherUserToken: string
  let rootEditorToken: string
  let userEditorToken: string
  let moderatorToken: string
  let ownershipChangeId: number

  // ---------------------------------------------------------------

  before(async function () {
    this.timeout(120000)

    server = await createSingleServer(1)

    await setAccessTokensToServers([ server ])

    await server.channels.create({ attributes: { name: 'root_channel_1' } })
    await server.channels.create({ attributes: { name: 'root_channel_2' } })

    userToken = await server.users.generateUserAndToken('user')
    anotherUserToken = await server.users.generateUserAndToken('another_user')
    rootEditorToken = await server.channelCollaborators.createEditor('root_editor', 'root_channel_1')
    userEditorToken = await server.channelCollaborators.createEditor('user_editor', 'user_channel')
    moderatorToken = await server.users.generateUserAndToken('moderator', UserRole.MODERATOR)
  })

  describe('Create channel ownership change request', function () {
    it('Should fail if not authenticated', async function () {
      await server.changeOwnership.createChannel({
        channelName: 'user_channel',
        username: 'another_user',
        token: null,
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })
    })

    it('Should fail with a channel of another user', async function () {
      for (const token of [ userToken, userEditorToken ]) {
        await server.changeOwnership.createChannel({
          channelName: 'root_channel',
          username: 'another_user',
          token,
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })
      }
    })

    it('Should fail to create a request for a channel of an administrator with a moderator', async function () {
      await server.changeOwnership.createChannel({
        channelName: 'root_channel',
        username: 'moderator',
        token: moderatorToken,
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should fail with a non existing target', async function () {
      await server.changeOwnership.createChannel({
        channelName: 'user_channel',
        username: 'unexisting',
        token: userToken,
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })
    })

    it('Should fail with a non existing channel', async function () {
      await server.changeOwnership.createChannel({
        channelName: 'non_existing_channel',
        username: 'another_user',
        expectedStatus: HttpStatusCode.NOT_FOUND_404
      })
    })

    it('Should fail with the token of a collaborator', async function () {
      await server.changeOwnership.createChannel({
        channelName: 'root_channel_1',
        username: 'user',
        token: rootEditorToken,
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should fail if the target is already the owner of the video', async function () {
      await server.changeOwnership.createChannel({
        channelName: 'root_channel_1',
        username: 'root',
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })
    })

    it('Should succeed with valid params', async function () {
      await server.changeOwnership.createChannel({ channelName: 'root_channel_1', username: 'user' })
    })

    it('Should fail to create a request for a channel with a pending ownership change request', async function () {
      await server.changeOwnership.createChannel({
        channelName: 'root_channel_1',
        username: 'user',
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })
    })
  })

  describe('List ownership change requests', function () {
    it('Should fail with bad pagination/sort params', async function () {
      await checkBadStartPagination(server.url, '/api/v1/video-channels/ownership', server.accessToken)
      await checkBadCountPagination(server.url, '/api/v1/video-channels/ownership', server.accessToken)
      await checkBadSort(server.url, '/api/v1/video-channels/ownership', server.accessToken)
    })

    it('Should fail if not authenticated', async function () {
      await server.changeOwnership.listChannels({ token: null, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    })

    it('Should succeed with valid params', async function () {
      const { data } = await server.changeOwnership.listChannels({ token: userToken })
      ownershipChangeId = data[0].id
    })
  })

  describe('List ownership changes of a specific channel', function () {
    it('Should fail with bad pagination/sort params', async function () {
      await checkBadStartPagination(server.url, '/api/v1/video-channels/root_channel_1/ownership', server.accessToken)
      await checkBadCountPagination(server.url, '/api/v1/video-channels/root_channel_1/ownership', server.accessToken)
      await checkBadSort(server.url, '/api/v1/video-channels/root_channel_1/ownership', server.accessToken)
    })

    it('Should fail if not authenticated', async function () {
      await server.changeOwnership.listOfChannel({
        channelName: 'root_channel_1',
        token: null,
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })
    })

    it('Should fail with a non existing channel', async function () {
      await server.changeOwnership.listOfChannel({
        channelName: 'non_existing_channel',
        expectedStatus: HttpStatusCode.NOT_FOUND_404
      })
    })

    it('Should fail with a channel of another user', async function () {
      for (const token of [ userToken, userEditorToken ]) {
        await server.changeOwnership.listOfChannel({
          channelName: 'root_channel_1',
          token,
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })
      }
    })

    it('Should fail with an invalid state parameter', async function () {
      await server.changeOwnership.listOfChannel({
        channelName: 'root_channel_1',
        state: 'INVALID_STATE' as any,
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })
    })

    it('Should succeed with valid params', async function () {
      for (const token of [ server.accessToken, rootEditorToken ]) {
        const { data, total } = await server.changeOwnership.listOfChannel({
          token,
          channelName: 'root_channel_1'
        })
        expect(total).to.be.a('number')
        expect(data).to.be.an('array')
      }
    })

    it('Should succeed with a state filter', async function () {
      const { data } = await server.changeOwnership.listOfChannel({
        channelName: 'root_channel_1',
        state: ChangeOwnershipState.PENDING
      })
      expect(data).to.be.an('array')
    })
  })

  describe('Reject ownership change request', function () {
    it('Should fail if not authenticated', async function () {
      await server.changeOwnership.refuseChannel({
        ownershipId: ownershipChangeId,
        token: null,
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })
    })

    it('Should fail with a non existing ownership id', async function () {
      await server.changeOwnership.refuseChannel({ ownershipId: 42, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should fail with a ownership of another user', async function () {
      for (const token of [ userEditorToken, anotherUserToken, rootEditorToken ]) {
        await server.changeOwnership.refuseChannel({
          ownershipId: ownershipChangeId,
          token,
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })
      }
    })

    it('Should fail to refuse using the video endpoint', async function () {
      await server.changeOwnership.refuseVideo({
        ownershipId: ownershipChangeId,
        token: userToken,
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })
    })

    it('Should succeed with valid params', async function () {
      await server.changeOwnership.refuseChannel({ ownershipId: ownershipChangeId, token: userToken })
    })

    it('Should fail to reject a non pending request', async function () {
      await server.changeOwnership.refuseChannel({
        ownershipId: ownershipChangeId,
        token: userToken,
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })
    })
  })

  describe('Accept ownership change request', function () {
    before(async function () {
      await server.changeOwnership.createChannel({
        channelName: 'root_channel_2',
        username: 'user'
      })

      const { data } = await server.changeOwnership.listChannels({ token: userToken, sort: '-createdAt' })
      ownershipChangeId = data[0].id
    })

    it('Should fail if not authenticated', async function () {
      await server.changeOwnership.acceptChannel({
        ownershipId: ownershipChangeId,
        token: null,
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })
    })

    it('Should fail with a non existing ownership id', async function () {
      await server.changeOwnership.acceptChannel({
        ownershipId: 42,
        token: userToken,
        expectedStatus: HttpStatusCode.NOT_FOUND_404
      })
    })

    it('Should fail with a ownership of another user', async function () {
      for (const token of [ userEditorToken, anotherUserToken ]) {
        await server.changeOwnership.acceptChannel({
          ownershipId: ownershipChangeId,
          token,
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })
      }
    })

    it('Should succeed with valid params', async function () {
      await server.changeOwnership.acceptChannel({
        ownershipId: ownershipChangeId,
        token: userToken
      })
    })

    it('Should fail to accept a non pending request', async function () {
      await server.changeOwnership.acceptChannel({
        ownershipId: ownershipChangeId,
        token: userToken,
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })
    })
  })

  describe('Accept ownership change request on behalf of the next owner', function () {
    before(async function () {
      this.timeout(60000)

      await server.channels.create({ attributes: { name: 'root_channel_3' } })
      await server.channels.create({ attributes: { name: 'root_channel_4' } })
      await server.channels.create({ attributes: { name: 'root_channel_5' } })
      await server.channels.create({ attributes: { name: 'root_channel_6' } })

      await server.users.generateUserAndToken('moderator2', UserRole.MODERATOR)
      await server.users.create({ username: 'quota_limited_channel_target', videoQuota: 0 })
      await server.users.create({ username: 'no_channel_target', maxVideoChannels: 0 })

      await server.changeOwnership.createChannel({ channelName: 'root_channel_3', username: 'user' })
      await server.changeOwnership.createChannel({ channelName: 'root_channel_4', username: 'quota_limited_channel_target' })
      await server.changeOwnership.createChannel({ channelName: 'root_channel_5', username: 'moderator2' })
      await server.changeOwnership.createChannel({ channelName: 'root_channel_6', username: 'no_channel_target' })
    })

    it('Should fail to accept, on behalf of another moderator, a pending channel ownership change, with a moderator', async function () {
      const { data } = await server.changeOwnership.listOfChannel({ channelName: 'root_channel_5' })
      const ownershipId = data[0].id

      await server.changeOwnership.acceptChannel({
        ownershipId,
        token: moderatorToken,
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should fail to accept, on behalf of a user whose quota is exceeded, a pending channel ownership change, with a moderator', async function () {
      const { data } = await server.changeOwnership.listOfChannel({ channelName: 'root_channel_4' })
      const ownershipId = data[0].id

      await server.changeOwnership.acceptChannel({
        ownershipId,
        token: moderatorToken,
        expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413
      })
    })

    it('Should fail to accept a pending channel ownership change when next owner maxVideoChannels is reached', async function () {
      const { data } = await server.changeOwnership.listOfChannel({ channelName: 'root_channel_6' })
      const ownershipId = data[0].id

      await server.changeOwnership.acceptChannel({
        ownershipId,
        token: moderatorToken,
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      })
    })

    it('Should succeed to accept, on behalf of a regular user, a pending channel ownership change, with a moderator', async function () {
      const { data } = await server.changeOwnership.listOfChannel({ channelName: 'root_channel_3' })
      const ownershipId = data[0].id

      await server.changeOwnership.acceptChannel({ ownershipId, token: moderatorToken })

      const channel = await server.channels.get({ channelName: 'root_channel_3' })
      expect(channel.ownerAccount.name).to.equal('user')
    })

    it('Should succeed to transfer the last channel of a user', async function () {
      const senderToken = await server.users.generateUserAndToken('single_channel_sender')
      await server.changeOwnership.createChannel({
        channelName: 'single_channel_sender_channel',
        username: 'user',
        token: senderToken
      })

      const { data } = await server.changeOwnership.listOfChannel({ channelName: 'single_channel_sender_channel', token: senderToken })
      await server.changeOwnership.acceptChannel({ ownershipId: data[0].id, token: userToken })

      const sender = await server.users.getMyInfo({ token: senderToken })
      expect(sender.videoChannels).to.have.lengthOf(0)
    })
  })

  describe('Delete ownership change request', function () {
    let deleteOwnershipChangeId: number

    before(async function () {
      await server.changeOwnership.createChannel({ channelName: 'root_channel_2', username: 'another_user' })

      const { data } = await server.changeOwnership.listOfChannel({ channelName: 'root_channel_2' })
      deleteOwnershipChangeId = data[0].id
    })

    it('Should fail if not authenticated', async function () {
      await server.changeOwnership.deleteChannel({
        ownershipId: deleteOwnershipChangeId,
        token: null,
        expectedStatus: HttpStatusCode.UNAUTHORIZED_401
      })
    })

    it('Should fail with a non existing ownership id', async function () {
      await server.changeOwnership.deleteChannel({ ownershipId: 42, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should fail by another user', async function () {
      await server.changeOwnership.deleteChannel({
        ownershipId: deleteOwnershipChangeId,
        token: anotherUserToken,
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should fail by an editor', async function () {
      await server.changeOwnership.deleteChannel({
        ownershipId: deleteOwnershipChangeId,
        token: rootEditorToken,
        expectedStatus: HttpStatusCode.FORBIDDEN_403
      })
    })

    it('Should succeed with valid params', async function () {
      await server.changeOwnership.deleteChannel({ ownershipId: deleteOwnershipChangeId })
    })

    it('Should fail to delete a non existing request', async function () {
      await server.changeOwnership.deleteChannel({
        ownershipId: deleteOwnershipChangeId,
        expectedStatus: HttpStatusCode.NOT_FOUND_404
      })
    })

    it('Should fail with a non pending request', async function () {
      await server.changeOwnership.createChannel({ channelName: 'root_channel_2', username: 'another_user', token: userToken })

      const { data } = await server.changeOwnership.listOfChannel({ channelName: 'root_channel_2' })
      const newOwnershipChangeId = data[0].id

      await server.changeOwnership.acceptChannel({ ownershipId: newOwnershipChangeId, token: anotherUserToken })

      await server.changeOwnership.deleteChannel({ ownershipId: newOwnershipChangeId, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })
    })
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
