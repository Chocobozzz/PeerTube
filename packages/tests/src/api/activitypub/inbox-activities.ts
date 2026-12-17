/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { ContextType, HttpStatusCode, VideoPlaylistPrivacy, VideoPrivacy } from '@peertube/peertube-models'
import {
  PeerTubeServer,
  cleanupTests,
  createMultipleServers,
  makeActivityPubGetRequest,
  makeHTMLRequest,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import {
  activityPubContextify,
  buildGlobalHTTPHeaders,
  getAPPublicValue,
  signAndContextify
} from '@peertube/peertube-server/core/helpers/activity-pub-utils.js'
import { buildDigest } from '@peertube/peertube-server/core/helpers/peertube-crypto.js'
import { signJsonLDObject } from '@peertube/peertube-server/core/helpers/peertube-jsonld.js'
import { HTTP_SIGNATURE, REMOTE_ABUSE_DEFAULT_REASON } from '@peertube/peertube-server/core/initializers/constants.js'
import { getPort, randomListen, terminateServer } from '@tests/shared/mock-servers/shared.js'
import { fakeContextFilter, makePOSTAPRequest } from '@tests/shared/requests.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'
import express from 'express'
import { Server } from 'http'

describe('Test the checks on incoming ActivityPub activities', function () {
  let servers: PeerTubeServer[]
  let sqlCommands: SQLCommand[]

  let videoUUID: string
  let videoUrl: string

  async function sendActivity (options: {
    fromServerIndex: number
    actorUrl: string
    activity: any
    contextType: ContextType
    ldSigned?: boolean
    inboxPath?: string
  }) {
    const { fromServerIndex, actorUrl, activity, contextType, ldSigned = false, inboxPath = '/inbox' } = options

    const privateKey = await sqlCommands[fromServerIndex].getActorPrivateKey(actorUrl)

    const body = ldSigned
      ? await signAndContextify({
        byActor: { url: actorUrl, privateKey } as any,
        data: activity,
        contextType,
        contextFilter: fakeContextFilter(),
        signerFunction: (o: Parameters<typeof signJsonLDObject>[0]) => signJsonLDObject({ ...o, disableWorkerThreadAssertion: true })
      })
      : await activityPubContextify(activity, contextType, fakeContextFilter())

    const httpSignature = { keyId: actorUrl, key: privateKey, headers: HTTP_SIGNATURE.HEADERS_TO_SIGN_WITH_PAYLOAD }

    await makePOSTAPRequest(servers[0].url + inboxPath, body, httpSignature, buildGlobalHTTPHeaders(body, buildDigest))
    await waitJobs(servers)
  }

  function buildCacheFileCreate (id: string, actor: string) {
    return {
      type: 'Create',
      id: actor + '/create/' + encodeURIComponent(id),
      actor,
      to: [ getAPPublicValue() ],
      object: {
        type: 'CacheFile',
        id,
        object: videoUrl,
        expires: new Date(new Date().getTime() + 3600000).toISOString(),
        url: { type: 'Link', mediaType: 'application/x-mpegURL', href: servers[2].url + '/redundancy/master.m3u8' }
      }
    }
  }

  function buildCreate (objectUrl: string, actor: string) {
    return {
      type: 'Create',
      id: actor + '/create/' + encodeURIComponent(objectUrl),
      actor,
      to: [ getAPPublicValue() ],
      object: objectUrl
    }
  }

  before(async function () {
    this.timeout(240000)

    servers = await createMultipleServers(3)

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    sqlCommands = servers.map(s => new SQLCommand(s))

    await servers[1].follows.follow({ hosts: [ servers[0].host ] })
    await servers[2].follows.follow({ hosts: [ servers[0].host ] })
    await servers[0].follows.follow({ hosts: [ servers[2].host ] })

    await servers[0].config.enableTranscoding({ hls: true, webVideo: false })

    const { uuid } = await servers[0].videos.quickUpload({ name: 'video' })
    videoUUID = uuid
    videoUrl = servers[0].url + '/videos/watch/' + uuid

    await waitJobs(servers)
  })

  describe('Rates', function () {
    let victimRateUrl: string
    let victimAccountId: number

    function buildLike (id: string, actor: string) {
      return { type: 'Like', id, actor, object: videoUrl, to: [ getAPPublicValue() ] }
    }

    async function expectVictimRateUntouched () {
      const rates = await sqlCommands[0].listVideoRates()

      expect(rates).to.have.lengthOf(1)
      expect(rates[0].url).to.equal(victimRateUrl)
      expect(rates[0].accountId).to.equal(victimAccountId)

      const video = await servers[0].videos.get({ id: videoUUID })
      expect(video.likes).to.equal(1)
    }

    before(async function () {
      this.timeout(60000)

      await servers[1].videos.rate({ id: videoUUID, rating: 'like' })
      await waitJobs(servers)

      const rates = await sqlCommands[0].listVideoRates()
      expect(rates).to.have.lengthOf(1)

      victimRateUrl = rates[0].url
      victimAccountId = rates[0].accountId
    })

    it('Should not undo the like of another account from another host', async function () {
      this.timeout(30000)

      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({
        fromServerIndex: 2,
        actorUrl: actor,
        contextType: 'Rate',
        activity: { type: 'Undo', id: actor + '/undo/1', actor, to: [ getAPPublicValue() ], object: buildLike(victimRateUrl, actor) }
      })

      await expectVictimRateUntouched()
    })

    it('Should not take over the like of another account from another host', async function () {
      this.timeout(30000)

      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({ fromServerIndex: 2, actorUrl: actor, contextType: 'Rate', activity: buildLike(victimRateUrl, actor) })

      await expectVictimRateUntouched()
    })

    it('Should not undo the like of another account of the same host', async function () {
      this.timeout(30000)

      await servers[1].users.generate('attacker')
      const actor = servers[1].url + '/accounts/attacker'

      await sendActivity({
        fromServerIndex: 1,
        actorUrl: actor,
        contextType: 'Rate',
        activity: { type: 'Undo', id: actor + '/undo/1', actor, to: [ getAPPublicValue() ], object: buildLike(victimRateUrl, actor) }
      })

      await expectVictimRateUntouched()
    })

    it('Should undo its own like', async function () {
      this.timeout(30000)

      await servers[1].videos.rate({ id: videoUUID, rating: 'none' })
      await waitJobs(servers)

      expect(await sqlCommands[0].listVideoRates()).to.have.lengthOf(0)
    })
  })

  describe('Follows of a channel whose owner muted the follower', function () {
    const channelName = 'owner_channel'
    let ownerToken: string

    before(async function () {
      this.timeout(30000)

      // Also creates the default channel of the user
      ownerToken = await servers[0].users.generateUserAndToken('owner')

      await servers[0].blocklist.addToMyBlocklist({ token: ownerToken, account: 'root@' + servers[1].host })
    })

    it('Should reject the follow of a muted account and accept the others', async function () {
      this.timeout(30000)

      await servers[1].subscriptions.add({ targetUri: channelName + '@' + servers[0].host })
      await servers[2].subscriptions.add({ targetUri: channelName + '@' + servers[0].host })
      await waitJobs(servers)

      const { data } = await servers[0].channels.listFollowers({ token: ownerToken, channelName })

      expect(data).to.have.lengthOf(1)
      expect(data[0].follower.host).to.equal(servers[2].host)
    })
  })

  describe('Cache files', function () {
    it('Should not create a cache file whose id is on another host than the actor', async function () {
      this.timeout(30000)

      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({
        fromServerIndex: 2,
        actorUrl: actor,
        contextType: 'CacheFile',
        activity: buildCacheFileCreate(servers[1].url + '/redundancy/spoofed', actor)
      })

      expect(await sqlCommands[0].listVideoRedundancyUrls()).to.have.lengthOf(0)
    })

    it('Should create a cache file whose id is on the host of the actor', async function () {
      this.timeout(30000)

      const actor = servers[2].url + '/accounts/peertube'
      const id = servers[2].url + '/redundancy/legit'

      await sendActivity({ fromServerIndex: 2, actorUrl: actor, contextType: 'CacheFile', activity: buildCacheFileCreate(id, actor) })

      expect(await sqlCommands[0].listVideoRedundancyUrls()).to.deep.equal([ id ])
    })

    it('Should replace the previous cache file of the same host', async function () {
      this.timeout(30000)

      const actor = servers[2].url + '/accounts/peertube'
      const id = servers[2].url + '/redundancy/legit-2'

      await sendActivity({ fromServerIndex: 2, actorUrl: actor, contextType: 'CacheFile', activity: buildCacheFileCreate(id, actor) })

      expect(await sqlCommands[0].listVideoRedundancyUrls()).to.deep.equal([ id ])
    })

    it('Should not exceed the max number of remote cache files of a video', async function () {
      this.timeout(30000)

      // Max remote redundancies is 1 in test mode
      const actor = servers[1].url + '/accounts/peertube'
      const id = servers[1].url + '/redundancy/other-instance'

      await sendActivity({ fromServerIndex: 1, actorUrl: actor, contextType: 'CacheFile', activity: buildCacheFileCreate(id, actor) })

      expect(await sqlCommands[0].listVideoRedundancyUrls()).to.deep.equal([ servers[2].url + '/redundancy/legit-2' ])

      const video = await servers[0].videos.get({ id: videoUUID })
      expect(video.streamingPlaylists[0].redundancies).to.have.lengthOf(1)
    })
  })

  describe('Undo announce', function () {
    it('Should forward the undo to the followers of the video', async function () {
      this.timeout(60000)

      const actor = servers[1].url + '/accounts/peertube'
      const announce = { type: 'Announce', id: actor + '/announces/1', actor, object: videoUrl, to: [ getAPPublicValue() ] }

      // Otherwise server 3 may refresh the video and its shares, removing this share that cannot be fetched
      await sqlCommands[2].setVideoField(videoUUID, 'updatedAt', new Date().toISOString())

      const sharesBefore = await sqlCommands[2].getVideoShareCount()

      await sendActivity({ fromServerIndex: 1, actorUrl: actor, contextType: 'Announce', activity: announce, ldSigned: true })
      expect(await sqlCommands[2].getVideoShareCount()).to.equal(sharesBefore + 1)

      await sendActivity({
        fromServerIndex: 1,
        actorUrl: actor,
        contextType: 'Announce',
        ldSigned: true,
        activity: { type: 'Undo', id: actor + '/undo/announces/1', actor, to: [ getAPPublicValue() ], object: announce }
      })

      expect(await sqlCommands[2].getVideoShareCount()).to.equal(sharesBefore)
    })

    it('Should create only one share per actor and video', async function () {
      this.timeout(60000)

      const actor = servers[1].url + '/accounts/peertube'
      const sharesBefore = await sqlCommands[0].getVideoShareCount()

      for (const id of [ 'first', 'second', 'third' ]) {
        const announce = { type: 'Announce', id: actor + '/announces/' + id, actor, object: videoUrl, to: [ getAPPublicValue() ] }

        await sendActivity({ fromServerIndex: 1, actorUrl: actor, contextType: 'Announce', activity: announce, ldSigned: true })
      }

      expect(await sqlCommands[0].getVideoShareCount()).to.equal(sharesBefore + 1)

      // The first announce is the share
      await sendActivity({
        fromServerIndex: 1,
        actorUrl: actor,
        contextType: 'Announce',
        ldSigned: true,
        activity: {
          type: 'Undo',
          id: actor + '/undo/announces/first',
          actor,
          to: [ getAPPublicValue() ],
          object: actor + '/announces/first'
        }
      })

      expect(await sqlCommands[0].getVideoShareCount()).to.equal(sharesBefore)
    })
  })

  describe('Create with an object URL', function () {
    let playlistUUID: string
    let playlistUrl: string

    before(async function () {
      this.timeout(60000)

      const playlist = await servers[1].playlists.create({
        attributes: {
          displayName: 'playlist by URL',
          privacy: VideoPlaylistPrivacy.PUBLIC,
          videoChannelId: servers[1].store.channel.id
        }
      })
      playlistUUID = playlist.uuid
      playlistUrl = servers[1].url + '/video-playlists/' + playlistUUID

      await waitJobs(servers)

      // Server 1 does not follow server 2
      await servers[0].playlists.get({ playlistId: playlistUUID, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should not create a fetched playlist that is not on the host of the actor', async function () {
      this.timeout(30000)

      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({ fromServerIndex: 2, actorUrl: actor, contextType: 'Playlist', activity: buildCreate(playlistUrl, actor) })

      await servers[0].playlists.get({ playlistId: playlistUUID, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should fetch and create the playlist', async function () {
      this.timeout(30000)

      const actor = servers[1].url + '/accounts/peertube'

      await sendActivity({ fromServerIndex: 1, actorUrl: actor, contextType: 'Playlist', activity: buildCreate(playlistUrl, actor) })

      const playlist = await servers[0].playlists.get({ playlistId: playlistUUID })
      expect(playlist.displayName).to.equal('playlist by URL')
    })

    it('Should fetch and create the video', async function () {
      this.timeout(60000)

      const { uuid } = await servers[1].videos.quickUpload({ name: 'video by URL' })
      await waitJobs(servers)

      await servers[0].videos.getWithToken({ id: uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })

      const actor = servers[1].url + '/accounts/peertube'

      await sendActivity({
        fromServerIndex: 1,
        actorUrl: actor,
        contextType: 'Video',
        activity: buildCreate(servers[1].url + '/videos/watch/' + uuid, actor)
      })

      const video = await servers[0].videos.getWithToken({ id: uuid })
      expect(video.name).to.equal('video by URL')
    })
  })

  describe('Remote objects with a UUID that is not a v4', function () {
    // Server 1 does not follow server 2: objects of server 2 are created by URL
    const videoUUIDv7 = '019b2c1e-8f3a-7c4d-9e5f-0a1b2c3d4e5f'
    const playlistUUIDv7 = '019b2c1e-8f3a-7c4d-9e5f-0a1b2c3d4e60'

    it('Should fetch and create a video with a v7 UUID', async function () {
      this.timeout(60000)

      const { uuid } = await servers[1].videos.quickUpload({ name: 'video with a v7 UUID' })
      await waitJobs(servers)

      const videoUrl = servers[1].url + '/videos/watch/' + videoUUIDv7
      await sqlCommands[1].setVideoField(uuid, 'url', videoUrl)
      await sqlCommands[1].setVideoField(uuid, 'uuid', videoUUIDv7)

      const actor = servers[1].url + '/accounts/peertube'
      await sendActivity({ fromServerIndex: 1, actorUrl: actor, contextType: 'Video', activity: buildCreate(videoUrl, actor) })

      const video = await servers[0].videos.getWithToken({ id: videoUUIDv7 })
      expect(video.uuid).to.equal(videoUUIDv7)
      expect(video.name).to.equal('video with a v7 UUID')
      expect(video.isLocal).to.be.false

      expect((await servers[0].videos.getWithToken({ id: video.shortUUID })).uuid).to.equal(videoUUIDv7)

      for (const id of [ videoUUIDv7, video.shortUUID ]) {
        const { text } = await makeHTMLRequest(servers[0].url, '/w/' + id)
        expect(text).to.contain(`<meta property="og:title" content="video with a v7 UUID" />`)

        const embed = await makeHTMLRequest(servers[0].url, '/videos/embed/' + id)
        expect(embed.text).to.contain(`"name":"video with a v7 UUID",`)
      }
    })

    it('Should fetch and create a playlist with a v7 UUID', async function () {
      this.timeout(60000)

      const { uuid } = await servers[1].playlists.create({
        attributes: {
          displayName: 'playlist with a v7 UUID',
          privacy: VideoPlaylistPrivacy.PUBLIC,
          videoChannelId: servers[1].store.channel.id
        }
      })
      await waitJobs(servers)

      const playlistUrl = servers[1].url + '/video-playlists/' + playlistUUIDv7
      await sqlCommands[1].setPlaylistField(uuid, 'url', playlistUrl)
      await sqlCommands[1].setPlaylistField(uuid, 'uuid', playlistUUIDv7)

      const actor = servers[1].url + '/accounts/peertube'
      await sendActivity({ fromServerIndex: 1, actorUrl: actor, contextType: 'Playlist', activity: buildCreate(playlistUrl, actor) })

      const playlist = await servers[0].playlists.get({ playlistId: playlistUUIDv7 })
      expect(playlist.uuid).to.equal(playlistUUIDv7)
      expect(playlist.displayName).to.equal('playlist with a v7 UUID')
      expect(playlist.isLocal).to.be.false

      const { text } = await makeHTMLRequest(servers[0].url, '/w/p/' + playlistUUIDv7)
      expect(text).to.contain(`<meta property="og:title" content="playlist with a v7 UUID" />`)
    })
  })

  describe('Remote video icons', function () {
    it('Should truncate the icons of a remote video', async function () {
      this.timeout(60000)

      // Server 1 follows server 3
      const { uuid } = await servers[2].videos.quickUpload({ name: 'video with many icons' })
      await waitJobs(servers)

      const { body } = await makeActivityPubGetRequest(servers[2].url, '/videos/watch/' + uuid)
      const videoObject = { ...body }
      delete videoObject['@context']

      const icon = Array.from({ length: 50 }, (_, i) => ({
        type: 'Image',
        url: `${servers[2].url}/lazy-static/thumbnails/fake-${i}.jpg`,
        mediaType: 'image/jpeg',
        width: 100 + i,
        height: 100 + i
      }))

      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({
        fromServerIndex: 2,
        actorUrl: actor,
        contextType: 'Video',
        activity: { type: 'Update', id: actor + '/updates/icons', actor, to: [ getAPPublicValue() ], object: { ...videoObject, icon } }
      })

      const video = await servers[0].videos.get({ id: uuid })
      expect(video.thumbnails).to.have.lengthOf(20)
      expect(video.thumbnails.map(t => t.width)).to.include.members([ 100, 119 ])
    })
  })

  describe('Remote live schedules', function () {
    it('Should truncate and sanitize the schedules of a remote live', async function () {
      this.timeout(60000)

      await servers[2].config.enableLive()

      const { uuid } = await servers[2].live.create({
        fields: { name: 'live with many schedules', channelId: servers[2].store.channel.id, privacy: VideoPrivacy.PUBLIC }
      })
      await waitJobs(servers)

      const { body } = await makeActivityPubGetRequest(servers[2].url, '/videos/watch/' + uuid)
      const videoObject = { ...body }
      delete videoObject['@context']

      const validSchedules = Array.from({ length: 50 }, (_, i) => {
        return { startDate: new Date(Date.now() + (i + 1) * 3600 * 1000).toISOString() }
      })
      const schedules = [ { startDate: 'invalid' }, { startDate: 123 }, null, ...validSchedules ]

      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({
        fromServerIndex: 2,
        actorUrl: actor,
        contextType: 'Video',
        activity: {
          type: 'Update',
          id: actor + '/updates/schedules',
          actor,
          to: [ getAPPublicValue() ],
          object: { ...videoObject, schedules }
        }
      })

      // Truncated to 10 entries, then invalid entries are removed
      const video = await servers[0].videos.get({ id: uuid })
      expect(video.name).to.equal('live with many schedules')
      const startDates = video.liveSchedules.map(s => new Date(s.startAt).toISOString())
      expect(startDates).to.deep.equal(validSchedules.slice(0, 7).map(s => s.startDate))
    })
  })

  describe('Remote object owners', function () {
    let mockServer: Server
    let mockRequests = 0

    before(async function () {
      const app = express()
      app.use((_req, res) => {
        mockRequests++
        res.sendStatus(404)
      })

      mockServer = await randomListen(app)
    })

    it('Should not fetch attributed to actors on another host', async function () {
      this.timeout(60000)

      // Server 1 follows server 3
      const { uuid } = await servers[2].videos.quickUpload({ name: 'video with many owners' })
      await waitJobs(servers)

      const { body } = await makeActivityPubGetRequest(servers[2].url, '/videos/watch/' + uuid)
      const videoObject = { ...body, name: 'video with many owners updated' }
      delete videoObject['@context']

      const mockUrl = 'http://127.0.0.1:' + getPort(mockServer)
      const otherHostActors = Array.from({ length: 20 }, (_, i) => mockUrl + '/actors/' + i)
      videoObject.attributedTo = [ ...otherHostActors, ...videoObject.attributedTo ]
      videoObject.audience = mockUrl + '/actors/audience'

      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({
        fromServerIndex: 2,
        actorUrl: actor,
        contextType: 'Video',
        activity: { type: 'Update', id: actor + '/updates/owners', actor, to: [ getAPPublicValue() ], object: videoObject }
      })

      const video = await servers[0].videos.get({ id: uuid })
      expect(video.name).to.equal('video with many owners updated')
      expect(mockRequests).to.equal(0)
    })

    after(async function () {
      await terminateServer(mockServer)
    })
  })

  describe('Remote actor images', function () {
    const accountName = 'peertube'

    async function sendAccountUpdate (icon: any[], suffix: string) {
      const actor = servers[2].url + '/accounts/' + accountName

      const { body } = await makeActivityPubGetRequest(servers[2].url, '/accounts/' + accountName)
      const actorObject = { ...body, icon }
      delete actorObject['@context']

      await sendActivity({
        fromServerIndex: 2,
        actorUrl: actor,
        contextType: 'Actor',
        activity: { type: 'Update', id: actor + '/updates/' + suffix, actor, to: [ getAPPublicValue() ], object: actorObject }
      })
    }

    function buildIcons (widths: number[], suffix: string) {
      return widths.map(width => ({
        type: 'Image',
        url: `${servers[2].url}/lazy-static/avatars/fake-${suffix}-${width}.png`,
        mediaType: 'image/png',
        width,
        height: width
      }))
    }

    async function getAvatarWidths () {
      const account = await servers[0].accounts.get({ accountName: accountName + '@' + servers[2].host })

      return account.avatars.map(a => a.width).sort((a, b) => a - b)
    }

    it('Should truncate the avatars of a remote actor', async function () {
      this.timeout(60000)

      const widths = Array.from({ length: 50 }, (_, i) => 100 + i)
      await sendAccountUpdate(buildIcons(widths, '1'), '1')

      expect(await getAvatarWidths()).to.deep.equal(widths.slice(0, 10))
    })

    it('Should remove avatars that are not sent anymore', async function () {
      this.timeout(60000)

      await sendAccountUpdate(buildIcons([ 100, 500 ], '2'), '2')

      expect(await getAvatarWidths()).to.deep.equal([ 100, 500 ])
    })
  })

  describe('Remote flags', function () {
    it('Should dedupe and truncate the objects of a flag', async function () {
      this.timeout(120000)

      const commentUrls: string[] = []
      for (let i = 0; i < 25; i++) {
        const comment = await servers[0].comments.createThread({ videoId: videoUUID, text: 'comment ' + i })
        commentUrls.push(comment.url)
      }

      const { total: totalBefore } = await servers[0].abuses.getAdminList()

      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({
        fromServerIndex: 2,
        actorUrl: actor,
        contextType: 'Flag',
        activity: {
          type: 'Flag',
          id: actor + '/flags/many-objects',
          actor,
          to: [ servers[0].url + '/accounts/peertube' ],
          content: 'many objects',
          // Duplicates are processed once
          object: [ commentUrls[0], commentUrls[0], ...commentUrls ]
        }
      })

      const { total } = await servers[0].abuses.getAdminList()
      expect(total - totalBefore).to.equal(20)
    })

    async function sendFlag (id: string, attributes: { content?: string, summary?: string, object: string, tag?: any[] }) {
      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({
        fromServerIndex: 2,
        actorUrl: actor,
        contextType: 'Flag',
        activity: { type: 'Flag', id: actor + '/flags/' + id, actor, to: [ servers[0].url + '/accounts/peertube' ], ...attributes }
      })
    }

    async function getLastAbuse () {
      const { data } = await servers[0].abuses.getAdminList({ sort: '-createdAt', count: 1 })

      return data[0]
    }

    it('Should use the summary of a flag without content', async function () {
      this.timeout(30000)

      await sendFlag('summary', { summary: 'reason in summary', object: videoUrl })

      const abuse = await getLastAbuse()
      expect(abuse.reason).to.equal('reason in summary')
      expect(abuse.video.uuid).to.equal(videoUUID)
    })

    it('Should use a default reason for a flag without a valid reason', async function () {
      this.timeout(30000)

      await sendFlag('no-reason', { content: 'a', object: videoUrl })

      const abuse = await getLastAbuse()
      expect(abuse.reason).to.equal(REMOTE_ABUSE_DEFAULT_REASON)
      expect(abuse.video.uuid).to.equal(videoUUID)
    })

    it('Should dedupe the predefined reasons of a flag', async function () {
      this.timeout(30000)

      const tag = [
        ...Array.from({ length: 1000 }, () => ({ type: 'Hashtag', name: 'spamOrMisleading' })),
        { type: 'Hashtag', name: 'serverRules' },
        { type: 'Hashtag', name: 'constructor' },
        { type: 'Hashtag', name: '__proto__' },
        { type: 'Hashtag' },
        null
      ]

      await sendFlag('predefined-reasons', { content: 'many reasons', object: videoUrl, tag })

      const abuse = await getLastAbuse()
      expect(abuse.reason).to.equal('many reasons')
      expect(abuse.predefinedReasons).to.deep.equal([ 'spamOrMisleading', 'serverRules' ])
    })

    it('Should report the owner account of a flagged channel', async function () {
      this.timeout(30000)

      await sendFlag('channel', { content: 'bad channel', object: servers[0].url + '/video-channels/root_channel' })

      const abuse = await getLastAbuse()
      expect(abuse.reason).to.equal('bad channel')
      expect(abuse.video).to.not.exist
      expect(abuse.flaggedAccount.name).to.equal('root')
    })

    it('Should limit the number of abuses an instance can send', async function () {
      this.timeout(120000)

      // Max 50 abuses per host and per hour
      const { data } = await servers[0].comments.listThreads({ videoId: videoUUID, count: 20 })
      const commentUrls = data.map(c => c.url)
      expect(commentUrls).to.have.lengthOf(20)

      const { total: totalBefore } = await servers[0].abuses.getAdminList()

      // Server 3 sent the previous flags: server 2 has its own limit
      const actor = servers[1].url + '/accounts/peertube'

      for (let i = 0; i < 3; i++) {
        await sendActivity({
          fromServerIndex: 1,
          actorUrl: actor,
          contextType: 'Flag',
          activity: {
            type: 'Flag',
            id: actor + '/flags/limit-' + i,
            actor,
            to: [ servers[0].url + '/accounts/peertube' ],
            content: 'limit ' + i,
            object: commentUrls
          }
        })
      }

      const { total } = await servers[0].abuses.getAdminList()
      expect(total - totalBefore).to.equal(50)
    })
  })

  describe('Undo by activity URL', function () {
    let rateUrl: string

    before(async function () {
      this.timeout(60000)

      await servers[1].videos.rate({ id: videoUUID, rating: 'like' })
      await waitJobs(servers)

      const rates = await sqlCommands[0].listVideoRates()
      expect(rates).to.have.lengthOf(1)

      rateUrl = rates[0].url
    })

    function buildUndo (actor: string, object: string) {
      return { type: 'Undo', id: actor + '/undo/' + encodeURIComponent(object), actor, to: [ getAPPublicValue() ], object }
    }

    it('Should not undo an activity of another host', async function () {
      this.timeout(30000)

      const actor = servers[2].url + '/accounts/peertube'

      await sendActivity({ fromServerIndex: 2, actorUrl: actor, contextType: 'Rate', activity: buildUndo(actor, rateUrl) })

      expect(await sqlCommands[0].listVideoRates()).to.have.lengthOf(1)

      const video = await servers[0].videos.get({ id: videoUUID })
      expect(video.likes).to.equal(1)
    })

    it('Should undo a like referenced by its URL', async function () {
      this.timeout(30000)

      const actor = servers[1].url + '/accounts/root'

      await sendActivity({ fromServerIndex: 1, actorUrl: actor, contextType: 'Rate', activity: buildUndo(actor, rateUrl) })

      expect(await sqlCommands[0].listVideoRates()).to.have.lengthOf(0)

      const video = await servers[0].videos.get({ id: videoUUID })
      expect(video.likes).to.equal(0)
    })

    it('Should undo an announce referenced by its URL', async function () {
      this.timeout(30000)

      const actor = servers[1].url + '/accounts/peertube'
      const announce = { type: 'Announce', id: actor + '/announces/by-url', actor, object: videoUrl, to: [ getAPPublicValue() ] }

      const sharesBefore = await sqlCommands[0].getVideoShareCount()

      await sendActivity({ fromServerIndex: 1, actorUrl: actor, contextType: 'Announce', activity: announce, ldSigned: true })
      expect(await sqlCommands[0].getVideoShareCount()).to.equal(sharesBefore + 1)

      await sendActivity({
        fromServerIndex: 1,
        actorUrl: actor,
        contextType: 'Announce',
        activity: buildUndo(actor, announce.id),
        ldSigned: true
      })
      expect(await sqlCommands[0].getVideoShareCount()).to.equal(sharesBefore)
    })
  })

  describe('Accept and reject of a follow', function () {
    const actor = () => servers[2].url + '/accounts/peertube'

    async function sendReject (object: any) {
      await sendActivity({
        fromServerIndex: 2,
        actorUrl: actor(),
        contextType: 'Follow',
        inboxPath: '/accounts/peertube/inbox',
        activity: { type: 'Reject', id: actor() + '/rejects/' + Math.random(), actor: actor(), object }
      })
    }

    async function getFollowState () {
      const { data } = await servers[0].follows.getFollowings()

      return data.find(f => f.following.host === servers[2].host).state
    }

    it('Should ignore a reject that does not answer the follow', async function () {
      this.timeout(30000)

      expect(await getFollowState()).to.equal('accepted')

      // GoToSocial rejects interactions (replies, likes...) with Reject activities
      await sendReject(servers[2].url + '/users/peertube/statuses/1')
      await sendReject({ type: 'Note', id: servers[2].url + '/users/peertube/statuses/2' })

      expect(await getFollowState()).to.equal('accepted')
    })

    it('Should reject the follow when the reject references it', async function () {
      this.timeout(30000)

      const [ { url: followUrl } ] = await sqlCommands[0].selectQuery<{ url: string }>(
        'SELECT "actorFollow"."url" FROM "actorFollow" ' +
          'INNER JOIN "actor" ON "actor"."id" = "actorFollow"."targetActorId" WHERE "actor"."url" = :url',
        { url: actor() }
      )

      await sendReject(followUrl)

      expect(await getFollowState()).to.equal('rejected')
    })
  })

  // Last: the accepted cache file is forwarded to server 3, which then refreshes the video and its shares
  describe('Cache files limit', function () {
    it('Should accept the cache file of another instance when there is room', async function () {
      this.timeout(30000)

      await sqlCommands[0].deleteAll('videoRedundancy')

      const actor = servers[1].url + '/accounts/peertube'
      const id = servers[1].url + '/redundancy/other-instance'
      const activity = { ...buildCacheFileCreate(id, actor), id: actor + '/create/retry' }

      await sendActivity({ fromServerIndex: 1, actorUrl: actor, contextType: 'CacheFile', activity, ldSigned: true })

      expect(await sqlCommands[0].listVideoRedundancyUrls()).to.deep.equal([ id ])
    })
  })

  after(async function () {
    for (const sql of sqlCommands) {
      await sql.cleanup()
    }

    await cleanupTests(servers)
  })
})
