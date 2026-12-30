import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { PlayerPage } from '../po/player.po'
import { go, prepareWebBrowser, waitServerUp } from '../utils'

// A redundancy mirror run by another instance, that proxies the segments of our server
class FakeMirror {
  requests = 0
  corrupt = false
  missing = false

  private server: Server

  constructor (private readonly originBaseUrl: string) {
  }

  async start () {
    this.server = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Headers', '*')
      res.setHeader('Access-Control-Expose-Headers', '*')

      if (req.method === 'OPTIONS') return res.end()

      this.requests++

      // The remote instance removed its copy of the video
      if (this.missing) {
        res.writeHead(404)
        res.end()
        return
      }

      this.proxy(basename(new URL(req.url, 'http://localhost').pathname), req.headers.range)
        .then(({ status, headers, body }) => {
          res.writeHead(status, headers)
          res.end(body)
        })
        .catch(err => {
          console.error('Fake mirror cannot proxy segment', err)

          res.writeHead(500)
          res.end()
        })
    })

    await new Promise<void>(res => this.server.listen(0, '127.0.0.1', () => res()))
  }

  stop () {
    return new Promise<void>(res => this.server.close(() => res()))
  }

  // The player removes a mirror after its first error: use multiple base URLs to simulate multiple mirrors
  getBaseUrls (count: number) {
    const port = (this.server.address() as AddressInfo).port

    return Array.from({ length: count }, (_, i) => `http://127.0.0.1:${port}/redundancy-${i}/hls`)
  }

  private async proxy (filename: string, range: string) {
    const upstream = await fetch(this.originBaseUrl + '/' + filename, { headers: range ? { Range: range } : {} })
    const body = Buffer.from(await upstream.arrayBuffer())

    // Keep the size, so only the content is invalid
    if (this.corrupt) {
      for (let i = Math.floor(body.length / 2); i < Math.min(body.length, Math.floor(body.length / 2) + 1000); i++) {
        body[i] ^= 0xff
      }
    }

    const headers: Record<string, string> = { 'Content-Length': body.length + '' }
    for (const name of [ 'content-type', 'content-range', 'accept-ranges' ]) {
      const value = upstream.headers.get(name)
      if (value) headers[name] = value
    }

    return { status: upstream.status, headers, body }
  }
}

describe('Player segment validation', () => {
  let playerPage: PlayerPage
  let mirror: FakeMirror

  let videoUUID: string
  let videoJSON: any

  async function getAccessToken () {
    const baseUrl = browser.options.baseUrl

    const client = await fetch(baseUrl + '/api/v1/oauth-clients/local').then(r => r.json())

    const res = await fetch(baseUrl + '/api/v1/users/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: client.client_id,
        client_secret: client.client_secret,
        grant_type: 'password',
        username: 'root',
        password: 'test' + baseUrl.slice(-1)
      })
    })

    if (res.status !== 200) throw new Error(`Cannot login: ${res.status} ${await res.text()}`)

    return (await res.json()).access_token as string
  }

  // The player only uses our server for the first segments, and then picks randomly between our server and the mirror
  // So we need many segments: 30 segments of 4 seconds (PeerTube keeps the keyframe interval of the input)
  async function uploadVideo (accessToken: string) {
    const baseUrl = browser.options.baseUrl
    const headers = { Authorization: 'Bearer ' + accessToken }

    const dir = mkdtempSync(join(tmpdir(), 'peertube-e2e-'))
    const videoPath = join(dir, 'segment-validation.mp4')

    try {
      execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x240:rate=25',
        '-t',
        '120',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-g',
        '50',
        '-pix_fmt',
        'yuv420p',
        videoPath
      ])

      const me = await fetch(baseUrl + '/api/v1/users/me', { headers }).then(r => r.json())

      const body = new FormData()
      body.set('name', 'segment validation video')
      body.set('channelId', me.videoChannels[0].id + '')
      body.set('privacy', '1')
      body.set('videofile', new Blob([ readFileSync(videoPath) ], { type: 'video/mp4' }), 'segment-validation.mp4')

      const res = await fetch(baseUrl + '/api/v1/videos/upload', { method: 'POST', headers, body })
      if (res.status !== 200) throw new Error(`Cannot upload video: ${res.status} ${await res.text()}`)

      return (await res.json()).video.uuid as string
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  async function waitHLSTranscoding (uuid: string) {
    let video: any

    await browser.waitUntil(async () => {
      video = await fetch(browser.options.baseUrl + '/api/v1/videos/' + uuid).then(r => r.json())

      const playlist = video.streamingPlaylists?.[0]
      if (video.state.id !== 1 || playlist?.files?.length !== 2) return false // 144p and 240p

      const [ masterRes, sha256Res ] = await Promise.all([ fetch(playlist.playlistUrl), fetch(playlist.segmentsSha256Url) ])
      if (!masterRes.ok || !sha256Res.ok) return false

      const master = await masterRes.text()
      const sha256 = await sha256Res.json()

      return master.split('#EXT-X-STREAM-INF').length - 1 === 2 && Object.keys(sha256).length === 2
    }, { timeout: 120000, interval: 1000, timeoutMsg: 'HLS transcoding did not finish' })

    return video
  }

  // Make the player use our fake mirror, as if remote instances duplicated the video
  async function mockVideoWithMirror (mirrorsCount = 1) {
    // Use a full URL: wdio cannot convert a glob to a BiDi URL pattern, and would intercept all requests
    const mock = await browser.mock(`${browser.options.baseUrl}/api/v1/videos/${videoUUID}`, { method: 'get' })

    const video = structuredClone(videoJSON)
    video.streamingPlaylists[0].redundancies = mirror.getBaseUrls(mirrorsCount).map(baseUrl => ({ baseUrl }))

    mock.respond(JSON.stringify(video), { headers: { 'content-type': 'application/json; charset=utf-8' } })

    return mock
  }

  // The player logs an error for each failed HTTP segment download, with the p2p-media-loader error type
  // It also logs the errors received by hls.js
  async function recordSegmentErrors () {
    return browser.addInitScript(() => {
      const errors: string[] = []
      ;(window as any).segmentErrors = errors

      const hlsErrors: string[] = []
      ;(window as any).hlsErrors = hlsErrors

      const consoleError = console.error.bind(console)
      const consoleWarn = console.warn.bind(console)

      const recordHLSError = (message: any) => {
        if (typeof message === 'string' && message.startsWith('HLS.js error')) hlsErrors.push(message)
      }

      console.warn = (...args: any[]) => {
        recordHLSError(args[0])

        consoleWarn(...args)
      }

      console.error = (...args: any[]) => {
        if (typeof args[0] === 'string' && /^Segment .+ error\.$/.test(args[0])) {
          errors.push(args[1]?.error?.type ?? 'unknown')
        }

        recordHLSError(args[0])

        consoleError(...args)
      }
    })
  }

  function getSegmentErrors () {
    return browser.execute(() => (window as any).segmentErrors as string[])
  }

  function getHLSErrors () {
    return browser.execute(() => (window as any).hlsErrors as string[])
  }

  function selectHighestResolution () {
    return browser.execute(() => {
      const player = (window as any).videojsPlayer
      const [ highest ] = player.peertubeResolutions().getResolutions()

      player.peertubeResolutions().select({ id: highest.id, fireCallback: true })

      return highest.height as number
    })
  }

  // hls.js goes back to the automatic resolution if it doesn't retry a segment
  function getManualResolution () {
    return browser.execute(() => {
      const hlsjs = (window as any).videojsPlayer.p2pMediaLoader().getHLSJS()

      return hlsjs.levels[hlsjs.manualLevel]?.height as number
    })
  }

  async function playEmbed () {
    await go(`/videos/embed/${videoUUID}?muted=1&warningTitle=0&peertubeLink=0`)
    await playerPage.playVideo()
  }

  async function playUntilFullyBuffered () {
    await playEmbed()

    await browser.waitUntil(() => {
      return browser.execute(() => {
        const video = document.querySelector('video')
        if (!video?.duration || video.buffered.length === 0) return false

        return video.buffered.end(video.buffered.length - 1) >= video.duration - 0.5
      })
    }, { timeout: 90000, interval: 1000, timeoutMsg: 'Video was not fully buffered' })

    expect(await $('.video-js.vjs-error').isExisting()).toBe(false)
  }

  before(async function () {
    this.timeout(240000)

    await waitServerUp()

    videoUUID = await uploadVideo(await getAccessToken())
    videoJSON = await waitHLSTranscoding(videoUUID)

    mirror = new FakeMirror(dirname(videoJSON.streamingPlaylists[0].playlistUrl))
    await mirror.start()
  })

  beforeEach(async () => {
    playerPage = new PlayerPage()

    mirror.requests = 0
    mirror.corrupt = false
    mirror.missing = false

    await prepareWebBrowser()
  })

  it('Should play the video if the master playlist could not be loaded the first time', async function () {
    this.timeout(120000)

    const mock = await browser.mock(videoJSON.streamingPlaylists[0].playlistUrl, { method: 'get' })
    mock.respondOnce('Not found', { statusCode: 404, headers: { 'access-control-allow-origin': '*' } })

    try {
      await playEmbed()
      await browser.waitUntil(() => mock.calls.length !== 0, { timeout: 10000, timeoutMsg: 'Master playlist was not requested' })
    } finally {
      // The next requests must not be intercepted
      await mock.restore()
    }

    await browser.waitUntil(async () => {
      return (await playerPage.getWatchVideoPlayerCurrentTime()) >= 2
    }, { timeout: 30000, timeoutMsg: 'Video did not play after the master playlist error' })

    // The player did not fall back to the web video file
    expect(await browser.execute(() => document.querySelector('video').src)).toMatch(/^blob:/)
  })

  it('Should load valid segments from a redundancy mirror', async function () {
    this.timeout(120000)

    const mock = await mockVideoWithMirror()
    const initScript = await recordSegmentErrors()

    try {
      await playUntilFullyBuffered()

      expect(mirror.requests).toBeGreaterThan(0)
      expect(await getSegmentErrors()).toEqual([])
    } finally {
      await initScript.remove()
      await mock.restore()
    }
  })

  it('Should reject invalid segments of a redundancy mirror and load them from the origin', async function () {
    this.timeout(120000)

    mirror.corrupt = true

    const mock = await mockVideoWithMirror()
    const initScript = await recordSegmentErrors()

    try {
      await playUntilFullyBuffered()

      expect(mirror.requests).toBeGreaterThan(0)

      const errors = await getSegmentErrors()
      expect(errors.length).toBeGreaterThan(0)
      expect(errors.every(e => e === 'http-segment-validation-failed')).toBe(true)
    } finally {
      await initScript.remove()
      await mock.restore()
    }
  })

  it('Should load segments from the origin and keep the resolution if they do not exist anymore on redundancy mirrors', async function () {
    this.timeout(120000)

    mirror.missing = true

    const mock = await mockVideoWithMirror(20)
    const initScript = await recordSegmentErrors()

    try {
      await playEmbed()
      expect(await selectHighestResolution()).toBe(240)

      // Seek to segments that are not prefetched yet, so the errors are sent to hls.js
      for (const position of [ 110, 90, 70, 50, 30 ]) {
        await browser.execute(position => {
          document.querySelector('video').currentTime = position
        }, position)

        await browser.waitUntil(() => {
          return browser.execute(position => {
            const video = document.querySelector('video')

            return !video.seeking && video.currentTime > position
          }, position)
        }, { timeout: 20000, interval: 200, timeoutMsg: `Playback did not resume after a seek to ${position} seconds` })
      }

      expect(mirror.requests).toBeGreaterThan(0)

      const segmentErrors = await getSegmentErrors()
      expect(segmentErrors.length).toBeGreaterThan(0)
      expect(segmentErrors.every(e => e === 'http-error')).toBe(true)

      const hlsErrors = await getHLSErrors()
      expect(hlsErrors.length).toBeGreaterThan(0)
      expect(hlsErrors.filter(e => e.includes('fatal: true'))).toEqual([])

      expect(await getManualResolution()).toBe(240)
    } finally {
      await initScript.remove()
      await mock.restore()
    }
  })

  after(async () => {
    if (mirror) await mirror.stop()
  })
})
