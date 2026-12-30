import { buildUUID } from '@peertube/peertube-node-utils'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { ACTIVITY_PUB, REMOTE_DOWNLOADS, REMOTE_VIEWS, STATS_LIFETIME, VIEW_LIFETIME } from '@server/initializers/constants.js'
import { sendDownload } from '@server/lib/activitypub/send/send-download.js'
import { sendView } from '@server/lib/activitypub/send/send-view.js'
import { VideoStatisticsSender } from '@server/lib/activitypub/send/video-statistics-sender.js'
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

    if (ACTIVITY_PUB.SEND_VIDEO_STATISTICS) {
      VideoStatisticsSender.Instance.addNewViews({ video, count: 1 })
    } else {
      await sendView({ byActor: await getServerActor(), video, viewerIdentifier: buildUUID() })
    }

    return true
  }

  async addRemoteView (options: {
    video: MVideo
    viewerId: string | null
    byActorUrl: string
  }) {
    const { video, viewerId, byActorUrl } = options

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

    if (this.mustSendRemoteInteractions(video)) {
      VideoStatisticsSender.Instance.addNewViews({ video, count: 1, byHost: getHost(byActorUrl) })
    }

    return true
  }

  // Views grouped by a remote instance
  async addRemoteViews (options: {
    video: MVideoImmutable
    count: number
    byActorUrl: string
  }) {
    const { video, count, byActorUrl } = options

    const hostViews = await Redis.Instance.incrementRemoteViewsOfHost({ host: getHost(byActorUrl), videoId: video.id, by: count })

    const accepted = this.limitRemoteCount({
      count,
      hostTotal: hostViews,
      max: REMOTE_VIEWS.MAX_PER_HOST_PER_VIDEO,
      kind: 'views',
      video,
      byActorUrl
    })

    if (accepted === 0) return

    await this.addView(video, accepted)

    if (this.mustSendRemoteInteractions(video)) {
      VideoStatisticsSender.Instance.addNewViews({ video, count: accepted, byHost: getHost(byActorUrl) })
    }
  }

  // ---------------------------------------------------------------------------

  private async addView (video: MVideoImmutable, count = 1) {
    const promises: Promise<any>[] = []

    if (video.isLocal()) {
      promises.push(Redis.Instance.incrementLocalVideoStatCounter('views', video.id, count))
    }

    promises.push(Redis.Instance.incrementVideoStatCounter('views', video.id, count))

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

    if (ACTIVITY_PUB.SEND_VIDEO_STATISTICS) {
      VideoStatisticsSender.Instance.addNewDownloads({ video, count: 1 })
    } else {
      await sendDownload({ byActor: await getServerActor(), video })
    }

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

    return this.addRemoteDownloads({ video, count: 1, byActorUrl })
  }

  // Returns false if none of them is counted
  async addRemoteDownloads (options: {
    video: MVideoImmutable
    count: number
    byActorUrl: string
  }) {
    const { video, count, byActorUrl } = options

    const hostDownloads = await Redis.Instance.incrementRemoteDownloadsOfHost({ host: getHost(byActorUrl), videoId: video.id, by: count })

    const accepted = this.limitRemoteCount({
      count,
      hostTotal: hostDownloads,
      max: video.isLocal()
        ? REMOTE_DOWNLOADS.MAX_PER_HOST_PER_VIDEO
        : REMOTE_DOWNLOADS.MAX_PER_ORIGIN_VIDEO,
      kind: 'downloads',
      video,
      byActorUrl
    })

    if (accepted === 0) return false

    await this.addDownload(video, accepted)

    if (this.mustSendRemoteInteractions(video)) {
      VideoStatisticsSender.Instance.addNewDownloads({ video, count: accepted, byHost: getHost(byActorUrl) })
    }

    return true
  }

  // ---------------------------------------------------------------------------

  private async addDownload (video: MVideoImmutable, count = 1) {
    const promises: Promise<any>[] = []

    if (video.isLocal()) {
      promises.push(Redis.Instance.incrementLocalVideoStatCounter('downloads', video.id, count))
    }

    promises.push(Redis.Instance.incrementVideoStatCounter('downloads', video.id, count))

    await Promise.all(promises)
  }

  // ---------------------------------------------------------------------------

  // Followers of our videos only know the interactions of remote instances if we send them
  private mustSendRemoteInteractions (video: MVideoImmutable) {
    return ACTIVITY_PUB.SEND_VIDEO_STATISTICS && video.isLocal()
  }

  private limitRemoteCount (options: {
    count: number
    // What the host reported in the current rate limit window, `count` included
    hostTotal: number
    max: number
    kind: 'views' | 'downloads'
    video: MVideoImmutable
    byActorUrl: string
  }) {
    const { count, hostTotal, max, kind, video, byActorUrl } = options

    const alreadyReported = hostTotal - count
    const accepted = Math.min(count, Math.max(max - alreadyReported, 0))

    // Warn once per rate limit window
    if (accepted !== count && alreadyReported <= max) {
      logger.warn('Too many remote %s of video %s sent by %s, ignoring the next ones.', kind, video.uuid, byActorUrl)
    }

    return accepted
  }
}

function getHost (url: string) {
  return new URL(url).host.toLowerCase()
}
