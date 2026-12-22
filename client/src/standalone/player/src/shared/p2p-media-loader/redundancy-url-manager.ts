import { logger } from '@root-helpers/logger'
import type { ByteRange, DownloadSource } from 'p2p-media-loader-core'

// Load the first segments from the origin, so a broken redundancy cannot delay the playback start
const ORIGIN_ONLY_SEGMENTS = 3

type SegmentId = { url: string, byteRange?: ByteRange }

class RedundancyUrlManager {
  // Redundancy URL used by the last request of a segment
  private redundancyUrls = new Map<string, string>()

  // Segments that failed on a redundancy: their next request must use the origin, instead of another (possibly broken) redundancy
  private originRetries = new Map<string, SegmentId>()

  private loadedSegments = 0

  constructor (private baseUrls: string[] = []) {
    // empty
  }

  onSegmentError (segment: SegmentId) {
    const key = getSegmentKey(segment)

    const redundancyUrl = this.redundancyUrls.get(key)
    if (!redundancyUrl) return

    this.redundancyUrls.delete(key)
    this.originRetries.set(key, segment)

    const oldLength = this.baseUrls.length
    this.baseUrls = this.baseUrls.filter(u => !isServedBy(redundancyUrl, u))

    if (oldLength !== this.baseUrls.length) {
      logger.info(`Removed redundancy of segment URL ${redundancyUrl}.`)
    }
  }

  onSegmentSuccess (segment: SegmentId, downloadSource: DownloadSource) {
    const key = getSegmentKey(segment)

    this.redundancyUrls.delete(key)
    this.originRetries.delete(key)

    if (downloadSource === 'http') this.loadedSegments++
  }

  // hls.js doesn't give us the byte range of the segment that failed, so check all the segments of the file
  isWaitingOriginRetry (url: string) {
    return Array.from(this.originRetries.values()).some(s => s.url === url)
  }

  buildUrl (segment: SegmentId, requestByteRange?: { start: number }) {
    const key = getSegmentKey(segment)

    const previousRedundancyUrl = this.redundancyUrls.get(key)
    this.redundancyUrls.delete(key)

    if (this.originRetries.delete(key)) return segment.url

    // p2p-media-loader kept the first bytes of an aborted request: get the next ones from the same server
    // To be sure which server sent invalid bytes if the segment validation fails
    if (requestByteRange && requestByteRange.start > (segment.byteRange?.start ?? 0)) {
      if (!previousRedundancyUrl || !this.baseUrls.some(u => isServedBy(previousRedundancyUrl, u))) return segment.url

      this.redundancyUrls.set(key, previousRedundancyUrl)
      return previousRedundancyUrl
    }

    if (this.baseUrls.length === 0) return segment.url
    if (this.loadedSegments < ORIGIN_ONLY_SEGMENTS) return segment.url

    const max = this.baseUrls.length + 1
    const i = this.getRandomInt(max)

    if (i === max - 1) return segment.url

    const newUrl = removeTrailingSlash(this.baseUrls[i]) + '/' + getFilename(segment.url)
    this.redundancyUrls.set(key, newUrl)

    return newUrl
  }

  countBaseUrls () {
    return this.baseUrls.length
  }

  private getRandomInt (max: number) {
    return Math.floor(Math.random() * Math.floor(max))
  }
}

// ---------------------------------------------------------------------------

export {
  RedundancyUrlManager
}

// ---------------------------------------------------------------------------

function getSegmentKey ({ url, byteRange }: SegmentId) {
  if (!byteRange) return url

  return `${url}|${byteRange.start}-${byteRange.end}`
}

function getFilename (url: string) {
  return url.split('/').pop()
}

function isServedBy (redundancyUrl: string, baseUrl: string) {
  return redundancyUrl === removeTrailingSlash(baseUrl) + '/' + getFilename(redundancyUrl)
}

function removeTrailingSlash (url: string) {
  return url.endsWith('/') ? url.slice(0, -1) : url
}
