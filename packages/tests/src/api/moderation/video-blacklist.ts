/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { sortObjectComparator } from '@peertube/peertube-core-utils'
import {
  AuditLogEntityType,
  HttpStatusCode,
  LiveVideoError,
  UserAdminFlag,
  UserNotificationType,
  UserNotificationType_Type,
  UserRole,
  VideoBlacklist,
  VideoBlacklistType,
  VideoBlacklistType_Type,
  VideoPrivacy
} from '@peertube/peertube-models'
import {
  BlacklistCommand,
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  makeActivityPubGetRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultChannelAvatar,
  stopFfmpeg,
  testFfmpegStreamError,
  waitJobs,
  waitUntilLivePublishedOnAllServers
} from '@peertube/peertube-server-commands'
import { FIXTURE_URLS } from '@tests/shared/fixture-urls.js'
import { expect } from 'chai'

describe('Test video blacklist', function () {
  let servers: PeerTubeServer[] = []
  let videoId: number
  let command: BlacklistCommand

  async function blacklistVideosOnServer (server: PeerTubeServer) {
    const { data } = await server.videos.list()

    for (const video of data) {
      await server.blacklist.add({ videoId: video.id, reason: 'super reason' })
    }
  }

  before(async function () {
    this.timeout(120000)

    // Run servers
    servers = await createMultipleServers(2)

    // Get the access tokens
    await setAccessTokensToServers(servers)

    // Server 1 and server 2 follow each other
    await doubleFollow(servers[0], servers[1])
    await setDefaultChannelAvatar(servers[0])

    // Upload 2 videos on server 2
    await servers[1].videos.upload({ attributes: { name: 'My 1st video', description: 'A video on server 2' } })
    await servers[1].videos.upload({ attributes: { name: 'My 2nd video', description: 'A video on server 2' } })

    // Wait videos propagation, server 2 has transcoding enabled
    await waitJobs(servers)

    command = servers[0].blacklist

    // Blacklist the two videos on server 1
    await blacklistVideosOnServer(servers[0])
  })

  describe('When listing/searching videos', function () {
    it('Should not have the video blacklisted in videos list/search on server 1', async function () {
      {
        const { total, data } = await servers[0].videos.list()

        expect(total).to.equal(0)
        expect(data).to.be.an('array')
        expect(data.length).to.equal(0)
      }

      {
        const body = await servers[0].search.searchVideos({ search: 'video' })

        expect(body.total).to.equal(0)
        expect(body.data).to.be.an('array')
        expect(body.data.length).to.equal(0)
      }
    })

    it('Should have the blacklisted video in videos list/search on server 2', async function () {
      {
        const { total, data } = await servers[1].videos.list()

        expect(total).to.equal(2)
        expect(data).to.be.an('array')
        expect(data.length).to.equal(2)
      }

      {
        const body = await servers[1].search.searchVideos({ search: 'video' })

        expect(body.total).to.equal(2)
        expect(body.data).to.be.an('array')
        expect(body.data.length).to.equal(2)
      }
    })
  })

  describe('When listing manually blacklisted videos', function () {
    it('Should display all the blacklisted videos', async function () {
      const body = await command.list()
      expect(body.total).to.equal(2)

      const blacklistedVideos = body.data
      expect(blacklistedVideos).to.be.an('array')
      expect(blacklistedVideos.length).to.equal(2)

      for (const blacklistedVideo of blacklistedVideos) {
        expect(blacklistedVideo.reason).to.equal('super reason')
        videoId = blacklistedVideo.video.id
      }
    })

    it('Should display all the blacklisted videos when applying manual type filter', async function () {
      const body = await command.list({ type: VideoBlacklistType.MANUAL })
      expect(body.total).to.equal(2)

      const blacklistedVideos = body.data
      expect(blacklistedVideos).to.be.an('array')
      expect(blacklistedVideos.length).to.equal(2)
    })

    it('Should display nothing when applying automatic type filter', async function () {
      const body = await command.list({ type: VideoBlacklistType.AUTO_BY_INSTANCE_POLICY })
      expect(body.total).to.equal(0)

      const blacklistedVideos = body.data
      expect(blacklistedVideos).to.be.an('array')
      expect(blacklistedVideos.length).to.equal(0)
    })

    it('Should search blacklisted videos by name', async function () {
      {
        const body = await command.list({ search: '1st' })
        expect(body.total).to.equal(1)
        expect(body.data).to.have.lengthOf(1)
        expect(body.data[0].video.name).to.equal('My 1st video')
      }

      {
        const body = await command.list({ search: 'video', count: 1 })
        expect(body.total).to.equal(2)
        expect(body.data).to.have.lengthOf(1)
      }

      {
        const body = await command.list({ search: 'nothing' })
        expect(body.total).to.equal(0)
        expect(body.data).to.have.lengthOf(0)
      }
    })

    it('Should get the correct sort when sorting by descending id', async function () {
      const body = await command.list({ sort: '-id' })
      expect(body.total).to.equal(2)

      const blacklistedVideos = body.data
      expect(blacklistedVideos).to.be.an('array')
      expect(blacklistedVideos.length).to.equal(2)

      const result = [ ...body.data ].sort(sortObjectComparator('id', 'desc'))
      expect(blacklistedVideos).to.deep.equal(result)
    })

    it('Should get the correct sort when sorting by descending video name', async function () {
      const body = await command.list({ sort: '-name' })
      expect(body.total).to.equal(2)

      const blacklistedVideos = body.data
      expect(blacklistedVideos).to.be.an('array')
      expect(blacklistedVideos.length).to.equal(2)

      const result = [ ...body.data ].sort(sortObjectComparator('name', 'desc'))
      expect(blacklistedVideos).to.deep.equal(result)
    })

    it('Should get the correct sort when sorting by ascending creation date', async function () {
      const body = await command.list({ sort: 'createdAt' })
      expect(body.total).to.equal(2)

      const blacklistedVideos = body.data
      expect(blacklistedVideos).to.be.an('array')
      expect(blacklistedVideos.length).to.equal(2)

      const result = [ ...body.data ].sort(sortObjectComparator('createdAt', 'asc'))
      expect(blacklistedVideos).to.deep.equal(result)
    })
  })

  describe('When updating blacklisted videos', function () {
    it('Should change the reason', async function () {
      await command.update({ videoId, reason: 'my super reason updated' })

      const body = await command.list({ sort: '-name' })
      const video = body.data.find(b => b.video.id === videoId)

      expect(video.reason).to.equal('my super reason updated')
    })

    it('Should set an internal note', async function () {
      await command.update({ videoId, internalNote: 'internal moderation note' })

      const body = await command.list()
      const video = body.data.find(b => b.video.id === videoId)

      expect(video.internalNote).to.equal('internal moderation note')
    })

    it('Should update the internal note', async function () {
      await command.update({ videoId, internalNote: 'updated internal note' })

      const body = await command.list()
      const video = body.data.find(b => b.video.id === videoId)

      expect(video.internalNote).to.equal('updated internal note')
    })

    it('Should clear the internal note', async function () {
      await command.update({ videoId, internalNote: null })

      const body = await command.list()
      const video = body.data.find(b => b.video.id === videoId)

      expect(video.internalNote).to.not.exist
    })
  })

  describe('When listing my videos', function () {
    it('Should display blacklisted videos', async function () {
      await blacklistVideosOnServer(servers[1])

      const { total, data } = await servers[1].videos.listMyVideos()

      expect(total).to.equal(2)
      expect(data).to.have.lengthOf(2)

      for (const video of data) {
        expect(video.blacklisted).to.be.true
        expect(video.blacklistedReason).to.equal('super reason')
      }
    })
  })

  describe('When removing a blacklisted video', function () {
    let videoToRemove: VideoBlacklist
    let blacklist = []

    it('Should not have any video in videos list on server 1', async function () {
      const { total, data } = await servers[0].videos.list()
      expect(total).to.equal(0)
      expect(data).to.be.an('array')
      expect(data.length).to.equal(0)
    })

    it('Should remove a video from the blacklist on server 1', async function () {
      // Get one video in the blacklist
      const body = await command.list({ sort: '-name' })
      videoToRemove = body.data[0]
      blacklist = body.data.slice(1)

      // Remove it
      await command.remove({ videoId: videoToRemove.video.id })
    })

    it('Should have the ex-blacklisted video in videos list on server 1', async function () {
      const { total, data } = await servers[0].videos.list()
      expect(total).to.equal(1)

      expect(data).to.be.an('array')
      expect(data.length).to.equal(1)

      expect(data[0].name).to.equal(videoToRemove.video.name)
      expect(data[0].id).to.equal(videoToRemove.video.id)
    })

    it('Should not have the ex-blacklisted video in videos blacklist list on server 1', async function () {
      const body = await command.list({ sort: '-name' })
      expect(body.total).to.equal(1)

      const videos = body.data
      expect(videos).to.be.an('array')
      expect(videos.length).to.equal(1)
      expect(videos).to.deep.equal(blacklist)
    })

    it('Should filter videos on their block state', async function () {
      {
        const { total, data } = await servers[0].videos.listAllForAdmin()
        expect(total).to.equal(2)
        expect(data).to.have.lengthOf(2)
      }

      {
        const { total, data } = await servers[0].videos.listAllForAdmin({ isBlocked: true })
        expect(total).to.equal(1)
        expect(data).to.have.lengthOf(1)
        expect(data[0].id).to.equal(blacklist[0].video.id)
        expect(data[0].blacklisted).to.be.true
      }

      {
        const { total, data } = await servers[0].videos.listAllForAdmin({ isBlocked: false })
        expect(total).to.equal(1)
        expect(data).to.have.lengthOf(1)
        expect(data[0].id).to.equal(videoToRemove.video.id)
        expect(data[0].blacklisted).to.be.false
      }
    })

    it('Should filter blocked videos even without the blacklisted include', async function () {
      {
        const { total, data } = await servers[0].videos.list({ isBlocked: true, token: servers[0].accessToken })
        expect(total).to.equal(1)
        expect(data[0].id).to.equal(blacklist[0].video.id)
      }

      {
        const body = await servers[0].search.advancedVideoSearch({
          search: { search: 'video', isBlocked: true },
          token: servers[0].accessToken
        })
        expect(body.total).to.equal(1)
        expect(body.data[0].id).to.equal(blacklist[0].video.id)
      }

      {
        const body = await servers[0].search.advancedVideoSearch({
          search: { search: 'video', isBlocked: false },
          token: servers[0].accessToken
        })
        expect(body.total).to.equal(1)
        expect(body.data[0].id).to.equal(videoToRemove.video.id)
      }
    })
  })

  describe('When blacklisting local videos', function () {
    let video3UUID: string
    let video4UUID: string

    before(async function () {
      {
        const { uuid } = await servers[0].videos.upload({ attributes: { name: 'Video 3' } })
        video3UUID = uuid
      }
      {
        const { uuid } = await servers[0].videos.upload({ attributes: { name: 'Video 4' } })
        video4UUID = uuid
      }

      await waitJobs(servers)
    })

    it('Should blacklist video 3 and keep it federated', async function () {
      // TODO: check reason and internal note
      await command.add({ videoId: video3UUID, reason: 'super reason', internalNote: 'my internal note', unfederate: false })

      {
        const { data } = await servers[0].blacklist.list({ sort: '-createdAt' })
        const blacklist = data[0]
        expect(blacklist.reason).to.equal('super reason')
        expect(blacklist.internalNote).to.equal('my internal note')
      }

      await waitJobs(servers)

      {
        const { data } = await servers[0].videos.list()
        expect(data.find(v => v.uuid === video3UUID)).to.be.undefined
      }

      {
        const { data } = await servers[1].videos.list()
        expect(data.find(v => v.uuid === video3UUID)).to.not.be.undefined
      }
    })

    it('Should unfederate the video', async function () {
      await command.add({ videoId: video4UUID, reason: 'super reason', unfederate: true })

      await waitJobs(servers)

      for (const server of servers) {
        const { data } = await server.videos.list()
        expect(data.find(v => v.uuid === video4UUID)).to.be.undefined
      }
    })

    it('Should have the video unfederated even after an Update AP message', async function () {
      await servers[0].videos.update({ id: video4UUID, attributes: { description: 'super description' } })

      await waitJobs(servers)

      for (const server of servers) {
        const { data } = await server.videos.list()
        expect(data.find(v => v.uuid === video4UUID)).to.be.undefined
      }
    })

    it('Should have the correct video blacklist unfederate attribute', async function () {
      const body = await command.list({ sort: 'createdAt' })

      const blacklistedVideos = body.data
      const video3Blacklisted = blacklistedVideos.find(b => b.video.uuid === video3UUID)
      const video4Blacklisted = blacklistedVideos.find(b => b.video.uuid === video4UUID)

      expect(video3Blacklisted.unfederated).to.be.false
      expect(video4Blacklisted.unfederated).to.be.true
    })

    it('Should not have AP comments/announces/likes/dislikes', async function () {
      await makeActivityPubGetRequest(servers[0].url, `/videos/watch/${video3UUID}/comments`, HttpStatusCode.UNAUTHORIZED_401)
      await makeActivityPubGetRequest(servers[0].url, `/videos/watch/${video3UUID}/announces`, HttpStatusCode.UNAUTHORIZED_401)
      await makeActivityPubGetRequest(servers[0].url, `/videos/watch/${video3UUID}/likes`, HttpStatusCode.UNAUTHORIZED_401)
      await makeActivityPubGetRequest(servers[0].url, `/videos/watch/${video3UUID}/dislikes`, HttpStatusCode.UNAUTHORIZED_401)
    })

    it('Should remove the video from blacklist and re-federate the video', async function () {
      await command.remove({ videoId: video4UUID })

      await waitJobs(servers)

      for (const server of servers) {
        const { data } = await server.videos.list()
        expect(data.find(v => v.uuid === video4UUID)).to.not.be.undefined
      }
    })

    it('Should not crash when un-federating an internal blacklisted video', async function () {
      const video = await servers[0].videos.quickUpload({ name: 'internal video', privacy: VideoPrivacy.INTERNAL })
      await command.add({ videoId: video.uuid, reason: 'super reason', unfederate: true })
    })
  })

  describe('When auto blacklist videos', function () {
    let userWithoutFlag: string
    let userWithFlag: string
    let channelOfUserWithoutFlag: number

    async function checkBlacklist (videoUUID: string, password?: string) {
      await servers[0].videos.get({ id: videoUUID, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })

      if (password) {
        await servers[0].videos.getWithPassword({ id: videoUUID, password, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
      }
    }

    before(async function () {
      await servers[0].config.enableAutoBlacklist()

      {
        const user = { username: 'user_without_flag', password: 'password' }
        await servers[0].users.create({
          username: user.username,
          adminFlags: UserAdminFlag.NONE,
          password: user.password,
          role: UserRole.USER
        })

        userWithoutFlag = await servers[0].login.getAccessToken(user)

        const { videoChannels } = await servers[0].users.getMyInfo({ token: userWithoutFlag })
        channelOfUserWithoutFlag = videoChannels[0].id
      }

      {
        const user = { username: 'user_with_flag', password: 'password' }
        await servers[0].users.create({
          username: user.username,
          adminFlags: UserAdminFlag.BYPASS_VIDEO_AUTO_BLACKLIST,
          password: user.password,
          role: UserRole.USER
        })

        userWithFlag = await servers[0].login.getAccessToken(user)
      }

      await waitJobs(servers)
    })

    it('Should auto blacklist a public video on upload', async function () {
      const video = await servers[0].videos.quickUpload({ token: userWithoutFlag, name: 'blacklisted 1' })

      const body = await command.list({ sort: '-createdAt', type: VideoBlacklistType.AUTO_BY_INSTANCE_POLICY })
      expect(body.total).to.equal(1)
      expect(body.data[0].video.name).to.equal('blacklisted 1')

      await checkBlacklist(video.uuid)
    })

    it('Should auto blacklist an unlisted video on upload', async function () {
      const video = await servers[0].videos.quickUpload({ token: userWithoutFlag, name: 'blacklisted 2', privacy: VideoPrivacy.UNLISTED })

      const body = await command.list({ sort: '-createdAt', type: VideoBlacklistType.AUTO_BY_INSTANCE_POLICY })
      expect(body.total).to.equal(2)
      expect(body.data[0].video.name).to.equal('blacklisted 2')

      await checkBlacklist(video.uuid)
    })

    it('Should auto blacklist a password protected video on upload', async function () {
      const video = await servers[0].videos.upload({
        token: userWithoutFlag,
        attributes: {
          name: 'blacklisted 3',
          privacy: VideoPrivacy.PASSWORD_PROTECTED,
          videoPasswords: [ 'toto' ]
        }
      })

      const body = await command.list({ sort: '-createdAt', type: VideoBlacklistType.AUTO_BY_INSTANCE_POLICY })
      expect(body.total).to.equal(3)
      expect(body.data[0].video.name).to.equal('blacklisted 3')

      await checkBlacklist(video.uuid, 'toto')
    })

    it('Should auto blacklist a video on URL import', async function () {
      const attributes = {
        targetUrl: FIXTURE_URLS.goodVideo,
        name: 'URL import',
        channelId: channelOfUserWithoutFlag
      }
      const { video } = await servers[0].videoImports.importVideo({ token: userWithoutFlag, attributes })

      const body = await command.list({ sort: '-createdAt', type: VideoBlacklistType.AUTO_BY_INSTANCE_POLICY })
      expect(body.total).to.equal(4)
      expect(body.data[0].video.name).to.equal('URL import')

      await checkBlacklist(video.uuid)
    })

    it('Should auto blacklist a video on torrent import', async function () {
      const attributes = {
        magnetUri: FIXTURE_URLS.magnet,
        name: 'Torrent import',
        channelId: channelOfUserWithoutFlag
      }
      const { video } = await servers[0].videoImports.importVideo({ token: userWithoutFlag, attributes })

      const body = await command.list({ sort: '-createdAt', type: VideoBlacklistType.AUTO_BY_INSTANCE_POLICY })
      expect(body.total).to.equal(5)
      expect(body.data[0].video.name).to.equal('Torrent import')

      await checkBlacklist(video.uuid)
    })

    it('Should not auto blacklist a video on upload if the user has the bypass blacklist flag', async function () {
      await servers[0].videos.upload({ token: userWithFlag, attributes: { name: 'not blacklisted' } })

      const body = await command.list({ type: VideoBlacklistType.AUTO_BY_INSTANCE_POLICY })
      expect(body.total).to.equal(5)
    })

    describe('When changing the ownership of an auto blacklisted video', function () {
      type NextOwner = { username: string, token: string, channelId: number, channelName: string }

      let trusted: NextOwner
      let untrusted: NextOwner
      let root: NextOwner

      async function giveVideo (videoId: string, fromToken: string, to: NextOwner) {
        await servers[0].changeOwnership.createVideo({ token: fromToken, videoId, username: to.username })

        const { data } = await servers[0].changeOwnership.listVideos({ token: to.token, sort: '-createdAt' })
        await servers[0].changeOwnership.acceptVideo({ token: to.token, ownershipId: data[0].id, channelId: to.channelId })

        await waitJobs(servers)
      }

      // No type: the video is not blocked, so it is federated
      async function checkBlock (videoUUID: string, type?: VideoBlacklistType_Type) {
        const { data } = await command.list({ sort: '-createdAt', count: 100 })
        expect(data.find(b => b.video.uuid === videoUUID)?.type).to.equal(type)

        const { data: remoteVideos } = await servers[1].videos.list({ count: 100 })
        expect(remoteVideos.some(v => v.uuid === videoUUID)).to.equal(!type)
      }

      async function hasNotification (token: string, videoUUID: string, type: UserNotificationType_Type) {
        const { data } = await servers[0].notifications.list({ token, count: 100, typeOneOf: [ type ] })

        return data.some(n => n.video?.uuid === videoUUID)
      }

      async function checkReleaseSideEffects (options: {
        videoUUID: string
        owner: NextOwner
        subscriberToken: string
        released: boolean
      }) {
        const { videoUUID, owner, subscriberToken, released } = options

        const auditLogQuery = { entityType: AuditLogEntityType.VIDEO_BLOCK, action: 'delete' as const, search: videoUUID }

        if (released) {
          const [ auditLog ] = await servers[0].logs.waitAuditLogs({ ...auditLogQuery, total: 1 })
          expect(auditLog.user.username).to.equal(owner.username)
          expect(auditLog.entity.video.uuid).to.equal(videoUUID)
        } else {
          const { total } = await servers[0].logs.listAuditLogs(auditLogQuery)
          expect(total).to.equal(0)
        }

        expect(await hasNotification(owner.token, videoUUID, UserNotificationType.MY_VIDEO_PUBLISHED)).to.equal(released)
        expect(await hasNotification(subscriberToken, videoUUID, UserNotificationType.NEW_VIDEO_FROM_SUBSCRIPTION)).to.equal(released)
      }

      before(async function () {
        const getChannel = async (token: string) => {
          const { id, name } = (await servers[0].users.getMyInfo({ token })).videoChannels[0]

          return { channelId: id, channelName: name }
        }

        trusted = { username: 'user_with_flag', token: userWithFlag, ...await getChannel(userWithFlag) }
        root = { username: 'root', token: servers[0].accessToken, ...await getChannel(servers[0].accessToken) }

        const { token } = await servers[0].users.generate('other_user_without_flag')
        untrusted = { username: 'other_user_without_flag', token, ...await getChannel(token) }

        // Subscribe to the channels receiving the videos, to check new video notifications
        for (const owner of [ trusted, untrusted ]) {
          await servers[0].subscriptions.add({ targetUri: owner.channelName + '@' + servers[0].host })
        }
      })

      it('Should keep the auto block if the next owner does not bypass auto blacklist', async function () {
        const { uuid } = await servers[0].videos.quickUpload({ token: userWithoutFlag, name: 'transfer to untrusted' })
        await giveVideo(uuid, userWithoutFlag, untrusted)

        await checkBlock(uuid, VideoBlacklistType.AUTO_BY_INSTANCE_POLICY)
        await checkReleaseSideEffects({ videoUUID: uuid, owner: untrusted, subscriberToken: servers[0].accessToken, released: false })
      })

      it('Should release the auto block if the next owner bypasses auto blacklist', async function () {
        const { uuid } = await servers[0].videos.quickUpload({ token: userWithoutFlag, name: 'transfer to trusted' })
        await giveVideo(uuid, userWithoutFlag, trusted)

        await checkBlock(uuid)

        const remoteVideo = await servers[1].videos.get({ id: uuid })
        expect(remoteVideo.account.name).to.equal('user_with_flag')

        await checkReleaseSideEffects({ videoUUID: uuid, owner: trusted, subscriberToken: servers[0].accessToken, released: true })
      })

      it('Should keep a manual block', async function () {
        const { uuid } = await servers[0].videos.quickUpload({ token: userWithFlag, name: 'transfer manually blocked' })
        await command.add({ videoId: uuid, reason: 'manual', unfederate: true })
        await giveVideo(uuid, userWithFlag, root)

        await checkBlock(uuid, VideoBlacklistType.MANUAL)
      })

      it('Should keep an auto tag policy block', async function () {
        await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [ 'external-link' ] })

        try {
          const { uuid } = await servers[0].videos.upload({
            token: userWithFlag,
            attributes: { name: 'transfer auto tag blocked', description: 'Check example.com' }
          })
          await waitJobs(servers)

          await giveVideo(uuid, userWithFlag, root)

          await checkBlock(uuid, VideoBlacklistType.AUTO_BY_AUTO_TAG_POLICY)
        } finally {
          await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [] })
        }
      })

      it('Should release the auto blocked videos of a channel if the next owner bypasses auto blacklist', async function () {
        const channelName = 'channel_to_transfer'
        const { id: channelId } = await servers[0].channels.create({ token: userWithoutFlag, attributes: { name: channelName } })
        const { uuid } = await servers[0].videos.quickUpload({ token: userWithoutFlag, name: 'channel transfer', channelId })

        await servers[0].subscriptions.add({ token: untrusted.token, targetUri: channelName + '@' + servers[0].host })

        await servers[0].changeOwnership.createChannel({ token: userWithoutFlag, channelName, username: trusted.username })

        const { data } = await servers[0].changeOwnership.listChannels({ token: trusted.token, sort: '-createdAt' })
        await servers[0].changeOwnership.acceptChannel({ token: trusted.token, ownershipId: data[0].id })
        await waitJobs(servers)

        await checkBlock(uuid)
        await checkReleaseSideEffects({ videoUUID: uuid, owner: trusted, subscriberToken: untrusted.token, released: true })
      })
    })
  })

  describe('When auto blacklist videos using automatic tags policies', function () {
    let userToken: string
    let userChannelId: number

    async function listAutoBlacklistedVideos () {
      const { data } = await command.list({ sort: '-createdAt' })

      return data.filter(b => b.type === VideoBlacklistType.AUTO_BY_AUTO_TAG_POLICY)
    }

    async function expectVideoAutoBlacklisted (name: string) {
      const data = await listAutoBlacklistedVideos()
      const entry = data.find(b => b.video.name === name)

      expect(entry, `Cannot find auto blacklisted video ${name}`).to.not.be.undefined

      return entry
    }

    before(async function () {
      await servers[0].config.disableAutoBlacklist()
    })

    describe('With built-in external link auto tag', function () {
      before(async function () {
        userToken = await servers[0].users.generateUserAndToken('auto_tag_policy_user')

        const { videoChannels } = await servers[0].users.getMyInfo({ token: userToken })
        userChannelId = videoChannels[0].id
      })

      it('Should setup server video auto-block policy for external-link tag', async function () {
        await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [ 'external-link' ] })

        const policies = await servers[0].autoTags.getServerVideoPolicies()
        expect(policies.autoBlock).to.have.members([ 'external-link' ])
      })

      it('Should auto-blacklist video with external link when policy is set', async function () {
        const beforeCount = (await listAutoBlacklistedVideos()).length

        await servers[0].videos.upload({
          token: userToken,
          attributes: { name: 'video with link', description: 'Check example.com' }
        })
        await waitJobs(servers)

        const data = await listAutoBlacklistedVideos()
        expect(data).to.have.lengthOf(beforeCount + 1)
        expect(data[0].video.name).to.equal('video with link')
      })

      it('Should not auto-blacklist video without matching tags', async function () {
        const beforeCount = (await listAutoBlacklistedVideos()).length

        await servers[0].videos.upload({
          token: userToken,
          attributes: { name: 'video without link', description: 'No external URL' }
        })
        await waitJobs(servers)

        const data = await listAutoBlacklistedVideos()
        expect(data).to.have.lengthOf(beforeCount)
      })

      it('Should clear policy and not auto-blacklist matching videos', async function () {
        await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [] })

        const policies = await servers[0].autoTags.getServerVideoPolicies()
        expect(policies.autoBlock).to.have.lengthOf(0)

        const beforeCount = (await listAutoBlacklistedVideos()).length

        await servers[0].videos.upload({
          token: userToken,
          attributes: { name: 'video with link 2', description: 'Another example.com' }
        })
        await waitJobs(servers)

        const data = await listAutoBlacklistedVideos()
        expect(data).to.have.lengthOf(beforeCount)
      })
    })

    describe('With watched words auto tags', function () {
      before(async function () {
        await servers[0].watchedWordsLists.createList({
          listName: 'forbidden words',
          words: [ 'badword' ]
        })

        await servers[0].autoTags.updateServerVideoPolicies({
          autoBlock: [ 'forbidden words' ]
        })
      })

      it('Should auto-blacklist video with watched words on upload', async function () {
        const beforeCount = (await listAutoBlacklistedVideos()).length

        await servers[0].videos.upload({
          token: userToken,
          attributes: { name: 'watched word upload', description: 'Contains badword' }
        })
        await waitJobs(servers)

        const data = await listAutoBlacklistedVideos()
        expect(data).to.have.lengthOf(beforeCount + 1)
        await expectVideoAutoBlacklisted('watched word upload')
      })

      it('Should auto-blacklist video with watched words on update', async function () {
        const beforeCount = (await listAutoBlacklistedVideos()).length
        const { uuid } = await servers[0].videos.quickUpload({ token: userToken, name: 'watched word update' })

        await waitJobs(servers)

        await servers[0].videos.update({
          token: userToken,
          id: uuid,
          attributes: { description: 'Contains badword after update' }
        })
        await waitJobs(servers)

        const data = await listAutoBlacklistedVideos()
        expect(data).to.have.lengthOf(beforeCount + 1)
        await expectVideoAutoBlacklisted('watched word update')
      })

      it('Should auto-blacklist video with watched words on local import', async function () {
        const beforeCount = (await listAutoBlacklistedVideos()).length

        await servers[0].videoImports.importVideo({
          token: userToken,
          attributes: {
            channelId: userChannelId,
            targetUrl: FIXTURE_URLS.goodVideo,
            name: 'watched word local import',
            description: 'Contains badword from local import'
          }
        })
        await waitJobs(servers)

        const data = await listAutoBlacklistedVideos()
        expect(data).to.have.lengthOf(beforeCount + 1)
        await expectVideoAutoBlacklisted('watched word local import')
      })

      it('Should auto-blacklist video with watched words from federation', async function () {
        const beforeCount = (await listAutoBlacklistedVideos()).length

        await servers[1].videos.upload({
          attributes: { name: 'watched word federation', description: 'Contains badword from remote server' }
        })
        await waitJobs(servers)

        const data = await listAutoBlacklistedVideos()
        expect(data).to.have.lengthOf(beforeCount + 1)

        const entry = await expectVideoAutoBlacklisted('watched word federation')
        expect(entry.unfederated).to.be.false
      })

      it('Should not federate a remote video released from its auto tag hold', async function () {
        const { uuid } = await servers[1].videos.quickUpload({ name: 'remote video without watched word' })
        await waitJobs(servers)

        const { data } = await command.list({ sort: '-createdAt' })
        expect(data.find(b => b.video.uuid === uuid)).to.not.exist

        await servers[0].videos.getWithToken({ id: uuid })

        const { data: jobs } = await servers[0].jobs.list({ jobType: 'federate-video', sort: '-createdAt', count: 100 })
        expect(jobs.find(j => j.data.videoUUID === uuid)).to.not.exist
      })

      it('Should not auto-blacklist a video if a word is added to the watched words list after the video upload', async function () {
        const beforeCount = (await listAutoBlacklistedVideos()).length

        await servers[0].videos.quickUpload({ token: userToken, name: 'banana' })
        await waitJobs(servers)

        await servers[0].watchedWordsLists.createList({ listName: 'banana forbidden', words: [ 'banana' ] })
        await waitJobs(servers)

        const afterCount = (await listAutoBlacklistedVideos()).length

        expect(afterCount).to.equal(beforeCount)
      })

      describe('When a moderator unblocks an auto blocked video', function () {
        let uuid: string

        async function isAutoBlacklisted () {
          const data = await listAutoBlacklistedVideos()

          return data.some(b => b.video.uuid === uuid)
        }

        async function updateDescription (description: string) {
          await servers[0].videos.update({ token: userToken, id: uuid, attributes: { description } })
          await waitJobs(servers)
        }

        async function unblock () {
          await command.remove({ videoId: uuid })
          await waitJobs(servers)
        }

        before(async function () {
          await servers[0].watchedWordsLists.createList({ listName: 'other forbidden words', words: [ 'nastyword' ] })
          await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [ 'forbidden words', 'other forbidden words' ] })

          const video = await servers[0].videos.upload({
            token: userToken,
            attributes: { name: 'unblocked by a moderator', description: 'Contains badword' }
          })
          uuid = video.uuid

          await waitJobs(servers)
        })

        it('Should not auto block the video again when its owner updates its metadata', async function () {
          expect(await isAutoBlacklisted()).to.be.true

          await unblock()
          await updateDescription('Still contains badword, but reviewed by a moderator')

          expect(await isAutoBlacklisted()).to.be.false

          const video = await servers[1].videos.get({ id: uuid })
          expect(video.description).to.equal('Still contains badword, but reviewed by a moderator')
        })

        it('Should auto block the video again if it gets a new blocked automatic tag', async function () {
          await updateDescription('Contains badword and nastyword')

          expect(await isAutoBlacklisted()).to.be.true
          await servers[1].videos.get({ id: uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
        })

        it('Should auto block the video again if a reviewed automatic tag is removed and then added again', async function () {
          await unblock()

          await updateDescription('Clean description')
          expect(await isAutoBlacklisted()).to.be.false

          await updateDescription('Contains badword again')
          expect(await isAutoBlacklisted()).to.be.true
        })

        after(async function () {
          await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [ 'forbidden words' ] })
        })
      })
    })

    describe('With lives', function () {
      before(async function () {
        await servers[0].config.enableLive({ allowReplay: false, transcoding: false })
      })

      function createLive (name: string) {
        return servers[0].live.create({
          token: userToken,
          fields: { name, channelId: userChannelId, privacy: VideoPrivacy.PUBLIC }
        })
      }

      it('Should not block a new live while its automatic tags are built, so it can stream right away', async function () {
        this.timeout(120000)

        const { uuid } = await createLive('live without forbidden word')

        const data = await command.list({ sort: '-createdAt' })
        expect(data.data.find(b => b.video.uuid === uuid)).to.not.exist

        const ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ token: userToken, videoId: uuid })

        try {
          await waitUntilLivePublishedOnAllServers(servers, uuid)
          await waitJobs(servers)

          const data = await listAutoBlacklistedVideos()
          expect(data.find(b => b.video.uuid === uuid)).to.not.exist
        } finally {
          await stopFfmpeg(ffmpegCommand)
        }
      })

      it('Should announce a new live once its automatic tags are built, before it streams', async function () {
        this.timeout(120000)

        const { uuid } = await createLive('waiting live without forbidden word')
        await waitJobs(servers)

        const data = await listAutoBlacklistedVideos()
        expect(data.find(b => b.video.uuid === uuid)).to.not.exist

        const video = await servers[1].videos.get({ id: uuid })
        expect(video.name).to.equal('waiting live without forbidden word')
        expect(video.isLive).to.be.true
      })

      it('Should block a new live matching an auto block policy before announcing it', async function () {
        this.timeout(120000)

        const { uuid } = await createLive('live with badword')
        await waitJobs(servers)

        await expectVideoAutoBlacklisted('live with badword')
        await servers[1].videos.get({ id: uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })

        // Its stream is refused
        const ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ token: userToken, videoId: uuid })
        await testFfmpegStreamError(ffmpegCommand, true)
      })

      it('Should stop a streaming live blocked by its new automatic tags and remove it from remote instances', async function () {
        this.timeout(120000)

        const { uuid } = await createLive('streaming live')

        const ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ token: userToken, videoId: uuid })
        await waitUntilLivePublishedOnAllServers(servers, uuid)
        await waitJobs(servers)

        await Promise.all([
          testFfmpegStreamError(ffmpegCommand, true),

          servers[0].videos.update({ token: userToken, id: uuid, attributes: { name: 'streaming live with badword' } })
        ])
        await waitJobs(servers)

        await expectVideoAutoBlacklisted('streaming live with badword')
        await servers[1].videos.get({ id: uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })

        const session = await servers[0].live.findLatestSession({ videoId: uuid })
        expect(session.error).to.equal(LiveVideoError.BLACKLISTED)
      })
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
