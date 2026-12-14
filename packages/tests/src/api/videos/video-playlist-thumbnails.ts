/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { HttpStatusCode, VideoPlaylistPrivacy, VideoPrivacy, VideoPrivacyType } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  makeRawRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { checkThumbnails } from '@tests/shared/videos.js'
import { expect } from 'chai'

describe('Playlist thumbnail', function () {
  let servers: PeerTubeServer[] = []

  let playlistWithoutThumbnailId: number
  let playlistWithThumbnailId: number

  let withThumbnailE1: number
  let withThumbnailE2: number
  let withoutThumbnailE1: number
  let withoutThumbnailE2: number

  let video1Server2: number
  let video2Server2: number

  async function getPlaylistWithoutThumbnail (server: PeerTubeServer) {
    const body = await server.playlists.list({ start: 0, count: 10 })

    return body.data.find(p => p.displayName === 'playlist without thumbnail')
  }

  async function getPlaylistWithThumbnail (server: PeerTubeServer) {
    const body = await server.playlists.list({ start: 0, count: 10 })

    return body.data.find(p => p.displayName === 'playlist with thumbnail')
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)

    // Get the access tokens
    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    for (const server of servers) {
      await server.config.disableTranscoding()
    }

    // Server 1 and server 2 follow each other
    await doubleFollow(servers[0], servers[1])

    const { uuid: uuid1 } = await servers[0].videos.quickUpload({ name: 'video 1' })
    const { uuid: uuid2 } = await servers[0].videos.quickUpload({ name: 'video 2' })

    await waitJobs(servers)

    video1Server2 = (await servers[1].videos.get({ id: uuid1 })).id
    video2Server2 = (await servers[1].videos.get({ id: uuid2 })).id
  })

  it('Should automatically update the thumbnail when adding an element', async function () {
    const created = await servers[1].playlists.create({
      attributes: {
        displayName: 'playlist without thumbnail',
        privacy: VideoPlaylistPrivacy.PUBLIC,
        videoChannelId: servers[1].store.channel.id
      }
    })
    playlistWithoutThumbnailId = created.id

    const added = await servers[1].playlists.addElement({
      playlistId: playlistWithoutThumbnailId,
      attributes: { videoId: video1Server2 }
    })
    withoutThumbnailE1 = added.id

    await waitJobs(servers)

    for (const server of servers) {
      const p = await getPlaylistWithoutThumbnail(server)

      await checkThumbnails({
        server,
        playlist: p,
        thumbnails: [ 'thumbnail-playlist-280x157.jpg' ],
        remotePlaylist: server !== servers[1]
      })
    }
  })

  it('Should not update the thumbnail if we explicitly uploaded a thumbnail', async function () {
    this.timeout(30000)

    const created = await servers[1].playlists.create({
      attributes: {
        displayName: 'playlist with thumbnail',
        privacy: VideoPlaylistPrivacy.PUBLIC,
        videoChannelId: servers[1].store.channel.id,
        thumbnailfile: 'custom-thumbnail-input.jpg'
      }
    })
    playlistWithThumbnailId = created.id

    const added = await servers[1].playlists.addElement({
      playlistId: playlistWithThumbnailId,
      attributes: { videoId: video1Server2 }
    })
    withThumbnailE1 = added.id

    await waitJobs(servers)

    for (const server of servers) {
      const p = await getPlaylistWithThumbnail(server)

      await checkThumbnails({
        server,
        playlist: p,
        thumbnails: [ 'custom-thumbnail-280x157.jpg' ],
        remotePlaylist: server !== servers[1]
      })
    }
  })

  it('Should automatically update the thumbnail when moving the first element', async function () {
    this.timeout(30000)

    const added = await servers[1].playlists.addElement({
      playlistId: playlistWithoutThumbnailId,
      attributes: { videoId: video2Server2 }
    })
    withoutThumbnailE2 = added.id

    await servers[1].playlists.reorderElements({
      playlistId: playlistWithoutThumbnailId,
      attributes: {
        startPosition: 1,
        insertAfterPosition: 2
      }
    })

    await waitJobs(servers)

    for (const server of servers) {
      const p = await getPlaylistWithoutThumbnail(server)

      await checkThumbnails({
        server,
        playlist: p,
        thumbnails: [ 'thumbnail-playlist-280x157.jpg' ],
        remotePlaylist: server !== servers[1]
      })
    }
  })

  it('Should not update the thumbnail when moving the first element if we explicitly uploaded a thumbnail', async function () {
    this.timeout(30000)

    const added = await servers[1].playlists.addElement({
      playlistId: playlistWithThumbnailId,
      attributes: { videoId: video2Server2 }
    })
    withThumbnailE2 = added.id

    await servers[1].playlists.reorderElements({
      playlistId: playlistWithThumbnailId,
      attributes: {
        startPosition: 1,
        insertAfterPosition: 2
      }
    })

    await waitJobs(servers)

    for (const server of servers) {
      const p = await getPlaylistWithThumbnail(server)

      await checkThumbnails({
        server,
        playlist: p,
        thumbnails: [ 'custom-thumbnail-280x157.jpg' ],
        remotePlaylist: server !== servers[1]
      })
    }
  })

  it('Should automatically update the thumbnail when deleting the first element', async function () {
    this.timeout(30000)

    await servers[1].playlists.removeElement({
      playlistId: playlistWithoutThumbnailId,
      elementId: withoutThumbnailE1
    })

    await waitJobs(servers)

    for (const server of servers) {
      const p = await getPlaylistWithoutThumbnail(server)

      await checkThumbnails({
        server,
        playlist: p,
        thumbnails: [ 'thumbnail-playlist-280x157.jpg' ],
        remotePlaylist: server !== servers[1]
      })
    }
  })

  it('Should not update the thumbnail when deleting the first element if we explicitly uploaded a thumbnail', async function () {
    this.timeout(30000)

    await servers[1].playlists.removeElement({
      playlistId: playlistWithThumbnailId,
      elementId: withThumbnailE1
    })

    await waitJobs(servers)

    for (const server of servers) {
      const p = await getPlaylistWithThumbnail(server)

      await checkThumbnails({
        server,
        playlist: p,
        thumbnails: [ 'custom-thumbnail-280x157.jpg' ],
        remotePlaylist: server !== servers[1]
      })
    }
  })

  it('Should delete the thumbnail when we delete the last element', async function () {
    this.timeout(30000)

    await servers[1].playlists.removeElement({
      playlistId: playlistWithoutThumbnailId,
      elementId: withoutThumbnailE2
    })

    await waitJobs(servers)

    for (const server of servers) {
      const p = await getPlaylistWithoutThumbnail(server)
      // oxlint-disable-next-line @typescript-eslint/no-deprecated
      expect(p.thumbnailPath).to.be.null
      expect(p.thumbnails).to.have.lengthOf(0)
    }
  })

  it('Should not update the thumbnail when we delete the last element if we explicitly uploaded a thumbnail', async function () {
    this.timeout(30000)

    await servers[1].playlists.removeElement({
      playlistId: playlistWithThumbnailId,
      elementId: withThumbnailE2
    })

    await waitJobs(servers)

    for (const server of servers) {
      const p = await getPlaylistWithThumbnail(server)

      await checkThumbnails({
        server,
        playlist: p,
        thumbnails: [ 'custom-thumbnail-280x157.jpg' ],
        remotePlaylist: server !== servers[1]
      })
    }
  })

  describe('Videos that are not visible', function () {
    let server: PeerTubeServer

    async function createPlaylist (videoIds: number[]) {
      const { id } = await server.playlists.create({
        attributes: {
          displayName: 'playlist of visibility changes',
          privacy: VideoPlaylistPrivacy.PUBLIC,
          videoChannelId: server.store.channel.id
        }
      })

      const elementIds: number[] = []

      for (const videoId of videoIds) {
        const element = await server.playlists.addElement({ playlistId: id, attributes: { videoId } })
        elementIds.push(element.id)
      }

      return { playlistId: id, elementIds }
    }

    async function uploadVideo (privacy: VideoPrivacyType) {
      const { id } = await server.videos.quickUpload({ name: 'video', privacy })

      return id
    }

    async function getThumbnailUrls (playlistId: number | string, onServer = server) {
      const playlist = await onServer.playlists.get({ playlistId })

      return playlist.thumbnails.map(t => t.fileUrl)
    }

    before(function () {
      server = servers[0]
    })

    it('Should not generate the thumbnail from a video that is not visible', async function () {
      this.timeout(120000)

      for (const privacy of [ VideoPrivacy.PRIVATE, VideoPrivacy.INTERNAL ]) {
        const { playlistId } = await createPlaylist([ await uploadVideo(privacy) ])
        expect(await getThumbnailUrls(playlistId)).to.have.lengthOf(0)

        await server.playlists.addElement({ playlistId, attributes: { videoId: await uploadVideo(VideoPrivacy.PUBLIC) } })
        expect(await getThumbnailUrls(playlistId)).to.not.have.lengthOf(0)
      }
    })

    it('Should not regenerate the thumbnail from a video that is not visible when the first element is deleted', async function () {
      this.timeout(120000)

      const videoIds = [ await uploadVideo(VideoPrivacy.PUBLIC), await uploadVideo(VideoPrivacy.PRIVATE) ]
      const { playlistId, elementIds } = await createPlaylist(videoIds)
      expect(await getThumbnailUrls(playlistId)).to.not.have.lengthOf(0)

      await server.playlists.removeElement({ playlistId, elementId: elementIds[0] })
      expect(await getThumbnailUrls(playlistId)).to.have.lengthOf(0)
    })

    it('Should remove the thumbnail when its video becomes private and restore it when the video is public again', async function () {
      this.timeout(120000)

      const videoId = await uploadVideo(VideoPrivacy.PUBLIC)
      const { playlistId } = await createPlaylist([ videoId ])
      await waitJobs(servers)

      const { uuid } = await server.playlists.get({ playlistId })

      const [ oldUrl ] = await getThumbnailUrls(playlistId)
      await makeRawRequest({ url: oldUrl, expectedStatus: HttpStatusCode.OK_200 })
      expect(await getThumbnailUrls(uuid, servers[1])).to.not.have.lengthOf(0)

      await server.videos.update({ id: videoId, attributes: { privacy: VideoPrivacy.PRIVATE } })
      await waitJobs(servers)

      expect(await getThumbnailUrls(playlistId)).to.have.lengthOf(0)
      await makeRawRequest({ url: oldUrl, expectedStatus: HttpStatusCode.NOT_FOUND_404 })

      // The remote copy of the playlist does not keep the thumbnail either
      expect(await getThumbnailUrls(uuid, servers[1])).to.have.lengthOf(0)

      await server.videos.update({ id: videoId, attributes: { privacy: VideoPrivacy.PUBLIC } })
      await waitJobs(servers)

      expect(await getThumbnailUrls(playlistId)).to.not.have.lengthOf(0)
      expect(await getThumbnailUrls(uuid, servers[1])).to.not.have.lengthOf(0)
    })

    it('Should regenerate the thumbnail from the next visible video when the first video becomes password protected', async function () {
      this.timeout(120000)

      const firstVideoId = await uploadVideo(VideoPrivacy.PUBLIC)
      const { playlistId } = await createPlaylist([ firstVideoId, await uploadVideo(VideoPrivacy.PUBLIC) ])

      const oldUrls = await getThumbnailUrls(playlistId)
      expect(oldUrls).to.not.have.lengthOf(0)

      await server.videos.update({
        id: firstVideoId,
        attributes: { privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ 'password' ] }
      })

      await waitJobs(servers)

      const newUrls = await getThumbnailUrls(playlistId)
      expect(newUrls).to.have.lengthOf(oldUrls.length)
      expect(newUrls[0]).to.not.equal(oldUrls[0])

      await makeRawRequest({ url: oldUrls[0], expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    })

    it('Should not regenerate the thumbnail when a video that is not the first visible one changes', async function () {
      this.timeout(120000)

      const secondVideoId = await uploadVideo(VideoPrivacy.PUBLIC)
      const { playlistId } = await createPlaylist([ await uploadVideo(VideoPrivacy.PUBLIC), secondVideoId ])

      const oldUrls = await getThumbnailUrls(playlistId)

      await server.videos.update({ id: secondVideoId, attributes: { privacy: VideoPrivacy.PRIVATE } })
      await server.videos.update({ id: secondVideoId, attributes: { privacy: VideoPrivacy.PUBLIC } })
      await waitJobs(servers)

      expect(await getThumbnailUrls(playlistId)).to.deep.equal(oldUrls)
    })

    it('Should keep the thumbnail that the user uploaded when a video becomes private', async function () {
      this.timeout(120000)

      const videoId = await uploadVideo(VideoPrivacy.PUBLIC)
      const { id: playlistId } = await server.playlists.create({
        attributes: {
          displayName: 'playlist with custom thumbnail',
          privacy: VideoPlaylistPrivacy.PUBLIC,
          videoChannelId: server.store.channel.id,
          thumbnailfile: 'custom-thumbnail-input.jpg'
        }
      })
      await server.playlists.addElement({ playlistId, attributes: { videoId } })

      const oldUrls = await getThumbnailUrls(playlistId)

      await server.videos.update({ id: videoId, attributes: { privacy: VideoPrivacy.PRIVATE } })
      await waitJobs(servers)

      expect(await getThumbnailUrls(playlistId)).to.deep.equal(oldUrls)
    })

    it('Should remove the thumbnail when its video is blocked and restore it when the video is unblocked', async function () {
      this.timeout(120000)

      const videoId = await uploadVideo(VideoPrivacy.PUBLIC)
      const { playlistId } = await createPlaylist([ videoId ])
      expect(await getThumbnailUrls(playlistId)).to.not.have.lengthOf(0)

      await server.blacklist.add({ videoId })
      await waitJobs(servers)
      expect(await getThumbnailUrls(playlistId)).to.have.lengthOf(0)

      await server.blacklist.remove({ videoId })
      await waitJobs(servers)
      expect(await getThumbnailUrls(playlistId)).to.not.have.lengthOf(0)
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
