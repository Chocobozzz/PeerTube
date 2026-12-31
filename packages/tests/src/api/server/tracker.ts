/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await,@typescript-eslint/no-floating-promises */

import {
  cleanupTests,
  createSingleServer,
  killallServers,
  PeerTubeServer,
  setAccessTokensToServers
} from '@peertube/peertube-server-commands'
import { HttpStatusCode } from '@peertube/peertube-models'
import { magnetUriDecode, magnetUriEncode } from '@tests/shared/p2p.js'
import { checkTrackerInfohash } from '@tests/shared/tracker.js'
import { expect } from 'chai'
import WebTorrent from 'webtorrent'
import WebSocket from 'ws'

describe('Test tracker', function () {
  let server: PeerTubeServer
  let badMagnet: string
  let goodMagnet: string
  let goodInfohash: string
  let webtorrent: WebTorrent

  before(async function () {
    this.timeout(60000)
    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])

    {
      const { uuid } = await server.videos.upload()
      const video = await server.videos.get({ id: uuid })
      goodMagnet = video.files[0].magnetUri

      const parsed = await magnetUriDecode(goodMagnet)
      goodInfohash = parsed.infoHash

      parsed.infoHash = '010597bb88b1968a5693a4fa8267c592ca65f2e9'

      badMagnet = await magnetUriEncode(parsed)
    }
  })

  beforeEach(() => {
    webtorrent = new WebTorrent()
  })

  afterEach(() => {
    webtorrent.destroy()
  })

  it('Should accept the announce of a known infohash', async function () {
    // The web torrent download below also succeeds through the HTTP web seed, even if the tracker refuses the infohash
    await checkTrackerInfohash(server.url, goodInfohash)
  })

  it('Should succeed with the correct infohash', function (done) {
    const torrent = webtorrent.add(goodMagnet)

    torrent.on('error', done)
    torrent.on('warning', warn => {
      const message = typeof warn === 'string' ? warn : warn.message
      if (message.includes('Unknown infoHash ')) return done(new Error('Error on infohash'))
    })

    torrent.on('done', done)
  })

  it('Should disable the tracker', function (done) {
    this.timeout(20000)

    const errCb = () => done(new Error('Tracker is enabled'))

    killallServers([ server ])
      .then(() => server.run({ tracker: { enabled: false } }))
      .then(() => {
        const torrent = webtorrent.add(goodMagnet)

        torrent.on('error', done)
        torrent.on('warning', warn => {
          const message = typeof warn === 'string' ? warn : warn.message
          if (message.includes('disabled ')) {
            torrent.off('done', errCb)

            return done()
          }
        })

        torrent.on('done', errCb)
      })
  })

  it('Should return an error when adding an incorrect infohash', function (done) {
    this.timeout(20000)

    killallServers([ server ])
      .then(() => server.run())
      .then(() => {
        const torrent = webtorrent.add(badMagnet)

        torrent.on('error', done)
        torrent.on('warning', function onWarn (warn) {
          const message = typeof warn === 'string' ? warn : warn.message
          if (message.includes('Unknown infoHash ')) {
            torrent.off('warning', onWarn)

            return done()
          }
        })

        torrent.on('done', () => done(new Error('No error on infohash')))
      })
  })

  it('Should block the IP after the failed infohash', async function () {
    const statusCode = await new Promise<number>((res, rej) => {
      const ws = new WebSocket('ws://' + server.host + '/tracker/socket')

      ws.on('open', () => {
        ws.close()
        rej(new Error('The tracker accepted the websocket of a blocked IP'))
      })
      ws.on('unexpected-response', (_req, response) => res(response.statusCode))
      ws.on('error', err => rej(err))
    })

    expect(statusCode).to.equal(HttpStatusCode.FORBIDDEN_403)

    await server.servers.waitUntilLog('Blocking IP', 1, false)
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
