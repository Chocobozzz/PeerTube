import { buildUUID } from '@peertube/peertube-node-utils'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { REMOTE_DOWNLOADS, REMOTE_VIEWS, STATS_LIFETIME, VIEW_LIFETIME } from '@server/initializers/constants.js'
import { sendDownload } from '@server/lib/activitypub/send/send-download.js'
import { sendView } from '@server/lib/activitypub/send/send-view.js'
import { getCachedVideoDuration } from '@server/lib/video.js'
import { getServerActor } from '@server/models/application/application.js'
import { MVideo, MVideoImmutable } from '@server/types/models/index.js'
import { LRUCache } from 'lru-cache'
import { Redis } from '../../redis/index.js'

const logger = createLogger('views')

export class VideoCounters {
  /**
   * Keep a local cache of views and downloads in front of Redis for better performance
   */

  private readonly viewsCache = new LRUCache<string, boolean>({
    max: 10_000,
    ttl: VIEW_LIFETIME.VIEW
  })

  private readonly localDownloadsCache = new LRUCache<string, boolean>({
    max: 10_000,
    ttl: STATS_LIFETIME.DOWNLOADS
  })

  // Only contains views and downloads already known by Redis, as the inbox of another process may have received them
  private readonly remoteViewsCache = new LRUCache<string, boolean>({
    max: 50_000,
    ttl: REMOTE_VIEWS.DEDUPLICATION_LIFETIME
  })

  // Remote instances are trusted to report downloads of our videos, so guard against duplicated/flooded activities
  private readonly remoteDownloadsCache = new LRUCache<string, boolean>({
    max: 50_000,
    ttl: REMOTE_DOWNLOADS.DEDUPLICATION_LIFETIME
  })

  // ---------------------------------------------------------------------------
  // Views
  // ---------------------------------------------------------------------------

  async addLocalView (options: {
    video: MVideoImmutable
    sessionId: string
    watchTime: number
  }) {
    const { video, sessionId, watchTime } = options

    logger.debug('Adding local view to video %s.', video.uuid, { watchTime })

    if (!await this.hasEnoughWatchTime(video, watchTime)) return false

    const viewExists = await this.doesVideoSessionIdViewExist(sessionId, video.uuid)
    if (viewExists) return false

    await this.setSessionIdVideoView(sessionId, video.uuid)

    await this.addView(video)

    await sendView({ byActor: await getServerActor(), video, viewerIdentifier: buildUUID() })

    return true
  }

  async addRemoteView (options: {
    video: MVideo
    viewerId: string | null
  }) {
    const { video, viewerId } = options

    logger.debug('Adding remote view to video %s.', video.uuid, { viewerId })

    if (viewerId) {
      const isNew = !this.remoteViewsCache.has(viewerId) && await Redis.Instance.markRemoteViewAsProcessed(viewerId)
      this.remoteViewsCache.set(viewerId, true)

      if (!isNew) {
        logger.debug('Ignoring already processed remote view %s.', viewerId)

        return false
      }
    }

    await this.addView(video)

    return true
  }

  // ---------------------------------------------------------------------------

  private async addView (video: MVideoImmutable) {
    const promises: Promise<any>[] = []

    if (video.isLocal()) {
      promises.push(Redis.Instance.incrementLocalVideoStatCounter('views', video.id))
    }

    promises.push(Redis.Instance.incrementVideoStatCounter('views', video.id))

    await Promise.all(promises)
  }

  private async hasEnoughWatchTime (video: MVideoImmutable, watchTime: number) {
    const { duration, isLive } = await getCachedVideoDuration(video.id)

    const countViewAfterSeconds = CONFIG.VIEWS.VIDEOS.COUNT_VIEW_AFTER / 1000 // Config is in ms
    if (isLive || duration >= countViewAfterSeconds) return watchTime >= countViewAfterSeconds

    // Check more than 50% of the video is watched
    return duration / watchTime < 2
  }

  private doesVideoSessionIdViewExist (sessionId: string, videoUUID: string) {
    const key = Redis.Instance.generateSessionIdViewKey(sessionId, videoUUID)
    const value = this.viewsCache.has(key)
    if (value === true) return Promise.resolve(true)

    return Redis.Instance.doesVideoSessionIdViewExist(sessionId, videoUUID)
  }

  private setSessionIdVideoView (sessionId: string, videoUUID: string) {
    const key = Redis.Instance.generateSessionIdViewKey(sessionId, videoUUID)
    this.viewsCache.set(key, true)

    return Redis.Instance.setSessionIdVideoView(sessionId, videoUUID)
  }

  // ---------------------------------------------------------------------------
  // Download
  // ---------------------------------------------------------------------------

  async addLocalDownload (options: {
    video: MVideoImmutable
    ip: string
  }) {
    const { video, ip } = options

    logger.debug('Adding local download to video %s.', video.uuid)

    // A single download can be split in many HTTP requests (range requests, podcast apps...)
    const key = Redis.Instance.generateIpDownloadKey(ip, video.uuid)
    const isNew = !this.localDownloadsCache.has(key) && await Redis.Instance.markLocalVideoDownloadOfIp(ip, video.uuid)
    this.localDownloadsCache.set(key, true)

    if (!isNew) {
      logger.debug('Ignoring already counted download of video %s by this IP.', video.uuid)

      return false
    }

    await this.addDownload(video)

    await sendDownload({ byActor: await getServerActor(), video })

    return true
  }

  async addRemoteDownload (options: {
    video: MVideoImmutable
    downloadId: string
    byActorUrl: string
  }) {
    const { video, downloadId, byActorUrl } = options

    logger.debug('Adding remote download to video %s.', video.uuid, { downloadId })

    const isNew = !this.remoteDownloadsCache.has(downloadId) && await Redis.Instance.markRemoteDownloadAsProcessed(downloadId)
    this.remoteDownloadsCache.set(downloadId, true)

    if (!isNew) {
      logger.debug('Ignoring already processed remote download %s.', downloadId)

      return false
    }

    // We can't check a remote instance really downloaded our video, so at least limit how much it can inflate our counter
    if (video.isLocal()) {
      const hostDownloads = await Redis.Instance.incrementRemoteDownloadsOfHost({
        host: new URL(byActorUrl).host.toLowerCase(),
        videoId: video.id
      })

      if (hostDownloads > REMOTE_DOWNLOADS.MAX_PER_HOST_PER_VIDEO) {
        // Warn once per rate limit window
        if (hostDownloads === REMOTE_DOWNLOADS.MAX_PER_HOST_PER_VIDEO + 1) {
          logger.warn('Too many remote downloads of video %s sent by %s, ignoring the next ones.', video.uuid, byActorUrl)
        }

        return false
      }
    }

    await this.addDownload(video)

    return true
  }

  // ---------------------------------------------------------------------------

  private async addDownload (video: MVideoImmutable) {
    const promises: Promise<any>[] = []

    if (video.isLocal()) {
      promises.push(Redis.Instance.incrementLocalVideoStatCounter('downloads', video.id))
    }

    promises.push(Redis.Instance.incrementVideoStatCounter('downloads', video.id))

    await Promise.all(promises)
  }
}
