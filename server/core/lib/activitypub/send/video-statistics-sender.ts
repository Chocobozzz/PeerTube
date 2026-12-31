import { ActivityUpdate, InteractionCounterObject, VideoStatisticsItemObject, VideoStatisticsObject } from '@peertube/peertube-models'
import { activityPubContextify } from '@server/helpers/activity-pub-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { ACTIVITY_PUB } from '@server/initializers/constants.js'
import { Redis } from '@server/lib/redis/index.js'
import { VideoStatsManager } from '@server/lib/stats/video-stats-manager.js'
import { getServerActor } from '@server/models/application/application.js'
import { VideoModel } from '@server/models/video/video.js'
import { MActorAudience, MVideoId, MVideoWithRights } from '@server/types/models/index.js'
import { audiencify, getPublicAudience } from '../audience.js'
import { getContextFilter } from '../context.js'
import { getUpdateVideoStatisticsActivityPubUrl, getVideoStatisticsActivityPubUrl } from '../url.js'
import { canVideoBeFederated } from '../videos/index.js'
import { broadcastTo } from './shared/broadcast.js'
import { InboxBatch } from './shared/inbox-batch.js'
import { computeFollowerUris, getActorsInvolvedInVideo } from './shared/send-utils.js'

const logger = createLogger('ap', 'view')

// Number of interactions per instance that reported them. The key is undefined for the interactions of our own users
type CountPerHost = Map<string | undefined, number>

type PendingStatistics = {
  newViews: CountPerHost
  newDownloads: CountPerHost

  totals: boolean
  viewers: boolean
}

type AddInteractionsOptions = {
  video: MVideoId
  count: number
  // Instance that reported these interactions
  byHost?: string
}

/**
 * Send the counters of many videos in a single `Update` activity:
 *  - to the followers of our videos
 *  - to the origin instance of remote videos, to report what our users did
 */
export class VideoStatisticsSender {
  private static instance: VideoStatisticsSender

  private pending = new Map<number, PendingStatistics>()
  private pendingSince: Date

  private timeout: NodeJS.Timeout
  private lastFlush: Promise<unknown> = Promise.resolve()

  private constructor () {
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }

  // ---------------------------------------------------------------------------

  addNewViews (options: AddInteractionsOptions) {
    this.increment(this.getPending(options.video).newViews, options)
  }

  addNewDownloads (options: AddInteractionsOptions) {
    this.increment(this.getPending(options.video).newDownloads, options)
  }

  // Current total of views and downloads. The video must be local
  addTotals (video: MVideoId) {
    this.getPending(video).totals = true
  }

  // Current viewers: all of them if the video is local, or only the ones of our instance
  addViewers (video: MVideoId) {
    this.getPending(video).viewers = true
  }

  // ---------------------------------------------------------------------------

  flush () {
    clearTimeout(this.timeout)
    this.timeout = undefined

    const flush = this.lastFlush.then(() => this.sendPending())
    this.lastFlush = flush.catch(() => {})

    return flush
  }

  // ---------------------------------------------------------------------------

  private getPending (video: MVideoId) {
    let pending = this.pending.get(video.id)

    if (!pending) {
      pending = { newViews: new Map(), newDownloads: new Map(), totals: false, viewers: false }
      this.pending.set(video.id, pending)
    }

    this.pendingSince ??= new Date()

    this.timeout ??= setTimeout(() => {
      this.flush()
        .catch(err => logger.error('Cannot send video statistics.', { err }))
    }, ACTIVITY_PUB.BATCH.DELAY)

    return pending
  }

  private increment (countPerHost: CountPerHost, options: AddInteractionsOptions) {
    const { count, byHost } = options

    countPerHost.set(byHost, (countPerHost.get(byHost) ?? 0) + count)
  }

  private async sendPending () {
    if (this.pending.size === 0) return

    const pending = this.pending
    const period = { startTime: this.pendingSince.toISOString(), endTime: new Date().toISOString() }

    this.pending = new Map()
    this.pendingSince = undefined

    const batch = new InboxBatch<VideoStatisticsItemObject>({
      maxItems: ACTIVITY_PUB.MAX_VIDEO_COUNTERS,
      maxBytes: ACTIVITY_PUB.BATCH.MAX_BYTES
    })

    // Many videos have the same followers
    const followerUrisCache = new Map<string, string[]>()

    for (const [ videoId, statistics ] of pending) {
      try {
        await this.addToBatch({ batch, videoId, statistics, period, followerUrisCache })
      } catch (err) {
        logger.error('Cannot send statistics of video %d.', videoId, { err })
      }
    }

    const byActor = await getServerActor()

    for (const { uris, items } of batch.buildGroups()) {
      logger.debug('Sending statistics of %d videos to %d inboxes.', items.length, uris.length)

      await broadcastTo({
        uris,
        data: await activityPubContextify(this.buildActivity(byActor, items), 'VideoStatistics', getContextFilter()),
        byActor,
        contextType: 'VideoStatistics',
        // Never forwarded, so the HTTP signature is enough
        skipJsonLDSignature: true,
        parallelizable: true
      })
    }
  }

  private async addToBatch (options: {
    batch: InboxBatch<VideoStatisticsItemObject>
    videoId: number
    statistics: PendingStatistics
    period: { startTime: string, endTime: string }
    followerUrisCache: Map<string, string[]>
  }) {
    const { batch, videoId, statistics, period, followerUrisCache } = options

    const video = await VideoModel.loadWithRights(videoId)
    if (!video || (video.isLocal() && !canVideoBeFederated(video))) return

    const uris = video.isLocal()
      ? await this.listFollowerUris(video, followerUrisCache)
      : [ video.VideoChannel.Account.Actor.getSharedInbox() ]

    const viewers = statistics.viewers
      ? await this.countViewers(video)
      : 0

    const sharedCounters: InteractionCounterObject[] = []

    if (statistics.totals && video.isLocal()) {
      sharedCounters.push(this.buildCounter('WatchAction', video.views))
      sharedCounters.push(this.buildCounter('DownloadAction', video.downloads))
    }

    if (viewers !== 0) {
      const expires = new Date(VideoStatsManager.Instance.buildViewerExpireTime()).toISOString()

      sharedCounters.push(this.buildCounter('WatchAction', viewers, { expires }))
    }

    for (const [ host, hostUris ] of this.groupUrisByReportingHost(uris, statistics)) {
      const newViews = this.sumExceptHost(statistics.newViews, host)
      const newDownloads = this.sumExceptHost(statistics.newDownloads, host)

      const interactionStatistic = [ ...sharedCounters ]
      if (newViews !== 0) interactionStatistic.push(this.buildCounter('WatchAction', newViews, period))
      if (newDownloads !== 0) interactionStatistic.push(this.buildCounter('DownloadAction', newDownloads, period))

      if (interactionStatistic.length === 0) continue

      batch.add({ type: 'Video', id: video.url, interactionStatistic }, hostUris)
    }
  }

  private async listFollowerUris (video: MVideoWithRights, cache: Map<string, string[]>) {
    const actors = await getActorsInvolvedInVideo(video, undefined)
    const key = actors.map(a => a.id).sort((a, b) => a - b).join(',')

    if (!cache.has(key)) cache.set(key, await computeFollowerUris(actors, [], undefined))

    return cache.get(key)
  }

  private countViewers (video: MVideoWithRights) {
    if (video.isLocal()) return VideoStatsManager.Instance.getTotalViewersOf(video)

    return Redis.Instance.countLocalViewersOfRemoteVideo(video.id)
  }

  // An instance already counted the interactions it reported to us, so it must receive its own item without them
  private groupUrisByReportingHost (uris: string[], statistics: PendingStatistics) {
    const reportingHosts = new Set([ ...statistics.newViews.keys(), ...statistics.newDownloads.keys() ])
    const result = new Map<string | undefined, string[]>()

    for (const uri of uris) {
      const uriHost = new URL(uri).host.toLowerCase()
      const host = reportingHosts.has(uriHost)
        ? uriHost
        : undefined

      const existing = result.get(host)
      if (existing) existing.push(uri)
      else result.set(host, [ uri ])
    }

    return result
  }

  private sumExceptHost (countPerHost: CountPerHost, exceptHost: string | undefined) {
    let sum = 0

    for (const [ host, count ] of countPerHost) {
      if (host === undefined || host !== exceptHost) sum += count
    }

    return sum
  }

  private buildCounter (
    interactionType: InteractionCounterObject['interactionType'],
    userInteractionCount: number,
    dates: Pick<InteractionCounterObject, 'startTime' | 'endTime' | 'expires'> = {}
  ): InteractionCounterObject {
    return { type: 'InteractionCounter', interactionType, userInteractionCount, ...dates }
  }

  private buildActivity (byActor: MActorAudience, items: VideoStatisticsItemObject[]): ActivityUpdate<VideoStatisticsObject> {
    return audiencify({
      type: 'Update' as const,
      id: getUpdateVideoStatisticsActivityPubUrl(byActor),
      actor: byActor.url,
      object: {
        type: 'Collection' as const,
        id: getVideoStatisticsActivityPubUrl(byActor),
        updated: new Date().toISOString(),
        totalItems: items.length,
        items
      }
    }, getPublicAudience(byActor))
  }
}
