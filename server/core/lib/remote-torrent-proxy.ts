import { HttpStatusCode, HttpStatusCodeType } from '@peertube/peertube-models'
import { isUrlValid } from '@server/helpers/custom-validators/urls.js'
import { createLogger } from '@server/helpers/logger.js'
import { doBufferRequest } from '@server/helpers/requests.js'
import { LRU_CACHE, WEBSERVER } from '@server/initializers/constants.js'
import bencode from 'bencode'
import { create as createContentDisposition } from 'content-disposition'
import express from 'express'
import { LRUCache } from 'lru-cache'

const logger = createLogger('download')

type FetchResult = { body: Uint8Array, status?: never } | { status: HttpStatusCodeType, body?: never }

// Anonymous users request these torrents: don't fetch them from the remote server on every request
const torrentsCache = new LRUCache<string, FetchResult>({
  max: 10_000,
  maxSize: LRU_CACHE.REMOTE_TORRENTS.MAX_BYTES,
  sizeCalculation: result => result.body?.byteLength || 1,
  ttl: LRU_CACHE.REMOTE_TORRENTS.TTL
})

const pendingFetches = new Map<string, Promise<FetchResult>>()

// Never pipe the remote response to our response: the remote server must not control our status code and headers
export async function proxifyRemoteTorrent (options: {
  res: express.Response
  remoteUrl: string
  downloadFilename: string
}) {
  const { res, remoteUrl, downloadFilename } = options

  if (!remoteUrl || !isUrlValid(remoteUrl)) return res.sendStatus(HttpStatusCode.NOT_FOUND_404)

  if (new URL(remoteUrl).host === WEBSERVER.HOST) return res.sendStatus(HttpStatusCode.NOT_FOUND_404)

  const { body, status } = await getRemoteTorrent(remoteUrl)
  if (status) return res.sendStatus(status)

  res.status(HttpStatusCode.OK_200)
  res.setHeader('Content-Type', 'application/x-bittorrent')
  res.setHeader('Content-Disposition', createContentDisposition(downloadFilename))
  res.setHeader('X-Content-Type-Options', 'nosniff')

  return res.end(body)
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function getRemoteTorrent (remoteUrl: string): Promise<FetchResult> {
  const cached = torrentsCache.get(remoteUrl)
  if (cached) return Promise.resolve(cached)

  let pending = pendingFetches.get(remoteUrl)

  if (pending === undefined) {
    pending = fetchRemoteTorrent(remoteUrl)
      .then(result => {
        torrentsCache.set(remoteUrl, result, result.status ? { ttl: LRU_CACHE.REMOTE_TORRENTS.FAILURE_TTL } : undefined)

        return result
      })
      .finally(() => pendingFetches.delete(remoteUrl))

    pendingFetches.set(remoteUrl, pending)
  }

  return pending
}

async function fetchRemoteTorrent (remoteUrl: string): Promise<FetchResult> {
  let body: Uint8Array

  try {
    // Throws on non 2xx responses
    const result = await doBufferRequest(remoteUrl, { preventCrossHostRedirect: true, retryLimit: 0 })

    body = result.body
  } catch (err) {
    logger.info(`Cannot proxify remote torrent ${remoteUrl}`, { err })

    return {
      status: err.statusCode === HttpStatusCode.NOT_FOUND_404
        ? HttpStatusCode.NOT_FOUND_404
        : HttpStatusCode.BAD_GATEWAY_502
    }
  }

  if (!isTorrentContent(body)) {
    logger.info(`Remote torrent ${remoteUrl} is not a valid torrent file`)

    return { status: HttpStatusCode.BAD_GATEWAY_502 }
  }

  return { body }
}

function isTorrentContent (body: Uint8Array) {
  try {
    const decoded = bencode.decode(body)

    return !!decoded && typeof decoded === 'object' && !!decoded.info && typeof decoded.info === 'object'
  } catch {
    return false
  }
}
