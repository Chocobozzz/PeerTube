import { Server as TrackerServer } from '@peertube/bittorrent-tracker-server'
import express from 'express'
import { createServer } from 'http'
import { LRUCache } from 'lru-cache'
import proxyAddr from 'proxy-addr'
import { WebSocketServer } from 'ws'
import { createLogger } from '../helpers/logger.js'
import { CONFIG } from '../initializers/config.js'
import { LRU_CACHE, TRACKER_RATE_LIMITS } from '../initializers/constants.js'
import { isSecondaryProcess } from '../initializers/process-role.js'
import { VideoInfohashModel } from '../models/video/video-infohash.js'

const logger = createLogger()

export const trackerRouter = express.Router()

const blockedIPs = new LRUCache<string, boolean>({
  max: LRU_CACHE.TRACKER_IPS.MAX_SIZE,
  ttl: TRACKER_RATE_LIMITS.BLOCK_IP_LIFETIME
})

let peersIps = {}
let peersIpInfoHash = {}
runPeersChecker()

const trackerServer = new TrackerServer({
  http: false,
  udp: false,
  ws: false,
  filter: async function (infohashHex: string, params, cb) {
    if (CONFIG.TRACKER.ENABLED === false) {
      return cb(new Error('Tracker is disabled on this instance.'))
    }

    const ip = params.type === 'ws'
      ? params.ip
      : params.httpReq.ip

    const key = ip + '-' + infohashHex

    peersIps[ip] = peersIps[ip] ? peersIps[ip] + 1 : 1
    peersIpInfoHash[key] = peersIpInfoHash[key] ? peersIpInfoHash[key] + 1 : 1

    if (CONFIG.TRACKER.REJECT_TOO_MANY_ANNOUNCES && peersIpInfoHash[key] > TRACKER_RATE_LIMITS.ANNOUNCES_PER_IP_PER_INFOHASH) {
      return cb(new Error(`Too many requests (${peersIpInfoHash[key]} of ip ${ip} for torrent ${infohashHex}`))
    }

    try {
      if (CONFIG.TRACKER.PRIVATE === false) return cb()

      const infohashExists = await VideoInfohashModel.doesInfohashExistCached(infohashHex)
      if (infohashExists === true) return cb()

      cb(new Error(`Unknown infoHash ${infohashHex} requested by ip ${ip}`))

      // Close socket connection and block IP for a few time
      if (params.type === 'ws') {
        blockedIPs.set(ip, true)

        // setTimeout to wait filter response
        setTimeout(() => params.socket.close(), 0)
      }
    } catch (err) {
      logger.error('Error in tracker filter.', { err })
      return cb(err)
    }
  }
})

if (CONFIG.TRACKER.ENABLED !== false) {
  trackerServer.on('error', function (err) {
    logger.error('Error in tracker.', { err })
  })

  trackerServer.on('warning', function (err) {
    const message = err.message || ''

    if (CONFIG.LOG.LOG_TRACKER_UNKNOWN_INFOHASH === false && message.includes('Unknown infoHash')) {
      return
    }

    // The peer closed its websocket while we were processing its request
    if (message.startsWith('WebSocket is not open')) {
      logger.debug('Cannot reply to a closing websocket in tracker.', { err })
      return
    }

    logger.warn('Warning in tracker.', { err })
  })
}

const onHttpRequest = trackerServer.onHttpRequest.bind(trackerServer)
trackerRouter.get('/tracker/announce', (req, res) => onHttpRequest(req, res, { action: 'announce' }))
trackerRouter.get('/tracker/scrape', (req, res) => onHttpRequest(req, res, { action: 'scrape' }))

export function createWebsocketTrackerServer (app: express.Application) {
  const server = createServer(app)
  const wss = new WebSocketServer({ noServer: true })

  wss.on('connection', function (ws, req) {
    ws['ip'] = proxyAddr(req, CONFIG.TRUST_PROXY)

    trackerServer.onWebSocketConnection(ws)
  })

  server.on('upgrade', (request: express.Request, socket, head) => {
    if (request.url === '/tracker/socket') {
      // The tracker keeps the peers of a swarm in the memory of the primary: a secondary would run another swarm
      if (isSecondaryProcess()) {
        socket.write('HTTP/1.1 421 Misdirected Request\r\n\r\n')
        socket.destroy()
        return
      }

      const ip = proxyAddr(request, CONFIG.TRUST_PROXY)

      if (blockedIPs.has(ip)) {
        logger.debug('Blocking IP %s from tracker.', ip)

        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
        socket.destroy()
        return
      }

      return wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request))
    }

    // Don't destroy socket, we have Socket.IO too
  })

  return { server, trackerServer }
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function runPeersChecker () {
  setInterval(() => {
    logger.debug('Checking peers.')

    for (const ip of Object.keys(peersIpInfoHash)) {
      if (peersIps[ip] > TRACKER_RATE_LIMITS.ANNOUNCES_PER_IP) {
        logger.warn('Peer %s made abnormal requests (%d).', ip, peersIps[ip])
      }
    }

    peersIpInfoHash = {}
    peersIps = {}
  }, TRACKER_RATE_LIMITS.INTERVAL)
}
