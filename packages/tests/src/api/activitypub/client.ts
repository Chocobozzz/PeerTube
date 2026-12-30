/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { arrayify, wait } from '@peertube/peertube-core-utils'
import {
  ActivityPubActor,
  HttpStatusCode,
  PlaylistElementObject,
  VideoComment,
  VideoCreateResult,
  VideoObject,
  VideoPlaylistCreateResult,
  VideoPlaylistPrivacy,
  VideoPrivacy,
  WatchActionObject
} from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  makeActivityPubGetRequest,
  makeGetRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultAccountAvatar,
  setDefaultChannelAvatar,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { processViewersStats } from '@tests/shared/views.js'
import { expect } from 'chai'

describe('Test ActivityPub', function () {
  let servers: PeerTubeServer[] = []

  let video: VideoCreateResult
  let privateVideo: VideoCreateResult
  let unlistedVideo: VideoCreateResult

  let playlist: VideoPlaylistCreateResult
  let privatePlaylist: VideoPlaylistCreateResult
  let unlistedPlaylist: VideoPlaylistCreateResult
  let privateVideoPlaylistElementId: number
  let unlistedPlaylistElementId: number

  let comment: VideoComment

  async function testAccount (path: string, hasIcon: boolean) {
    const res = await makeActivityPubGetRequest(servers[0].url, path)
    const object = res.body as ActivityPubActor

    expect(object.type).to.equal('Person')
    expect(object.id).to.equal(servers[0].url + '/accounts/root')
    expect(object.name).to.equal('root')
    expect(object.preferredUsername).to.equal('root')

    expect(object.indexable).to.be.true
    expect(object.discoverable).to.be.true

    if (hasIcon) {
      expect(arrayify(object.icon).map(i => i.width)).to.deep.equal([ 120, 48, 600, 1500 ])
    } else {
      expect(object.icon).to.not.exist
    }

    const htmlURLs = [
      servers[0].url + '/accounts/root',
      servers[0].url + '/a/root',
      servers[0].url + '/a/root/video-channels'
    ]

    for (const htmlURL of htmlURLs) {
      expect(object.url.find(u => u.href === htmlURL), htmlURL).to.exist
    }
  }

  async function testChannel (path: string, hasIcon: boolean) {
    const res = await makeActivityPubGetRequest(servers[0].url, path)
    const object = res.body as ActivityPubActor

    expect(object.type).to.equal('Group')
    expect(object.id).to.equal(servers[0].url + '/video-channels/root_channel')
    expect(object.name).to.equal('Main root channel')
    expect(object.preferredUsername).to.equal('root_channel')

    expect(object.indexable).to.be.true
    expect(object.discoverable).to.be.true

    if (hasIcon) {
      expect(arrayify(object.icon).map(i => i.width)).to.deep.equal([ 120, 48, 600, 1500 ])
    } else {
      expect(object.icon).to.not.exist
    }

    const htmlURLs = [
      servers[0].url + '/video-channels/root_channel',
      servers[0].url + '/c/root_channel',
      servers[0].url + '/c/root_channel/videos'
    ]

    for (const htmlURL of htmlURLs) {
      expect(object.url.find(u => u.href === htmlURL), htmlURL).to.exist
    }
  }

  async function testVideo (path: string) {
    const res = await makeActivityPubGetRequest(servers[0].url, path)
    const object = res.body as VideoObject

    expect(object.type).to.equal('Video')
    expect(object.id).to.equal(servers[0].url + '/videos/watch/' + video.uuid)
    expect(object.name).to.equal('video')

    const htmlURLs = [
      servers[0].url + '/videos/watch/' + video.uuid,
      servers[0].url + '/w/' + video.shortUUID
    ]

    for (const htmlURL of htmlURLs) {
      expect(object.url.find(u => u.href === htmlURL), htmlURL).to.exist
    }
  }

  async function testComment (path: string) {
    const res = await makeActivityPubGetRequest(servers[0].url, path)
    const object = res.body

    expect(object.type).to.equal('Note')
    expect(object.id).to.equal(servers[0].url + '/videos/watch/' + video.uuid + '/comments/' + comment.id)
    expect(object.content).to.contain('thread')
    expect(object.inReplyTo).to.contain(servers[0].url + '/videos/watch/' + video.uuid)
    expect(object.attributedTo).to.equal(servers[0].url + '/accounts/root')
    expect(object.replyApproval).to.equal(servers[0].url + '/videos/watch/' + video.uuid + '/comments/' + comment.id + '/approve-reply')
  }

  async function testPlaylist (path: string) {
    const res = await makeActivityPubGetRequest(servers[0].url, path)
    const object = res.body

    expect(object.type).to.equal('Playlist')
    expect(object.id).to.equal(servers[0].url + '/video-playlists/' + playlist.uuid)
    expect(object.name).to.equal('playlist')
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    {
      video = await servers[0].videos.quickUpload({ name: 'video' })
      privateVideo = await servers[0].videos.quickUpload({ name: 'private video', privacy: VideoPrivacy.PRIVATE })
      unlistedVideo = await servers[0].videos.quickUpload({ name: 'unlisted video', privacy: VideoPrivacy.UNLISTED })
    }

    {
      playlist = await servers[0].playlists.create({
        attributes: {
          displayName: 'playlist',
          privacy: VideoPlaylistPrivacy.PUBLIC,
          videoChannelId: servers[0].store.channel.id
        }
      })
      privatePlaylist = await servers[0].playlists.create({
        attributes: {
          displayName: 'private playlist',
          privacy: VideoPlaylistPrivacy.PRIVATE,
          videoChannelId: servers[0].store.channel.id
        }
      })

      const { id } = await servers[0].playlists.addElement({
        playlistId: playlist.id,
        attributes: { videoId: privateVideo.id }
      })
      privateVideoPlaylistElementId = id
    }

    {
      unlistedPlaylist = await servers[0].playlists.create({
        attributes: {
          displayName: 'unlisted playlist',
          privacy: VideoPlaylistPrivacy.UNLISTED,
          videoChannelId: servers[0].store.channel.id
        }
      })

      const { id } = await servers[0].playlists.addElement({
        playlistId: unlistedPlaylist.uuid,
        attributes: { videoId: video.uuid }
      })
      unlistedPlaylistElementId = id
    }

    comment = await servers[0].comments.createThread({ text: 'thread', videoId: video.id })

    await doubleFollow(servers[0], servers[1])
  })

  it('Should return the account object', async function () {
    await testAccount('/accounts/root', false)
    await testAccount('/a/root', false)
  })

  it('Should return the channel object', async function () {
    await testChannel('/video-channels/root_channel', false)
    await testChannel('/c/root_channel', false)
  })

  it('Should return account & channels with icons', async function () {
    await setDefaultAccountAvatar(servers)
    await setDefaultChannelAvatar(servers)

    await testAccount('/a/root', true)
    await testChannel('/c/root_channel', true)
  })

  it('Should return the video comment object', async function () {
    await testComment('/videos/watch/' + video.id + '/comments/' + comment.id)
    await testComment('/videos/watch/' + video.uuid + '/comments/' + comment.id)
    await testComment('/videos/watch/' + video.shortUUID + '/comments/' + comment.id)
    await testComment('/w/' + video.shortUUID + ';threadId=' + comment.id)
  })

  it('Should return the video object', async function () {
    await testVideo('/videos/watch/' + video.id)
    await testVideo('/videos/watch/' + video.uuid)
    await testVideo('/videos/watch/' + video.shortUUID)
    await testVideo('/w/' + video.id)
    await testVideo('/w/' + video.uuid)
    await testVideo('/w/' + video.shortUUID)
  })

  it('Should return the playlist object', async function () {
    await testPlaylist('/video-playlists/' + playlist.id)
    await testPlaylist('/video-playlists/' + playlist.uuid)
    await testPlaylist('/video-playlists/' + playlist.shortUUID)
    await testPlaylist('/w/p/' + playlist.id)
    await testPlaylist('/w/p/' + playlist.uuid)
    await testPlaylist('/w/p/' + playlist.shortUUID)
    await testPlaylist('/videos/watch/playlist/' + playlist.id)
    await testPlaylist('/videos/watch/playlist/' + playlist.uuid)
    await testPlaylist('/videos/watch/playlist/' + playlist.shortUUID)
  })

  it('Should redirect to the origin video object', async function () {
    const res = await makeActivityPubGetRequest(servers[1].url, '/videos/watch/' + video.uuid, HttpStatusCode.FOUND_302)

    expect(res.header.location).to.equal(servers[0].url + '/videos/watch/' + video.uuid)
  })

  it('Should return the watch action of a remote video', async function () {
    this.timeout(50000)

    await servers[1].views.simulateViewer({ id: video.uuid, currentTimes: [ 0, 2 ] })
    await processViewersStats(servers)

    const sqlCommand = new SQLCommand(servers[1])
    const [ viewerUrl ] = await sqlCommand.listLocalVideoViewerUrls()
    await sqlCommand.cleanup()

    const res = await makeActivityPubGetRequest(servers[1].url, new URL(viewerUrl).pathname, HttpStatusCode.OK_200)

    const object: WatchActionObject = res.body
    expect(object.type).to.equal('WatchAction')
    expect(object.duration).to.equal('PT2S')
    expect(object.actionStatus).to.equal('CompletedActionStatus')
    expect(object.watchSections).to.have.lengthOf(1)
    expect(object.watchSections[0].startTimestamp).to.equal(0)
    expect(object.watchSections[0].endTimestamp).to.equal(2)
  })

  it('Should not return the watch action of a local video', async function () {
    this.timeout(50000)

    // Stats of a local viewer
    await servers[0].views.simulateViewer({ id: privateVideo.uuid, token: servers[0].accessToken, currentTimes: [ 0, 2 ] })
    await processViewersStats(servers)

    // servers[0] has stats received from servers[1] and stats of its local viewer
    const sqlCommand = new SQLCommand(servers[0])
    const viewerUrls = await sqlCommand.listLocalVideoViewerUrls()
    await sqlCommand.cleanup()

    expect(viewerUrls).to.have.length.above(0)

    for (const url of viewerUrls) {
      await makeActivityPubGetRequest(servers[0].url, new URL(url).pathname, HttpStatusCode.NOT_FOUND_404)
    }
  })

  it('Should not return a watch action by its numeric id', async function () {
    await makeActivityPubGetRequest(servers[1].url, '/videos/local-viewer/1', HttpStatusCode.BAD_REQUEST_400)
  })

  it('Should only return rates of public videos', async function () {
    for (const id of [ video.id, privateVideo.id, unlistedVideo.id ]) {
      await servers[0].videos.rate({ id, rating: 'like' })
    }

    await makeActivityPubGetRequest(servers[0].url, '/accounts/root/likes/' + video.id, HttpStatusCode.OK_200)

    await makeActivityPubGetRequest(servers[0].url, '/accounts/root/likes/' + privateVideo.id, HttpStatusCode.NOT_FOUND_404)
    await makeActivityPubGetRequest(servers[0].url, '/accounts/root/likes/' + unlistedVideo.id, HttpStatusCode.NOT_FOUND_404)
  })

  it('Should cache video sub-resources fetched by remote servers', async function () {
    await waitJobs(servers)

    for (const suffix of [ '/likes', '/dislikes', '/player-settings', '/chapters' ]) {
      for (const id of [ video.uuid, video.shortUUID ]) {
        const path = '/videos/watch/' + id + suffix

        await makeActivityPubGetRequest(servers[0].url, path)

        const res = await makeActivityPubGetRequest(servers[0].url, path)
        expect(res.headers['x-api-cache-cached'], path).to.equal('true')
      }
    }
  })

  it('Should not serve outdated rates after a rate change', async function () {
    const path = '/videos/watch/' + video.uuid + '/likes'

    {
      const { body } = await makeActivityPubGetRequest(servers[0].url, path)
      expect(body.totalItems).to.equal(1)
    }

    await servers[1].videos.rate({ id: video.uuid, rating: 'like' })
    await waitJobs(servers)

    {
      const { body } = await makeActivityPubGetRequest(servers[0].url, path)
      expect(body.totalItems).to.equal(2)
    }

    // Server 2 synced the rates of the video when receiving its update
    const remoteVideo = await servers[1].videos.get({ id: video.uuid })
    expect(remoteVideo.likes).to.equal(2)
  })

  describe('Rates collections and counters', function () {
    const likesPath = () => '/videos/watch/' + video.uuid + '/likes'
    const dislikesPath = () => '/videos/watch/' + video.uuid + '/dislikes'

    async function getTotalItems (path: string) {
      // Do not get a cached response
      await wait(1500)

      const { body } = await makeActivityPubGetRequest(servers[0].url, path)
      return body.totalItems
    }

    let localUserId: number
    let remoteUserId: number

    before(async function () {
      const localUser = await servers[0].users.generate('local_rater')
      localUserId = localUser.userId
      await servers[0].videos.rate({ id: video.uuid, rating: 'like', token: localUser.token })

      const remoteUser = await servers[1].users.generate('remote_rater')
      remoteUserId = remoteUser.userId
      await servers[1].videos.rate({ id: video.uuid, rating: 'dislike', token: remoteUser.token })

      await waitJobs(servers)
    })

    it('Should only return the total and the first page URL in the root collection', async function () {
      {
        const { body } = await makeActivityPubGetRequest(servers[0].url, likesPath())

        expect(body.type).to.equal('OrderedCollection')
        expect(body.totalItems).to.equal(3)
        expect(body.first).to.equal(servers[0].url + likesPath() + '?page=1')
        expect(body.orderedItems).to.not.exist
      }

      {
        const { body } = await makeActivityPubGetRequest(servers[0].url, dislikesPath())

        expect(body.totalItems).to.equal(1)
        expect(body.first).to.equal(servers[0].url + dislikesPath() + '?page=1')
      }
    })

    it('Should paginate the likes in their creation order', async function () {
      // 2 items per page in test
      {
        const { body } = await makeActivityPubGetRequest(servers[0].url, likesPath() + '?page=1')

        expect(body.type).to.equal('OrderedCollectionPage')
        expect(body.totalItems).to.equal(3)
        expect(body.prev).to.not.exist
        expect(body.next).to.equal(servers[0].url + likesPath() + '?page=2')

        expect(body.orderedItems).to.have.lengthOf(2)
        expect(body.orderedItems[0]).to.equal(servers[0].url + '/accounts/root/likes/' + video.id)
        expect(body.orderedItems[1]).to.match(new RegExp(`^${servers[1].url}/accounts/root/likes/\\d+$`))
      }

      {
        const { body } = await makeActivityPubGetRequest(servers[0].url, likesPath() + '?page=2')

        expect(body.totalItems).to.equal(3)
        expect(body.prev).to.equal(servers[0].url + likesPath() + '?page=1')
        expect(body.next).to.not.exist
        expect(body.orderedItems).to.deep.equal([ servers[0].url + '/accounts/local_rater/likes/' + video.id ])
      }
    })

    it('Should update the counters when deleting a local account that liked the video', async function () {
      await servers[0].users.remove({ userId: localUserId })
      await waitJobs(servers)

      const { likes, dislikes } = await servers[0].videos.get({ id: video.uuid })
      expect(likes).to.equal(2)
      expect(dislikes).to.equal(1)

      expect(await getTotalItems(likesPath())).to.equal(2)
    })

    it('Should update the counters when deleting a remote account that disliked the video', async function () {
      await servers[1].users.remove({ userId: remoteUserId })
      await waitJobs(servers)

      const { likes, dislikes } = await servers[0].videos.get({ id: video.uuid })
      expect(likes).to.equal(2)
      expect(dislikes).to.equal(0)

      {
        const { body } = await makeActivityPubGetRequest(servers[0].url, dislikesPath())

        expect(body.totalItems).to.equal(0)
        expect(body.first).to.not.exist
      }
    })
  })

  it('Should not expose announces and comments of a non public video by its numeric id', async function () {
    const { id: commentId } = await servers[0].comments.createThread({ videoId: unlistedVideo.uuid, text: 'unlisted comment' })

    await makeActivityPubGetRequest(servers[0].url, `/videos/watch/${unlistedVideo.uuid}/comments/${commentId}`, HttpStatusCode.OK_200)
    await makeActivityPubGetRequest(servers[0].url, `/videos/watch/${unlistedVideo.id}/comments/${commentId}`, HttpStatusCode.NOT_FOUND_404)
  })

  it('Should return the first page of a collection with an invalid page', async function () {
    for (const page of [ '-1', '0', '1e21', '99999999999' ]) {
      const { body } = await makeActivityPubGetRequest(servers[0].url, '/accounts/root/followers?page=' + page, HttpStatusCode.OK_200)

      expect(body.type).to.equal('OrderedCollection')
    }
  })

  it('Should return the total of a followers collection on any page', async function () {
    for (const page of [ 1, 2 ]) {
      const { body } = await makeActivityPubGetRequest(servers[0].url, '/accounts/peertube/followers?page=' + page, HttpStatusCode.OK_200)

      expect(body.type).to.equal('OrderedCollectionPage')
      expect(body.totalItems).to.equal(1)
    }
  })

  it('Should not return private video or private playlist', async function () {
    await makeActivityPubGetRequest(servers[0].url, '/videos/watch/' + privateVideo.uuid, HttpStatusCode.UNAUTHORIZED_401)
    await makeActivityPubGetRequest(servers[0].url, '/video-playlists/' + privatePlaylist.uuid, HttpStatusCode.UNAUTHORIZED_401)
  })

  it('Should not replay a cached response of an authenticated request to an anonymous user', async function () {
    const accept = 'application/activity+json,text/html;q=0.9,*/*;q=0.8'

    for (const path of [ '/videos/watch/' + unlistedVideo.id, '/w/' + unlistedVideo.id ]) {
      await makeGetRequest({ url: servers[0].url, path, accept, token: servers[0].accessToken, expectedStatus: HttpStatusCode.OK_200 })

      await makeActivityPubGetRequest(servers[0].url, path, HttpStatusCode.UNAUTHORIZED_401)
    }

    {
      const path = '/feeds/video-comments.json'
      const query = { videoId: unlistedVideo.id }

      await makeGetRequest({ url: servers[0].url, path, query, token: servers[0].accessToken, expectedStatus: HttpStatusCode.OK_200 })

      await makeGetRequest({ url: servers[0].url, path, query, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    }
  })

  it('Should not replay a cached unauthorized response to an authenticated user', async function () {
    const path = '/videos/watch/' + unlistedVideo.id
    const accept = 'application/activity+json,text/html;q=0.9,*/*;q=0.8'

    await makeActivityPubGetRequest(servers[0].url, path, HttpStatusCode.UNAUTHORIZED_401)
    await makeGetRequest({ url: servers[0].url, path, accept, token: servers[0].accessToken, expectedStatus: HttpStatusCode.OK_200 })
  })

  it('Should not leak the URL of a private video that is a member of a public playlist', async function () {
    const path = '/video-playlists/' + playlist.uuid + '/videos/' + privateVideoPlaylistElementId

    const res = await makeActivityPubGetRequest(servers[0].url, path)
    const object: PlaylistElementObject = res.body

    expect(object.url).to.be.null
  })

  it('Should only return an unlisted playlist element using the playlist UUID', async function () {
    const suffix = '/videos/' + unlistedPlaylistElementId

    await makeActivityPubGetRequest(servers[0].url, '/video-playlists/' + unlistedPlaylist.id + suffix, HttpStatusCode.NOT_FOUND_404)

    const res = await makeActivityPubGetRequest(servers[0].url, '/video-playlists/' + unlistedPlaylist.uuid + suffix)
    const object: PlaylistElementObject = res.body

    expect(object.url).to.equal(servers[0].url + '/videos/watch/' + video.uuid)
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
