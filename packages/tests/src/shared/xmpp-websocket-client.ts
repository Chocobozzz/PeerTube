import { Client, client, xml } from '@xmpp/client'
import { EventEmitter } from 'events'

export type XMPPStanza = ReturnType<typeof xml>

export type XMPPRoomOccupant = {
  nickname: string
  affiliation: string
  role: string
  // Only sent to moderators in semi-anonymous rooms
  jid?: string
}

const NS_MUC = 'http://jabber.org/protocol/muc'
const NS_MUC_USER = 'http://jabber.org/protocol/muc#user'

export class XMPPWebSocketClient {
  jid: string

  private xmpp: Client
  private readonly stanzas: XMPPStanza[] = []
  private readonly events = new EventEmitter()

  constructor (private readonly options: {
    url: string
    timeout?: number
  }) {
  }

  // ---------------------------------------------------------------------------

  connectAnonymously (domain: string) {
    // Without credentials, the client authenticates with the ANONYMOUS mechanism
    return this.connect({ domain })
  }

  connectWithPassword (jid: string, password: string) {
    const [ username, domain ] = jid.split('@')

    return this.connect({ domain, username, password })
  }

  async disconnect () {
    if (!this.xmpp) return

    await this.xmpp.stop()
  }

  // ---------------------------------------------------------------------------

  async joinRoom (roomJID: string, nickname: string) {
    const since = this.stanzas.length
    const occupantJID = roomJID + '/' + nickname

    await this.xmpp.send(xml('presence', { to: occupantJID }, xml('x', { xmlns: NS_MUC })))

    // The room sends the presence of the other occupants, then our own presence (status 110)
    await this.waitForStanza(s => {
      if (!s.is('presence') || s.attrs.from !== occupantJID) return false
      if (s.attrs.type === 'error') throw new Error(`Cannot join ${roomJID}: ${s.getChild('error')?.toString()}`)

      return getMUCStatusCodes(s).includes('110')
    }, { since })
  }

  async leaveRoom (roomJID: string, nickname: string) {
    const since = this.stanzas.length
    const occupantJID = roomJID + '/' + nickname

    await this.xmpp.send(xml('presence', { to: occupantJID, type: 'unavailable' }))

    await this.waitForStanza(s => s.is('presence') && s.attrs.type === 'unavailable' && s.attrs.from === occupantJID, { since })
  }

  sendRoomMessage (roomJID: string, body: string) {
    return this.xmpp.send(xml('message', { to: roomJID, type: 'groupchat' }, xml('body', {}, body)))
  }

  // ---------------------------------------------------------------------------

  waitForRoomMessage (roomJID: string, body: string): Promise<XMPPStanza> {
    return this.waitForStanza(s => {
      return s.is('message') && s.attrs.type === 'groupchat' && getBareJID(s.attrs.from) === roomJID && s.getChildText('body') === body
    })
  }

  // Occupants are known through the presences sent by the room
  getRoomOccupants (roomJID: string) {
    const occupants = new Map<string, XMPPRoomOccupant>()

    for (const stanza of this.stanzas) {
      if (!stanza.is('presence') || getBareJID(stanza.attrs.from) !== roomJID) continue

      const item = stanza.getChild('x', NS_MUC_USER)?.getChild('item')
      if (!item) continue

      const nickname = getResource(stanza.attrs.from)

      if (stanza.attrs.type === 'unavailable') {
        occupants.delete(nickname)
        continue
      }

      occupants.set(nickname, { nickname, affiliation: item.attrs.affiliation, role: item.attrs.role, jid: item.attrs.jid })
    }

    return occupants
  }

  waitForRoomOccupant (roomJID: string, nickname: string): Promise<XMPPStanza> {
    return this.waitForStanza(s => s.is('presence') && s.attrs.from === roomJID + '/' + nickname && s.attrs.type !== 'unavailable')
  }

  waitForRoomOccupantLeave (roomJID: string, nickname: string): Promise<XMPPStanza> {
    return this.waitForStanza(s => s.is('presence') && s.attrs.from === roomJID + '/' + nickname && s.attrs.type === 'unavailable')
  }

  // ---------------------------------------------------------------------------

  // Resolves with the first received stanza (from index `since`) matching `predicate`
  waitForStanza (predicate: (stanza: XMPPStanza) => boolean, options: { since?: number } = {}): Promise<XMPPStanza> {
    const { since = 0 } = options

    return new Promise<XMPPStanza>((resolve, reject) => {
      const check = (stanza: XMPPStanza) => {
        try {
          if (!predicate(stanza)) return false
        } catch (err) {
          cleanup()
          reject(err)
          return true
        }

        cleanup()
        resolve(stanza)
        return true
      }

      const onStanza = (stanza: XMPPStanza) => check(stanza)
      const onOffline = () => {
        cleanup()
        reject(new Error('The XMPP client is offline. Received:\n' + this.dumpStanzas(since)))
      }

      const timer = setTimeout(() => {
        cleanup()
        reject(new Error('Timeout while waiting for an XMPP stanza. Received:\n' + this.dumpStanzas(since)))
      }, this.options.timeout ?? 10000)

      const cleanup = () => {
        clearTimeout(timer)
        this.events.off('stanza', onStanza)
        this.events.off('offline', onOffline)
      }

      for (const stanza of this.stanzas.slice(since)) {
        if (check(stanza)) return
      }

      this.events.on('stanza', onStanza)
      this.events.on('offline', onOffline)
    })
  }

  // ---------------------------------------------------------------------------

  private async connect (options: { domain: string, username?: string, password?: string }) {
    this.xmpp = client({ service: this.options.url, ...options })

    // A test fails on an unexpected disconnection: don't reconnect
    this.xmpp.reconnect.stop()

    // Errors reject start(), or make the next waitForStanza fail when the client goes offline
    this.xmpp.on('error', () => {})
    this.xmpp.on('offline', () => this.events.emit('offline'))

    this.xmpp.on('stanza', stanza => {
      this.stanzas.push(stanza)
      this.events.emit('stanza', stanza)
    })

    const address = await this.xmpp.start()
    this.jid = address.toString()
  }

  private dumpStanzas (since: number) {
    return this.stanzas.slice(since).map(s => s.toString()).join('\n')
  }
}

// ---------------------------------------------------------------------------

function getBareJID (jid: string) {
  return jid?.split('/')[0]
}

function getResource (jid: string) {
  return jid?.split('/').slice(1).join('/')
}

function getMUCStatusCodes (stanza: XMPPStanza) {
  return (stanza.getChild('x', NS_MUC_USER)?.getChildren('status') ?? []).map(s => s.attrs.code as string)
}
