/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { HttpStatusCode, HttpStatusCodeType, UserRole, VideoPlaylistPrivacy } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  makeHTMLRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test access to videos and playlists of accounts and servers muted by the instance', function () {
  let servers: PeerTubeServer[]

  let userToken: string
  let mutedUserToken: string
  let moderatorToken: string

  type Element = { type: 'video' | 'playlist', name: string, uuid: string }

  const remoteVideo: Element = { type: 'video', name: 'remote video', uuid: '' }
  const localVideo: Element = { type: 'video', name: 'muted user video', uuid: '' }

  const remotePlaylist: Element = { type: 'playlist', name: 'remote playlist', uuid: '' }
  const localPlaylist: Element = { type: 'playlist', name: 'muted user playlist', uuid: '' }

  function getElement (element: Element, options: { token?: string, expectedStatus?: HttpStatusCodeType } = {}) {
    if (element.type === 'video') return servers[0].videos.get({ ...options, id: element.uuid })

    return servers[0].playlists.get({ ...options, playlistId: element.uuid })
  }

  async function checkAccess (elements: Element[], tokens: string[]) {
    for (const element of elements) {
      for (const token of tokens) {
        await getElement(element, { token })
      }
    }
  }

  // Check the API, oEmbed, the watch page and the embed for anonymous users and regular users
  async function checkPublicAccess (elements: Element[], accessible: boolean) {
    const expectedStatus = accessible ? HttpStatusCode.OK_200 : HttpStatusCode.NOT_FOUND_404

    for (const element of elements) {
      const { type, uuid, name } = element

      for (const token of [ undefined, userToken ]) {
        await getElement(element, { token, expectedStatus })
      }

      const watchPath = type === 'video'
        ? '/w/' + uuid
        : '/w/p/' + uuid

      const embedPath = type === 'video'
        ? '/videos/embed/' + uuid
        : '/video-playlists/embed/' + uuid

      const oembed = await servers[0].services.getOEmbed({ oembedUrl: servers[0].url + watchPath, expectedStatus })
      if (accessible) expect(oembed.body.title).to.equal(name)
      else expect(oembed.text).to.not.contain(name)

      const watchPage = await makeHTMLRequest(servers[0].url, watchPath, expectedStatus)
      const embed = await makeHTMLRequest(servers[0].url, embedPath)

      for (const res of [ watchPage, embed ]) {
        if (accessible) expect(res.text).to.contain(name)
        else expect(res.text).to.not.contain(name)
      }
    }
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    await doubleFollow(servers[0], servers[1])

    userToken = await servers[0].users.generateUserAndToken('user')
    mutedUserToken = await servers[0].users.generateUserAndToken('muted_user')
    moderatorToken = await servers[0].users.generateUserAndToken('moderator', UserRole.MODERATOR)

    remoteVideo.uuid = (await servers[1].videos.quickUpload({ name: remoteVideo.name })).uuid
    localVideo.uuid = (await servers[0].videos.quickUpload({ name: localVideo.name, token: mutedUserToken })).uuid

    remotePlaylist.uuid = (await servers[1].playlists.create({
      attributes: { displayName: remotePlaylist.name, privacy: VideoPlaylistPrivacy.PUBLIC, videoChannelId: servers[1].store.channel.id }
    })).uuid

    {
      const { id: videoChannelId } = await servers[0].channels.get({ channelName: 'muted_user_channel' })

      localPlaylist.uuid = (await servers[0].playlists.create({
        token: mutedUserToken,
        attributes: { displayName: localPlaylist.name, privacy: VideoPlaylistPrivacy.PUBLIC, videoChannelId }
      })).uuid
    }

    await waitJobs(servers)
  })

  it('Should access videos and playlists without mutes', async function () {
    await checkPublicAccess([ remoteVideo, localVideo, remotePlaylist, localPlaylist ], true)
  })

  describe('Server muted by the instance', function () {
    before(async function () {
      await servers[0].blocklist.addToServerBlocklist({ server: servers[1].host })
    })

    it('Should not access videos and playlists of the muted server', async function () {
      await checkPublicAccess([ remoteVideo, remotePlaylist ], false)
    })

    it('Should access videos and playlists of the muted server as moderator or admin', async function () {
      await checkAccess([ remoteVideo, remotePlaylist ], [ moderatorToken, servers[0].accessToken ])
    })

    it('Should access videos and playlists of other servers', async function () {
      await checkPublicAccess([ localVideo, localPlaylist ], true)
    })

    after(async function () {
      await servers[0].blocklist.removeFromServerBlocklist({ server: servers[1].host })
    })
  })

  describe('Account muted by the instance', function () {
    before(async function () {
      await servers[0].blocklist.addToServerBlocklist({ account: 'muted_user' })
    })

    it('Should not access videos and playlists of the muted account', async function () {
      await checkPublicAccess([ localVideo, localPlaylist ], false)
    })

    it('Should access videos and playlists of the muted account as owner, moderator or admin', async function () {
      await checkAccess([ localVideo, localPlaylist ], [ mutedUserToken, moderatorToken, servers[0].accessToken ])
    })

    after(async function () {
      await servers[0].blocklist.removeFromServerBlocklist({ account: 'muted_user' })
    })
  })

  it('Should access videos after the instance unmute, even if muted by the user', async function () {
    await servers[0].blocklist.addToMyBlocklist({ token: userToken, server: servers[1].host })
    await servers[0].blocklist.addToMyBlocklist({ token: userToken, account: 'muted_user' })

    await checkPublicAccess([ remoteVideo, localVideo, remotePlaylist, localPlaylist ], true)
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
