import { isTestOrDevInstance } from '@peertube/peertube-node-utils'
import { exists } from '@server/helpers/custom-validators/misc.js'
import { createLogger } from '@server/helpers/logger.js'
import { ACTIVITY_PUB, VIEW_LIFETIME } from '@server/initializers/constants.js'
import { sendView } from '@server/lib/activitypub/send/send-view.js'
import { ActivityBatcher } from '@server/lib/activitypub/send/shared/activity-batcher.js'
import { VideoStatisticsSender } from '@server/lib/activitypub/send/video-statistics-sender.js'
import { canVideoBeFederated } from '@server/lib/activitypub/videos/federate.js'
import { PeerTubeSocket } from '@server/lib/peertube-socket.js'
import { Redis } from '@server/lib/redis/index.js'
import { getServerActor } from '@server/models/application/application.js'
import { VideoModel } from '@server/models/video/video.js'
import { MVideo, MVideoImmutable } from '@server/types/models/index.js'
import { LRUCache } from 'lru-cache'

const logger = createLogger('views')

// So the remote instance does not expire it
// Video statistics are sent after ACTIVITY_PUB.BATCH.DELAY, so they need a bigger margin
const FEDERATE_VIEWER_AGAIN_RATIO = ACTIVITY_PUB.SEND_VIDEO_STATISTICS
  ? 0.5
  : 0.75

// How long we cache a local viewer in front of Redis, so its expiration in Redis is refreshed long before it expires
const SKIP_LOCAL_VIEWER_REFRESH_RATIO = 0.2

export type ViewerScope = 'local' | 'remote'
export type VideoScope = 'local' | 'remote'

type Viewer = {
  expires: number
  id: string
  viewerScope: ViewerScope
  videoScope: VideoScope
  viewerCount: number
  lastFederation?: number
}

/**
 * Viewer counters live in Redis so that every PeerTube process sees the same "currently watching" count
 *
 * `getTotalViewersOf()` is called synchronously by the video formatter for every video of a list response so it cannot await Redis
 * So each process keeps a local snapshot of the aggregated counts: fully recomputed from Redis by the periodic loop
 * And bumped for new viewers this process registers so a freshly started process does not report 0 until the first loop pass
 */
export class VideoViewerCounters {
  // Aggregated snapshots for synchronous reads
  // Redis is the source of truth
  private readonly totalViewersPerVideo = new Map<number, number>()
  private readonly totalViewersPerScope = new Map<string, number>()

  // Local cache in front of Redis, to avoid frequent Redis calls
  private readonly recentlyRefreshedLocalViewers = new LRUCache<string, true>({
    max: 50_000,
    ttl: VIEW_LIFETIME.VIEWER_COUNTER * SKIP_LOCAL_VIEWER_REFRESH_RATIO
  })

  private processingViewerCounters = false

  // Expiring viewers, notifying clients and federating counts must be done by a single process
  private readonly enableDatabaseFlush: boolean

  constructor (options: { enableDatabaseFlush?: boolean } = {}) {
    this.enableDatabaseFlush = options.enableDatabaseFlush !== false

    setInterval(() => this.updateVideoViewersCount(), VIEW_LIFETIME.VIEWER_COUNTER)
  }

  // ---------------------------------------------------------------------------

  async addLocalViewer (options: {
    video: MVideoImmutable
    sessionId: string
  }) {
    const { video, sessionId } = options

    logger.debug('Adding local viewer to video viewers counter %s.', video.uuid)

    const viewerId = sessionId + '-' + video.uuid

    // Its expiration in Redis is still far enough, and it is too early to federate it again
    if (this.recentlyRefreshedLocalViewers.has(viewerId)) return false

    const now = new Date().getTime()

    if (video.remote === true && ACTIVITY_PUB.SEND_VIDEO_STATISTICS) {
      await Redis.Instance.addLocalViewerOfRemoteVideo({ videoId: video.id, viewerId, expires: this.buildViewerExpireTime() })
    }

    const { isNew, mustFederate, lastFederation } = await this.addViewerToVideo({
      viewerId,
      video,
      viewerScope: 'local',
      viewerCount: 1,
      // Federate the viewer of a remote video if it's been a "long" time we did not
      federateIfNeeded: video.remote === true
    })

    // Skip the next Redis refreshes of this viewer for a while
    // But never past its next federation date, otherwise the remote instance would expire the viewer
    const skipRefreshUntil = video.remote === true
      ? Math.min(now + this.getSkipLocalViewerRefreshDuration(), lastFederation + this.getFederateViewerAgainDuration())
      : now + this.getSkipLocalViewerRefreshDuration()

    if (skipRefreshUntil > now) {
      this.recentlyRefreshedLocalViewers.set(viewerId, true, { ttl: skipRefreshUntil - now })
    }

    if (mustFederate && ACTIVITY_PUB.SEND_VIDEO_STATISTICS) {
      VideoStatisticsSender.Instance.addViewers(video)
    } else if (mustFederate) {
      await sendView({ byActor: await getServerActor(), video, viewersCount: 1, viewerIdentifier: viewerId })
    }

    return isNew
  }

  async addRemoteViewerOnLocalVideo (options: {
    video: MVideo
    viewerId: string
    viewerExpires: Date
    // More than 1 if the remote instance groups its viewers
    viewerCount?: number
  }) {
    const { video, viewerExpires, viewerId, viewerCount = 1 } = options

    if (this.isRemoteViewerExpired(options)) return false

    logger.debug('Adding remote viewer to local video %s.', video.uuid, { viewerId, viewerExpires, viewerCount })

    const { isNew } = await this.addViewerToVideo({ video, viewerExpires, viewerId, viewerScope: 'remote', viewerCount })

    return isNew
  }

  async addRemoteViewerOnRemoteVideo (options: {
    video: MVideo
    viewerId: string
    viewerExpires: Date
    viewerResultCounter?: number
  }) {
    const { video, viewerExpires, viewerId, viewerResultCounter } = options

    if (this.isRemoteViewerExpired(options)) return false

    logger.debug('Adding remote viewer to remote video %s.', video.uuid, { viewerId, viewerResultCounter, viewerExpires })

    await this.addViewerToVideo({
      video,
      viewerExpires,
      viewerId,
      viewerScope: 'remote',
      // The origin server sends a summary of all viewers, so we can replace our local copy
      replaceCurrentViewers: exists(viewerResultCounter),
      viewerCount: viewerResultCounter ?? 1
    })

    return true
  }

  // ---------------------------------------------------------------------------

  getTotalViewers (options: {
    viewerScope: ViewerScope
    videoScope: VideoScope
  }) {
    return this.totalViewersPerScope.get(this.buildScopeKey(options.viewerScope, options.videoScope)) || 0
  }

  getTotalViewersOf (video: MVideoImmutable) {
    return this.totalViewersPerVideo.get(video.id) || 0
  }

  buildViewerExpireTime () {
    return new Date().getTime() + VIEW_LIFETIME.VIEWER_COUNTER
  }

  // ---------------------------------------------------------------------------

  // The activity can be received late, for example if the remote instance has many pending jobs
  private isRemoteViewerExpired (options: {
    video: MVideo
    viewerId: string
    viewerExpires: Date
  }) {
    const { video, viewerId, viewerExpires } = options

    if (viewerExpires.getTime() > new Date().getTime()) return false

    logger.debug('Ignoring expired remote viewer of video %s.', video.uuid, { viewerId, viewerExpires })

    return true
  }

  /**
   * Adds the viewer, or pushes back the expiration of the one already known
   * Return the result to know if this process is the one that has to federate it
   */
  private async addViewerToVideo (options: {
    video: MVideoImmutable
    viewerId: string
    viewerScope: ViewerScope
    viewerCount: number
    replaceCurrentViewers?: boolean
    viewerExpires?: Date
    federateIfNeeded?: boolean
  }) {
    const { video, viewerExpires, viewerId, viewerScope, viewerCount, replaceCurrentViewers, federateIfNeeded } = options

    const now = new Date().getTime()

    const result = await Redis.Instance.addVideoViewerCounter({
      videoId: video.id,
      viewerId,

      expires: viewerExpires
        ? viewerExpires.getTime()
        : this.buildViewerExpireTime(),

      viewerScope,
      videoScope: video.remote ? 'remote' : 'local',
      viewerCount,
      now,

      federateBefore: federateIfNeeded
        ? now - this.getFederateViewerAgainDuration()
        : 0,

      replaceCurrentViewers
    })

    this.setVideoSnapshot(video.id, result.totalViewers)

    // A viewer refreshing its expiration does not change the count, so there is nothing to send
    if (result.isNew || result.hasNewCount) this.notifyClients(video)

    return result
  }

  private getFederateViewerAgainDuration () {
    return VIEW_LIFETIME.VIEWER_COUNTER * FEDERATE_VIEWER_AGAIN_RATIO
  }

  private getSkipLocalViewerRefreshDuration () {
    return VIEW_LIFETIME.VIEWER_COUNTER * SKIP_LOCAL_VIEWER_REFRESH_RATIO
  }

  private async updateVideoViewersCount () {
    if (this.processingViewerCounters) return
    this.processingViewerCounters = true

    if (!isTestOrDevInstance()) {
      logger.debug('Updating video viewer counters.')
    }

    try {
      const staleVideoIds = new Set(this.totalViewersPerVideo.keys())

      const videoIds = await Redis.Instance.listVideoIdsWithViewers()

      const totalViewersPerScope = new Map<string, number>()
      let federatedViewers = false

      for (const videoId of videoIds) {
        staleVideoIds.delete(videoId)

        try {
          const { federated } = await this.updateVideoViewerCount(videoId, totalViewersPerScope)
          if (federated) federatedViewers = true
        } catch (err) {
          logger.error('Cannot update the viewer counter of video %d.', videoId, { err })
        }
      }

      for (const videoId of staleVideoIds) {
        this.totalViewersPerVideo.delete(videoId)
      }

      this.replaceScopeSnapshot(totalViewersPerScope)

      // Viewers quickly expire on remote instances, so don't wait for the batch delay
      if (federatedViewers) {
        await ActivityBatcher.Instance.flush()
        await VideoStatisticsSender.Instance.flush()
      }
    } catch (err) {
      logger.error('Error in video viewer counters scheduler.', { err })
    }

    this.processingViewerCounters = false
  }

  private async updateVideoViewerCount (videoId: number, totalViewersPerScope: Map<string, number>) {
    const expiredIfBefore = new Date().getTime()

    const viewers = await Redis.Instance.listVideoViewerCounters<Viewer>(videoId)

    const expiredIds: string[] = []
    let total = 0

    for (const [ viewerId, viewer ] of Object.entries(viewers)) {
      // Not expired
      if (viewer.expires > expiredIfBefore) {
        total += viewer.viewerCount

        const scopeKey = this.buildScopeKey(viewer.viewerScope, viewer.videoScope)
        totalViewersPerScope.set(scopeKey, (totalViewersPerScope.get(scopeKey) || 0) + viewer.viewerCount)
      } else {
        expiredIds.push(viewerId)
      }
    }

    // Only the scheduler owner mutates Redis, but every process refreshes its own read snapshot
    if (this.enableDatabaseFlush) {
      // Drop the key when the hash is empty, so the video id does not leak in the set
      if (total === 0) {
        await Redis.Instance.deleteAllVideoViewerCounters(videoId)
      } else if (expiredIds.length !== 0) {
        await Redis.Instance.deleteVideoViewerCounters(videoId, expiredIds, total)
      }
    }

    this.setVideoSnapshot(videoId, total)

    // Notify clients and federate the total viewers if needed for the scheduler owner
    if (!this.enableDatabaseFlush) return { federated: false }

    const video = await VideoModel.loadWithBlacklist(videoId)
    if (!video) return { federated: false }

    this.notifyClients(video)

    // Let total viewers expire on remote instances if there are no more viewers
    if (total !== 0 && video.isLocal() && canVideoBeFederated(video)) {
      await this.federateTotalViewers(video)

      return { federated: true }
    }

    return { federated: false }
  }

  private setVideoSnapshot (videoId: number, total: number) {
    if (total === 0) this.totalViewersPerVideo.delete(videoId)
    else this.totalViewersPerVideo.set(videoId, total)
  }

  private replaceScopeSnapshot (scopeTotals: Map<string, number>) {
    this.totalViewersPerScope.clear()

    for (const [ key, value ] of scopeTotals) {
      this.totalViewersPerScope.set(key, value)
    }
  }

  private buildScopeKey (viewerScope: ViewerScope, videoScope: VideoScope) {
    return viewerScope + '-' + videoScope
  }

  private notifyClients (video: MVideoImmutable) {
    const totalViewers = this.getTotalViewersOf(video)
    PeerTubeSocket.Instance.sendVideoViewsUpdate(video, totalViewers)

    logger.debug('Video viewers update for %s is %d.', video.url, totalViewers)
  }

  private async federateTotalViewers (video: MVideoImmutable) {
    if (ACTIVITY_PUB.SEND_VIDEO_STATISTICS) {
      VideoStatisticsSender.Instance.addViewers(video)
      return
    }

    await sendView({
      byActor: await getServerActor(),
      video,
      viewersCount: this.getTotalViewersOf(video),
      viewerIdentifier: video.uuid
    })
  }
}
