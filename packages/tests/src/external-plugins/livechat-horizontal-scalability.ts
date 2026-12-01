/* oxlint-disable @typescript-eslint/no-unused-expressions */

import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode } from '@peertube/peertube-models'
import { areMockObjectStorageTestsDisabled, buildAbsoluteFixturePath } from '@peertube/peertube-node-utils'
import {
  cleanupTests,
  createSecondaryServer,
  createSingleServer,
  doubleFollow,
  makeActivityPubGetRequest,
  makeGetRequest,
  makePostBodyRequest,
  ObjectStorageCommand,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expectStartWith, waitUntil } from '@tests/shared/checks.js'
import { MockReverseProxy } from '@tests/shared/mock-servers/mock-reverse-proxy.js'
import { XMPPWebSocketClient } from '@tests/shared/xmpp-websocket-client.js'
import { expect } from 'chai'
import { pathExists } from 'fs-extra/esm'
import { readdir, readFile } from 'fs/promises'
import { join } from 'path'
import WebSocket from 'ws'

const npmName = 'peertube-plugin-livechat'

describe('Official plugin livechat with a secondary server process', function () {
  if (areMockObjectStorageTestsDisabled()) return

  const objectStorage = new ObjectStorageCommand()

  let primary: PeerTubeServer
  let secondary: PeerTubeServer
  let remote: PeerTubeServer

  // Plugin routes and websockets are routed to the primary, the inbox to `reverseProxy.inboxPort`
  let reverseProxy: MockReverseProxy

  let primaryDataDir: string
  let secondaryDataDir: string

  let prosodyDomain: string

  async function installLivechat (server: PeerTubeServer, prosodyPort: string) {
    await server.plugins.install({ npmName })

    await server.plugins.updateSettings({
      npmName,
      settings: {
        'prosody-port': prosodyPort,
        'chat-all-non-lives': true
      }
    })
  }

  async function readProsodyPid (server: PeerTubeServer) {
    if (!server) return undefined

    const pidFile = join(server.getDirectoryPath('plugins'), 'data', npmName, 'prosody', 'prosody.pid')
    if (!await pathExists(pidFile)) return undefined

    return parseInt(await readFile(pidFile, 'utf-8'), 10)
  }

  async function readRoomChannelData () {
    const dir = join(primaryDataDir, 'room-channel')
    if (!await pathExists(dir)) return ''

    let content = ''
    for (const file of await readdir(dir)) {
      content += await readFile(join(dir, file), 'utf-8')
    }

    return content
  }

  // Logged by the primary when a secondary calls one of the primary handlers of the plugin
  function primaryHandlerLog (name: string) {
    return `Running primary handler ${name} of plugin ${npmName}`
  }

  async function countInLogs (server: PeerTubeServer, str: string) {
    const content = await server.servers.getLogContent()

    return content.toString().split(str).length - 1
  }

  before(async function () {
    this.timeout(240000)

    await objectStorage.prepareDefaultMockBuckets()

    primary = new PeerTubeServer({ serverNumber: 1 })

    // In the port block reserved for the secondaries of this server
    reverseProxy = new MockReverseProxy(primary.port + 10001)
    await reverseProxy.initialize(primary.port)

    await primary.flushAndRun({ ...objectStorage.getDefaultMockConfig(), listen: { port: reverseProxy.primaryPort } })

    remote = await createSingleServer(2)

    await setAccessTokensToServers([ primary, remote ])
    await setDefaultVideoChannel([ primary, remote ])

    await installLivechat(primary, '52801')
    await installLivechat(remote, '52802')

    secondary = await createSecondaryServer(primary)

    await doubleFollow(primary, remote)
    await waitJobs([ primary, remote ])

    primaryDataDir = join(primary.getDirectoryPath('plugins'), 'data', npmName)
    secondaryDataDir = join(primary.getDirectoryPath('plugins-secondary'), 'data', npmName)

    prosodyDomain = new URL(primary.url).hostname
  })

  describe('Chat server', function () {
    it('Should run Prosody on the primary process only', async function () {
      this.timeout(60000)

      await secondary.servers.waitUntilLog('This is a secondary Peertube process')

      await waitUntil(() => pathExists(join(primaryDataDir, 'prosody', 'prosody.pid')), 'Prosody is not running on the primary')

      expect(await pathExists(join(secondaryDataDir, 'prosody'))).to.be.false
    })

    it('Should refuse plugin websockets on the secondary', async function () {
      const statusCode = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`ws://${secondary.host}/plugins/livechat/ws/xmpp-websocket`)

        ws.on('unexpected-response', (_req, res) => resolve(res.statusCode))
        ws.on('open', () => reject(new Error('The websocket should have been refused')))
        ws.on('error', err => reject(err))
      })

      expect(statusCode).to.equal(HttpStatusCode.MISDIRECTED_REQUEST_421)
    })

    it('Should apply on the primary the settings updated through the secondary', async function () {
      this.timeout(60000)

      const logLine = 'Saving settings, ensuring prosody is running'
      const before = await countInLogs(primary, logLine)

      await secondary.plugins.updateSettings({
        npmName,
        settings: {
          'prosody-port': '52801',
          'chat-all-non-lives': true,
          'chat-no-anonymous': false
        }
      })

      await primary.servers.waitUntilLog(logLine, before + 1)

      expect(await countInLogs(secondary, logLine)).to.equal(0)
    })
  })

  describe('Local videos', function () {
    let videoUUID: string

    it('Should link the chat room of a video updated on the secondary', async function () {
      this.timeout(60000)

      const { uuid } = await primary.videos.quickUpload({ name: 'video' })
      videoUUID = uuid
      await waitJobs([ primary ])

      await secondary.videos.update({ id: videoUUID, attributes: { name: 'video updated' } })

      const logLine = `Video ${videoUUID} updated, updating room-channel informations`
      await primary.servers.waitUntilLog(logLine)
      expect(await countInLogs(secondary, logLine)).to.equal(0)

      await waitUntil(async () => (await readRoomChannelData()).includes(`"${videoUUID}"`), 'The room is not linked to its channel')
    })

    it('Should unlink the chat room of a video deleted on the secondary', async function () {
      this.timeout(60000)

      await secondary.videos.remove({ id: videoUUID })

      await primary.servers.waitUntilLog(`Video ${videoUUID} deleted, removing 'channel configuration' related stuff`)

      await waitUntil(async () => !(await readRoomChannelData()).includes(`"${videoUUID}"`), 'The room is still linked to its channel')
    })

    it('Should clean the channel configuration of a channel deleted on the secondary', async function () {
      this.timeout(60000)

      const { id } = await primary.channels.create({ attributes: { name: 'livechat_channel_to_delete' } })

      await secondary.channels.delete({ channelName: 'livechat_channel_to_delete' })

      await primary.servers.waitUntilLog(`Channel ${id} deleted, removing 'channel configuration' related stuff`)
    })

    it('Should add the chat to the ActivityPub representation of a video built by the secondary', async function () {
      this.timeout(60000)

      const channelId = primary.store.channel.id

      // Custom emojis are stored by the primary process
      const emoji = await readFile(buildAbsoluteFixturePath('avatar-resized-48x48.png'))
      await makePostBodyRequest({
        url: primary.url,
        path: '/plugins/livechat/router/api/configuration/channel/emojis/' + channelId,
        token: primary.accessToken,
        fields: {
          customEmojis: [ { sn: ':livechat:', url: 'data:image/png;base64,' + emoji.toString('base64'), isCategoryEmoji: true } ]
        },
        expectedStatus: HttpStatusCode.OK_200
      })

      const { uuid } = await primary.videos.quickUpload({ name: 'video with chat' })
      await waitJobs([ primary ])

      // Wait for the expiration of the ActivityPub route cache so the secondary builds the response
      await wait(1500)

      for (const server of [ secondary, primary ]) {
        const { body } = await makeActivityPubGetRequest(server.url, '/videos/watch/' + uuid)

        expect(body.peertubeLiveChat).to.exist
        expect(body.peertubeLiveChat.jid).to.equal(`${uuid}@room.${prosodyDomain}`)
        expect(body.peertubeLiveChat.customEmojisUrl)
          .to.equal(`${primary.url}/plugins/livechat/router/emojis/channel/${channelId}/definition`)

        const discussion = body.attachment.find(a => a.rel === 'discussion')
        expect(discussion).to.exist
      }

      // The secondary asked the primary
      await primary.servers.waitUntilLog(primaryHandlerLog('channel-custom-emojis-url'), 1, false)
    })
  })

  describe('Chat rooms', function () {
    const clients: XMPPWebSocketClient[] = []

    let roomJID: string

    let owner: XMPPWebSocketClient
    let ownerNickname: string

    let viewer: XMPPWebSocketClient
    const viewerNickname = 'anonymous viewer'

    // Like web browsers, clients connect to the public URL: the reverse proxy routes the websocket to the primary
    function createClient () {
      const client = new XMPPWebSocketClient({ url: `ws://${primary.host}/plugins/livechat/ws/xmpp-websocket` })
      clients.push(client)

      return client
    }

    before(async function () {
      this.timeout(60000)

      const { uuid } = await primary.videos.quickUpload({ name: 'video with a chat room' })
      await waitJobs([ primary ])

      roomJID = `${uuid}@room.${prosodyDomain}`
    })

    it('Should connect a Peertube user to the chat server', async function () {
      this.timeout(30000)

      // Plugin routes are served by the primary, that gives a temporary XMPP password to the user
      const { body } = await makeGetRequest({
        url: primary.url,
        path: '/plugins/livechat/router/api/auth',
        token: primary.accessToken,
        expectedStatus: HttpStatusCode.OK_200
      })

      ownerNickname = body.nickname

      owner = createClient()
      await owner.connectWithPassword(body.jid, body.password)

      expectStartWith(owner.jid, body.jid + '/')
    })

    it('Should connect an anonymous user to the chat server', async function () {
      this.timeout(30000)

      viewer = createClient()
      await viewer.connectAnonymously('anon.' + prosodyDomain)

      expectStartWith(viewer.jid.split('/')[0].split('@')[1], 'anon.' + prosodyDomain)
    })

    it('Should send the participants of the room', async function () {
      this.timeout(30000)

      await owner.joinRoom(roomJID, ownerNickname)
      await viewer.joinRoom(roomJID, viewerNickname)

      await owner.waitForRoomOccupant(roomJID, viewerNickname)

      // The owner of the video channel moderates the room, and sees the real JID of the participants
      {
        const occupants = owner.getRoomOccupants(roomJID)

        expect(occupants.get(ownerNickname)).to.deep.include({ affiliation: 'owner', role: 'moderator', jid: owner.jid })
        expect(occupants.get(viewerNickname)).to.deep.include({ affiliation: 'none', role: 'participant', jid: viewer.jid })
      }

      // Participants only see their own real JID
      {
        const occupants = viewer.getRoomOccupants(roomJID)

        expect(occupants.get(ownerNickname)).to.deep.include({ affiliation: 'owner', role: 'moderator', jid: undefined })
        expect(occupants.get(viewerNickname)).to.deep.include({ affiliation: 'none', role: 'participant', jid: viewer.jid })
      }
    })

    it('Should exchange messages between participants', async function () {
      this.timeout(30000)

      await owner.sendRoomMessage(roomJID, 'Hello from the owner')

      for (const client of [ viewer, owner ]) {
        const message = await client.waitForRoomMessage(roomJID, 'Hello from the owner')
        expect(message.attrs.from).to.equal(`${roomJID}/${ownerNickname}`)
      }

      await viewer.sendRoomMessage(roomJID, 'Hello from a viewer')

      for (const client of [ owner, viewer ]) {
        const message = await client.waitForRoomMessage(roomJID, 'Hello from a viewer')
        expect(message.attrs.from).to.equal(`${roomJID}/${viewerNickname}`)
      }
    })

    it('Should send the participants and the message history to a new participant', async function () {
      this.timeout(30000)

      const lateViewer = createClient()
      await lateViewer.connectAnonymously('anon.' + prosodyDomain)
      await lateViewer.joinRoom(roomJID, 'late viewer')

      const occupants = lateViewer.getRoomOccupants(roomJID)
      expect(occupants.get(ownerNickname)).to.deep.include({ affiliation: 'owner', role: 'moderator' })
      expect(occupants.get(viewerNickname)).to.deep.include({ affiliation: 'none', role: 'participant' })
      expect(occupants.get('late viewer')).to.deep.include({ affiliation: 'none', role: 'participant' })

      for (const [ body, nickname ] of [ [ 'Hello from the owner', ownerNickname ], [ 'Hello from a viewer', viewerNickname ] ]) {
        const message = await lateViewer.waitForRoomMessage(roomJID, body)

        expect(message.attrs.from).to.equal(`${roomJID}/${nickname}`)
        expect(message.getChild('delay', 'urn:xmpp:delay'), 'History messages have a delay element').to.exist
      }

      await owner.waitForRoomOccupant(roomJID, 'late viewer')
    })

    it('Should send the departure of a participant', async function () {
      this.timeout(30000)

      await viewer.leaveRoom(roomJID, viewerNickname)
      await owner.waitForRoomOccupantLeave(roomJID, viewerNickname)

      const occupants = owner.getRoomOccupants(roomJID)
      expect(occupants.has(viewerNickname)).to.be.false
      expect(occupants.has('late viewer')).to.be.true
    })

    after(async function () {
      await Promise.all(clients.map(c => c.disconnect().catch(() => {})))
    })
  })

  after(async function () {
    // Prosody is detached from the Peertube process: stop it, otherwise it keeps its port for the next runs
    const prosodyPids = await Promise.all([ primary, remote ].map(s => readProsodyPid(s)))

    await objectStorage.cleanupMock()

    await cleanupTests([ secondary, primary, remote ])

    for (const pid of prosodyPids) {
      try {
        if (pid) process.kill(pid)
      } catch {}
    }

    await reverseProxy?.terminate()
  })
})
