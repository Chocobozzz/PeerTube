import { VideoViewEvent } from '@peertube/peertube-models'
import { sha256 } from '@peertube/peertube-node-utils'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { MAX_REMOTE_VIEWERS_COUNTER, REMOTE_VIEWS } from '@server/initializers/constants.js'
import { MVideo, MVideoImmutable } from '@server/types/models/index.js'
import { VideoCounters, VideoScope, VideoViewerCounters, VideoViewerStats, ViewerScope } from './shared/index.js'

const logger = createLogger('stats')

/**
 * If processing a local view:
 *  - We update viewer information (segments watched, watch time etc)
 *  - We add +1 to video viewers counter if this is a new viewer
 *  - We add +1 to video views counter if this is a new view and if the user watched enough seconds
 *  - We send AP message to notify about this viewer and this view
 *  - We update last video time for the user if authenticated
 *
 * If processing a remote view:
 *  - We add +1 to video viewers counter
 *  - We add +1 to video views counter
 *
 * A viewer is a someone that watched one or multiple sections of a video
 * A viewer that watched only a few seconds of a video may not increment the video views counter
 * Viewers statistics are sent to origin instance using the `WatchAction` ActivityPub object
 */

export class VideoStatsManager {
  private static instance: VideoStatsManager

  private videoViewerStats: VideoViewerStats
  private videoViewerCounters: VideoViewerCounters
  private videoCounters: VideoCounters

  private constructor () {
  }

  init (options: {
    // Whether this process is responsible for flushing viewer stats to database
    enableDatabaseFlush?: boolean
  } = {}) {
    const { enableDatabaseFlush = true } = options

    this.videoViewerStats = new VideoViewerStats({ enableDatabaseFlush })
    this.videoViewerCounters = new VideoViewerCounters({ enableDatabaseFlush })
    this.videoCounters = new VideoCounters()
  }

  async processLocalView (options: {
    video: MVideoImmutable
    currentTime: number
    ip: string | null
    sessionId?: string
    viewEvent?: VideoViewEvent
    client: string
    operatingSystem: string
    device: string
  }) {
    const { video, ip, viewEvent, currentTime, client, operatingSystem, device } = options

    let sessionId = options.sessionId
    if (!sessionId || CONFIG.VIEWS.VIDEOS.TRUST_VIEWER_SESSION_ID !== true) {
      sessionId = sha256(CONFIG.SECRETS.PEERTUBE + '-' + ip)
    }

    logger.debug(`Processing local view for ${video.url}, ip ${ip} and session id ${sessionId}.`)

    const [ watchTime, successViewer ] = await Promise.all([
      this.videoViewerStats.addLocalViewer({
        video,
        ip,
        sessionId,
        viewEvent,
        currentTime,
        client,
        operatingSystem,
        device
      }),

      this.videoViewerCounters.addLocalViewer({ video, sessionId })
    ])

    const successView = await this.videoCounters.addLocalView({ video, watchTime, sessionId })

    return { successView, successViewer }
  }

  // Returns false if we already know this viewer/view, so the caller can avoid processing it again
  async processRemoteView (options: {
    video: MVideo
    viewerId: string | null
    byActorUrl: string
    viewerExpires?: Date
    viewerResultCounter?: number
  }) {
    const { video, viewerId, byActorUrl, viewerExpires, viewerResultCounter } = options

    logger.debug('Processing remote view for %s.', video.url, { viewerExpires, viewerId })

    // Viewer
    if (viewerExpires) {
      if (video.remote === false) {
        return this.videoViewerCounters.addRemoteViewerOnLocalVideo({ video, viewerId, viewerExpires })
      }

      return this.videoViewerCounters.addRemoteViewerOnRemoteVideo({ video, viewerId, viewerExpires, viewerResultCounter })
    }

    // Just a view
    return this.videoCounters.addRemoteView({ video, viewerId, byActorUrl })
  }

  // ---------------------------------------------------------------------------

  async processLocalDownload (options: {
    video: MVideoImmutable
    ip: string
  }) {
    const { video, ip } = options

    logger.debug('Processing local download for %s.', video.url)

    await this.videoCounters.addLocalDownload({ video, ip })
  }

  async processRemoteDownload (options: {
    video: MVideoImmutable
    downloadId: string
    byActorUrl: string
  }) {
    const { video, downloadId, byActorUrl } = options

    logger.debug('Processing remote download for %s.', video.url)

    await this.videoCounters.addRemoteDownload({ video, downloadId, byActorUrl })
  }

  // ---------------------------------------------------------------------------

  // Grouped by a remote instance
  async processRemoteCounters (options: {
    video: MVideo
    byActorUrl: string
    newViews?: number
    newDownloads?: number
    viewers?: { count: number, expires: Date }
  }) {
    const { video, byActorUrl, newViews, newDownloads, viewers } = options

    logger.debug('Processing remote counters for %s.', video.url, { byActorUrl, newViews, newDownloads, viewers })

    if (newViews) await this.videoCounters.addRemoteViews({ video, count: newViews, byActorUrl })
    if (newDownloads) await this.videoCounters.addRemoteDownloads({ video, count: newDownloads, byActorUrl })

    if (viewers) {
      // The new count of this instance replaces the previous one
      const viewerId = 'host-' + new URL(byActorUrl).host.toLowerCase()

      if (video.isLocal()) {
        await this.videoViewerCounters.addRemoteViewerOnLocalVideo({
          video,
          viewerId,
          viewerExpires: viewers.expires,
          viewerCount: Math.min(viewers.count, REMOTE_VIEWS.MAX_VIEWERS_PER_HOST_PER_VIDEO)
        })
      } else {
        await this.videoViewerCounters.addRemoteViewerOnRemoteVideo({
          video,
          viewerId,
          viewerExpires: viewers.expires,
          viewerResultCounter: Math.min(viewers.count, MAX_REMOTE_VIEWERS_COUNTER)
        })
      }
    }
  }

  // ---------------------------------------------------------------------------

  getTotalViewersOf (video: MVideo) {
    return this.videoViewerCounters.getTotalViewersOf(video)
  }

  getTotalViewers (options: {
    viewerScope: ViewerScope
    videoScope: VideoScope
  }) {
    return this.videoViewerCounters.getTotalViewers(options)
  }

  buildViewerExpireTime () {
    return this.videoViewerCounters.buildViewerExpireTime()
  }

  processViewerStats () {
    return this.videoViewerStats.processViewerStats()
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}
