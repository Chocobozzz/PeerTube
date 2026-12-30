import { arrayify } from '@peertube/peertube-core-utils'
import { VideoStatisticsObject } from '@peertube/peertube-models'
import { isViewerExpirationValid } from '@server/helpers/custom-validators/activitypub/video-statistics.js'
import { exists } from '@server/helpers/custom-validators/misc.js'
import { createLogger } from '@server/helpers/logger.js'
import { ACTIVITY_PUB } from '@server/initializers/constants.js'
import { Redis } from '@server/lib/redis/index.js'
import { VideoStatsManager } from '@server/lib/stats/video-stats-manager.js'
import { VideoModel } from '@server/models/video/video.js'
import { MActorSignature, MVideo } from '../../../types/models/index.js'
import { checkUrlsSameHost } from '../url.js'
import { canVideoBeFederated } from '../videos/index.js'

const logger = createLogger('ap', 'view')

// PostgreSQL integers limit
const MAX_COUNTER = 2 ** 31 - 1

export async function processUpdateVideoStatistics (options: {
  activityId: string
  object: VideoStatisticsObject
  byActor: MActorSignature
}) {
  const { activityId, object, byActor } = options

  if (checkUrlsSameHost(activityId, byActor.url) !== true) {
    logger.warn('Ignoring video statistics %s that has not the same host than actor %s.', activityId, byActor.url)
    return
  }

  if (!await Redis.Instance.markRemoteVideoCountersAsProcessed(activityId)) {
    logger.debug('Ignoring already processed video statistics %s.', activityId)
    return
  }

  let items: unknown[] = object.items
  if (items.length > ACTIVITY_PUB.MAX_VIDEO_COUNTERS) {
    logger.warn('Truncating %d video statistics of %s to %d.', items.length, activityId, ACTIVITY_PUB.MAX_VIDEO_COUNTERS)

    items = items.slice(0, ACTIVITY_PUB.MAX_VIDEO_COUNTERS)
  }

  const updated = new Date(Math.min(new Date(object.updated).getTime(), new Date().getTime()))

  for (const item of items) {
    const counters = parseCounters(item)

    if (!counters) {
      logger.debug('Ignoring invalid video statistics of %s.', activityId, { item })
      continue
    }

    try {
      await processCounters({ counters, updated, byActor })
    } catch (err) {
      logger.error('Cannot process statistics of video %s.', counters.videoUrl, { err })
    }
  }
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

type Counters = {
  videoUrl: string

  views?: number
  downloads?: number

  newViews?: number
  newDownloads?: number

  viewers?: { count: number, expires: Date }
}

async function processCounters (options: {
  counters: Counters
  updated: Date
  byActor: MActorSignature
}) {
  const { counters, updated, byActor } = options
  let viewers = counters.viewers

  const video = await VideoModel.loadByUrlWithBlacklist(counters.videoUrl)
  if (!video) return

  if (video.isLocal()) {
    if (!canVideoBeFederated(video)) {
      logger.debug('Ignoring counters of local video %s that cannot be federated.', video.url)
      return
    }
  } else {
    // An instance can report what its users did on our videos, but only the origin instance knows the counters of a remote video
    if (!checkUrlsSameHost(byActor.url, video.url)) {
      logger.warn('Ignoring counters of %s sent by %s, which is not the origin instance.', video.url, byActor.url)
      return
    }

    // Dedicated dates for totals and viewers, because they are not always sent together
    if (counters.views !== undefined || counters.downloads !== undefined) {
      if (await Redis.Instance.markRemoteVideoCountersAsLast({ kind: 'totals', videoId: video.id, updated })) {
        await updateTotals(video, counters)
      } else {
        logger.debug('Ignoring outdated totals of video %s.', video.url, { updated })
      }
    }

    if (viewers && !await Redis.Instance.markRemoteVideoCountersAsLast({ kind: 'viewers', videoId: video.id, updated })) {
      logger.debug('Ignoring outdated viewers of video %s.', video.url, { updated })

      viewers = undefined
    }
  }

  await VideoStatsManager.Instance.processRemoteCounters({
    video,
    byActorUrl: byActor.url,
    newViews: counters.newViews,
    newDownloads: counters.newDownloads,
    viewers
  })
}

async function updateTotals (video: MVideo, counters: Counters) {
  const views = counters.views ?? video.views
  const downloads = counters.downloads ?? video.downloads

  if (views === video.views && downloads === video.downloads) return

  await VideoModel.updateRemoteCounters(video.id, { views, downloads })
}

function parseCounters (item: any): Counters | undefined {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string') return undefined

  const counters: Counters = { videoUrl: item.id }

  for (const statistic of arrayify(item.interactionStatistic)) {
    if (statistic?.type !== 'InteractionCounter') continue

    const count = parseCounter(statistic.userInteractionCount)
    if (count === undefined) continue

    const isView = statistic.interactionType === 'WatchAction'
    const isDownload = statistic.interactionType === 'DownloadAction'

    if (exists(statistic.expires)) {
      if (isView && isViewerExpirationValid(statistic.expires)) {
        counters.viewers = { count, expires: new Date(statistic.expires) }
      }

      continue
    }

    const isPeriod = exists(statistic.startTime) || exists(statistic.endTime)

    if (isView) counters[isPeriod ? 'newViews' : 'views'] = count
    else if (isDownload) counters[isPeriod ? 'newDownloads' : 'downloads'] = count
  }

  return counters
}

function parseCounter (value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_COUNTER) return undefined

  return value
}
