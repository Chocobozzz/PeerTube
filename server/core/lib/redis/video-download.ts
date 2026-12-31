import { STATS_LIFETIME } from '../../initializers/constants.js'
import { setValueIfNotExists } from './redis-client.js'

// Returns false if this IP already downloaded this video recently
export function markLocalVideoDownloadOfIp (ip: string, videoUUID: string) {
  return setValueIfNotExists(generateIpDownloadKey(ip, videoUUID), '1', STATS_LIFETIME.DOWNLOADS)
}

export function generateIpDownloadKey (ip: string, videoUUID: string) {
  return `downloads-${videoUUID}-${ip}`
}
