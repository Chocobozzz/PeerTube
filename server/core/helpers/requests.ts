import { signAsDraftToRequest } from '@misskey-dev/node-http-message-signatures'
import { redactUrlCredentials } from '@peertube/peertube-core-utils'
import { pipelinePromise } from '@peertube/peertube-node-utils'
import { CONFIG } from '@server/initializers/config.js'
import CacheableLookup from 'cacheable-lookup'
import { createWriteStream } from 'fs'
import { remove } from 'fs-extra/esm'
import got, {
  Got,
  NormalizedOptions,
  OptionsInit,
  OptionsOfBufferResponseBody,
  OptionsOfTextResponseBody,
  OptionsOfUnknownResponseBodyWrapped,
  Request,
  RequestError,
  Response
} from 'got'
import http from 'http'
import { HttpProxyAgent, HttpsProxyAgent } from '../helpers/hpagent.js'
import { ACTIVITY_PUB, BINARY_CONTENT_TYPES, HTTP_AGENT, PEERTUBE_VERSION, REQUEST_TIMEOUTS, WEBSERVER } from '../initializers/constants.js'
import { buildUnicastOnlyLookup, getIPFromURLHostname, isResolvingToUnicastOnly, isUnicastIP } from './dns.js'
import { LeakFreeHttpsAgent } from './https-agent.js'
import { createLogger } from './logger.js'
import { getProxy, isProxyEnabled } from './proxy.js'

const logger = createLogger('request')

export interface PeerTubeRequestError extends Error {
  statusCode?: number

  // Network/TLS error code of the underlying got error (ENOTFOUND, CERT_HAS_EXPIRED...)
  code?: string

  responseBody?: any
  responseHeaders?: any

  requestHeaders?: any
  requestUrl?: any
  requestMethod?: any
}

export type PeerTubeRequestOptions = {
  // Timeout of the entire request, or only until the response headers are received if idleTimeout is set
  timeout?: number

  // Socket inactivity timeout once the response is received, instead of a timeout of the entire request
  idleTimeout?: number

  activityPub?: boolean
  bodyKBLimit?: number // 1MB

  httpSignature?: {
    keyId: string
    key: string
    headers: string[]
  }

  jsonResponse?: boolean

  followRedirect?: boolean

  preventCrossHostRedirect?: boolean

  retryLimit?: number // default 2

  // Support AbortSignal for request cancellation (e.g., on job timeout)
  signal?: AbortSignal
} & Pick<OptionsInit, 'headers' | 'json' | 'method' | 'searchParams'>

// Can be shared with an instance that is not protected against SSRF: sockets are not reused so there is always a DNS lookup
const { agent: agentWithoutKeepAlive } = getProxyAgent({ keepAlive: false })

const unsafeSSRFGot = got.extend({
  ...getProxyAgent(),

  headers: {
    'user-agent': getUserAgent()
  },

  handlers: [
    (options, next) => {
      const bodyKBLimit = options.context?.bodyKBLimit as number
      if (!bodyKBLimit) throw new Error('No KB limit for this request')

      // Always use our own controller to enforce the body limit, combined with the caller signal if any
      const controller = new AbortController()

      options.signal = options.signal
        ? AbortSignal.any([ options.signal, controller.signal ])
        : controller.signal

      const promiseOrStream = next(options)
      const bodyLimit = bodyKBLimit * 1000

      void promiseOrStream.on('downloadProgress', progress => {
        if (progress.transferred > bodyLimit && progress.percent !== 1) {
          const message = `Exceeded the download limit of ${bodyLimit} B`
          const error = new Error(message)
          logger.warn(message)

          if (options.isStream) {
            ;(promiseOrStream as Request).destroy(error)
          } else {
            controller.abort(error)
          }
        }
      })

      return promiseOrStream
    }
  ],

  hooks: {
    beforeRequest: [
      options => {
        const headers = options.headers || {}
        headers['host'] = buildUrl(options.url).host
      },

      async options => {
        const httpSignatureOptions = options.context?.httpSignature as PeerTubeRequestOptions['httpSignature']

        if (httpSignatureOptions) {
          const method = options.method ?? 'GET'
          const path = buildUrl(options.url).pathname

          if (!method || !path) {
            throw new Error(`Cannot sign request without method (${method}) or path (${path}) ${options}`)
          }

          const request = {
            headers: options.headers,
            method,
            url: path
          }

          await signAsDraftToRequest(
            request,
            {
              keyId: httpSignatureOptions.keyId,
              privateKeyPem: httpSignatureOptions.key
            },
            httpSignatureOptions.headers
          )
        }
      }
    ],

    beforeRedirect: [
      (options, response) => {
        if (options.context?.preventCrossHostRedirect !== true) return

        const redirectUrl = buildUrl(options.url)
        if (redirectUrl.host === new URL(response.url).host) return

        throw new Error(`Cannot follow redirection of ${response.url} to another host (${redirectUrl.href})`)
      }
    ],

    beforeRetry: [
      (error: RequestError, retryCount: number) => {
        logger.debug('Retrying request to %s.', error.request.requestUrl, { retryCount, error: buildRequestError(error) })

        // Other idle sockets of the agent may also have been closed by the remote server
        if (error.request.reusedSocket) error.options.agent = agentWithoutKeepAlive
      }
    ]
  }
})

export const peertubeGot: Got = CONFIG.FEDERATION.PREVENT_SSRF
  ? buildSSRFSafeGot(unsafeSSRFGot)
  : unsafeSSRFGot

export function buildSSRFSafeGot (gotInstance: Got, dnsCache = new CacheableLookup()) {
  // Agents keep sockets alive and a reused socket doesn't trigger a DNS lookup
  // So never share agents with an instance that is not protected against SSRF
  const { agent } = getProxyAgent()

  // Node doesn't call the DNS lookup for IP hostnames, they must be checked before the request
  const checkHost = async (options: NormalizedOptions) => {
    const hostname = buildUrl(options.url).hostname

    const ip = getIPFromURLHostname(hostname)
    if (ip) {
      if (!isUnicastIP(ip)) throw new Error(`Cannot request ${hostname}: not a unicast IP`)

      return
    }

    // The proxy resolves the hostname and doesn't use our DNS lookup
    if (isProxyEnabled() && await isResolvingToUnicastOnly(hostname) !== true) {
      throw new Error(`Cannot request ${hostname}: it does not resolve to unicast IPs only`)
    }
  }

  return gotInstance.extend({
    agent,

    dnsLookup: buildUnicastOnlyLookup(dnsCache.lookup.bind(dnsCache)),

    hooks: {
      beforeRequest: [ checkHost ],
      beforeRedirect: [ checkHost ]
    }
  })
}

// ---------------------------------------------------------------------------

export function doRequest (url: string, options: PeerTubeRequestOptions & { preventSSRF?: false } = {}) {
  const gotOptions = buildGotOptions(options) as OptionsOfTextResponseBody

  const gotInstance = options.preventSSRF === false
    ? unsafeSSRFGot
    : peertubeGot

  return gotInstance(url, gotOptions)
    .catch(err => {
      throw buildRequestError(err)
    })
}

export function doJSONRequest<T> (url: string, options: PeerTubeRequestOptions & { preventSSRF?: false } = {}) {
  const gotOptions = buildGotOptions(options)

  const gotInstance = options.preventSSRF === false
    ? unsafeSSRFGot
    : peertubeGot

  return gotInstance<T>(url, { ...gotOptions, responseType: 'json' })
    .catch(err => {
      throw buildRequestError(err)
    })
}

export function doBufferRequest (url: string, options: PeerTubeRequestOptions & { preventSSRF?: false } = {}) {
  const gotOptions = buildGotOptions(options) as OptionsOfBufferResponseBody

  const gotInstance = options.preventSSRF === false
    ? unsafeSSRFGot
    : peertubeGot

  return gotInstance(url, { ...gotOptions, responseType: 'buffer' })
    .catch(err => {
      throw buildRequestError(err)
    })
}

export async function doRequestAndSaveToFile (url: string, destPath: string, options: PeerTubeRequestOptions = {}) {
  const gotOptions = buildGotOptions({ ...options, timeout: options.timeout ?? REQUEST_TIMEOUTS.FILE })

  const outFile = createWriteStream(destPath)

  try {
    await pipelinePromise(
      buildRequestStream(url, gotOptions),
      outFile
    )
  } catch (err) {
    remove(destPath)
      .catch(err => logger.error('Cannot remove %s after request failure.', destPath, { err }))

    throw buildRequestError(err)
  }
}

export function generateRequestStream (url: string, options: PeerTubeRequestOptions = {}) {
  const gotOptions = buildGotOptions({ ...options, timeout: options.timeout ?? REQUEST_TIMEOUTS.DEFAULT })

  return buildRequestStream(url, gotOptions)
}

export function getProxyAgent (options: {
  keepAlive?: boolean // default true
} = {}) {
  const { keepAlive = true } = options

  if (!isProxyEnabled()) {
    const agentOptions = keepAlive
      ? {
        keepAlive,
        maxFreeSockets: HTTP_AGENT.MAX_FREE_SOCKETS_PER_HOST,
        // Destroys idle sockets, but Node.js also applies it to connecting sockets
        // So it conflicts with the `socket` timeout of got: don't use this agent with `idleTimeout`
        timeout: HTTP_AGENT.FREE_SOCKET_TIMEOUT
      }
      : { keepAlive }

    return {
      agent: {
        http: new http.Agent(agentOptions),
        https: new LeakFreeHttpsAgent(agentOptions)
      }
    }
  }

  const proxy = getProxy()

  logger.info('Using proxy %s.', redactUrlCredentials(proxy))

  const proxyAgentOptions = {
    keepAlive,
    keepAliveMsecs: 1000,
    maxSockets: 256,
    maxFreeSockets: 256,
    scheduling: 'lifo' as 'lifo',
    proxy
  }

  return {
    agent: {
      http: new HttpProxyAgent(proxyAgentOptions),
      https: new HttpsProxyAgent(proxyAgentOptions)
    }
  }
}

export function isBinaryResponse (result: Response<any>) {
  return BINARY_CONTENT_TYPES.has(result.headers['content-type'])
}

export function buildRequestError (error: RequestError) {
  if (!error.response && !error.options) return error

  const newError: PeerTubeRequestError = new Error(error.message)
  newError.name = error.name
  newError.stack = error.stack
  newError.code = error.code

  if (error.response) {
    newError.responseBody = error.response.body
    newError.responseHeaders = error.response.headers
    newError.statusCode = error.response.statusCode
  }

  if (error.options) {
    newError.requestHeaders = redactSensitiveHeaders(error.options.headers)
    newError.requestUrl = error.options.url
    newError.requestMethod = error.options.method
  }

  return newError
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function getUserAgent () {
  return `PeerTube/${PEERTUBE_VERSION} (+${WEBSERVER.URL})`
}

function buildRequestStream (url: string, gotOptions: OptionsOfUnknownResponseBodyWrapped) {
  // got doesn't retry streams, so don't take the risk of reusing an idle socket closed by the remote server
  return peertubeGot.stream(url, { ...gotOptions, agent: agentWithoutKeepAlive })
}

const STALE_SOCKET_ERROR_CODES = new Set([ 'ECONNRESET', 'EPIPE' ])

const SENSITIVE_REQUEST_HEADERS = new Set([ 'authorization', 'proxy-authorization', 'cookie' ])

function redactSensitiveHeaders (headers: Record<string, unknown>) {
  if (!headers) return headers

  const result: Record<string, unknown> = {}

  for (const [ key, value ] of Object.entries(headers)) {
    result[key] = SENSITIVE_REQUEST_HEADERS.has(key.toLowerCase())
      ? 'REDACTED'
      : value
  }

  return result
}

function buildGotOptions (options: PeerTubeRequestOptions): OptionsOfUnknownResponseBodyWrapped {
  const { activityPub, bodyKBLimit = 3000 } = options

  const context = { bodyKBLimit, httpSignature: options.httpSignature, preventCrossHostRedirect: options.preventCrossHostRedirect }

  let headers = options.headers || {}

  if (!headers.date) {
    headers = { ...headers, date: new Date().toUTCString() }
  }

  if (activityPub && !headers.accept) {
    headers = { ...headers, accept: ACTIVITY_PUB.ACCEPT_HEADER }
  }

  const timeout = options.timeout ?? REQUEST_TIMEOUTS.DEFAULT

  return {
    method: options.method,
    dnsCache: true,
    resolveBodyOnly: false,
    timeout: options.idleTimeout
      ? {
        lookup: timeout,
        connect: timeout,
        secureConnect: timeout,
        send: timeout,
        response: timeout,
        socket: options.idleTimeout
      }
      : { request: timeout },
    json: options.json,
    searchParams: options.searchParams,
    followRedirect: options.followRedirect,
    signal: options.signal,
    retry: {
      limit: options.retryLimit ?? 2,
      // Ensure `calculateDelay` is always called
      enforceRetryRules: false,
      calculateDelay: ({ attemptCount, error, computedValue }) => {
        // The remote server probably closed the idle socket while we were reusing it
        // got doesn't retry POST requests by default, but we don't want to consider this server as unavailable
        if (attemptCount === 1 && error.request?.reusedSocket && STALE_SOCKET_ERROR_CODES.has(error.code)) return 1

        return computedValue
      }
    },
    headers,
    context
  }
}

function buildUrl (url: string | URL) {
  if (typeof url === 'string') {
    return new URL(url)
  }

  return url
}
