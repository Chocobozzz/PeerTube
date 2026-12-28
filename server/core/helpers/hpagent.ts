// Copy of un-maintained hpagent package with https://github.com/delvedor/hpagent/pull/114 fix

import http from 'http'
import https from 'https'
import { Duplex } from 'stream'
import { URL } from 'url'

type Options = {
  keepAlive: boolean
  keepAliveMsecs: number
  maxSockets: number
  maxFreeSockets: number
  scheduling: 'lifo'
  proxy: string
}

type ConnectionCallback = (err: Error, socket: Duplex) => void

export class HttpProxyAgent extends http.Agent {
  // JS private field: not serialized when an error that references the agent is logged
  readonly #proxy: URL
  private readonly keepAlive: boolean

  constructor (options: Options) {
    const { proxy, ...opts } = options

    super(opts)

    this.keepAlive = options.keepAlive
    this.#proxy = new URL(proxy)
  }

  createConnection (options: http.ClientRequestArgs, callback?: ConnectionCallback): undefined {
    connectToProxy({ proxy: this.#proxy, keepAlive: this.keepAlive, options, callback, onConnect: socket => socket })
  }
}

export class HttpsProxyAgent extends https.Agent {
  // JS private field: not serialized when an error that references the agent is logged
  readonly #proxy: URL
  private readonly keepAlive: boolean

  constructor (options: Options) {
    const { proxy, ...opts } = options

    super(opts)

    this.keepAlive = options.keepAlive
    this.#proxy = new URL(proxy)
  }

  createConnection (options: https.RequestOptions, callback?: ConnectionCallback): undefined {
    connectToProxy({
      proxy: this.#proxy,
      keepAlive: this.keepAlive,
      options,
      callback,

      // FIXME: typings doesn't include createConnection type in HTTP agent
      // oxlint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-expect-error
      onConnect: socket => super.createConnection({ ...options, socket })
    })
  }
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function connectToProxy (config: {
  proxy: URL
  keepAlive: boolean
  options: http.ClientRequestArgs
  callback: ConnectionCallback
  onConnect: (socket: Duplex) => Duplex
}) {
  const { proxy, keepAlive, options, callback, onConnect } = config

  const requestOptions = {
    method: 'CONNECT',
    host: proxy.hostname,
    port: proxy.port,
    path: `${options.host}:${options.port}`,
    setHost: false,
    headers: { connection: keepAlive ? 'keep-alive' : 'close', host: `${options.host}:${options.port}` },
    agent: false,
    timeout: options.timeout || 0,
    servername: undefined as string
  }

  if (proxy.username || proxy.password) {
    const base64 = Buffer.from(
      `${decodeURIComponent(proxy.username || '')}:${decodeURIComponent(proxy.password || '')}`
    ).toString('base64')

    requestOptions.headers['proxy-authorization'] = `Basic ${base64}`
  }

  // Necessary for the TLS check with the proxy to succeed.
  if (proxy.protocol === 'https:') {
    requestOptions.servername = proxy.hostname
  }

  const request = (proxy.protocol === 'http:' ? http : https).request(requestOptions)
  request.once('connect', (response, socket) => {
    request.removeAllListeners()
    socket.removeAllListeners()

    if (response.statusCode !== 200) {
      socket.destroy()
      callback(new Error(`Bad response: ${response.statusCode}`), null)
      return
    }

    try {
      callback(null, onConnect(socket))
    } catch (err) {
      socket.destroy()
      callback(err, null)
    }
  })

  request.once('timeout', () => {
    request.destroy(new Error('Proxy timeout'))
  })

  request.once('error', err => {
    request.removeAllListeners()
    callback(err, null)
  })

  request.end()
}
