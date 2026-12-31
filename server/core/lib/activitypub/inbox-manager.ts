import { Activity, ActivityType } from '@peertube/peertube-models'
import { isVideoStatisticsObjectValid } from '@server/helpers/custom-validators/activitypub/video-statistics.js'
import { createLogger } from '@server/helpers/logger.js'
import {
  INBOX_CONCURRENCY,
  INBOX_MAX_QUEUED_BYTES,
  INBOX_WAITING_SYNC_THROTTLE_MS,
  SCHEDULER_INTERVALS_MS
} from '@server/initializers/constants.js'
import { MActorDefault, MActorSignature } from '@server/types/models/index.js'
import PQueue from 'p-queue'
import { currentProcessId, Redis } from '../redis/index.js'
import { processActivities } from './process/index.js'

const logger = createLogger('ap')

export class InboxManager {
  private static instance: InboxManager
  private readonly inboxQueue: PQueue
  private readonly viewsAndDownloadsInboxQueue: PQueue

  private readonly viewsAndDownloadsActivities = new Set<ActivityType>([ 'View', 'Download' ])

  private queuedBytes = 0
  private readonly queuedBytesByHost = new Map<string, number>()

  // Throttled Redis updates of our waiting messages count, only one at a time
  private waitingSync: Promise<unknown>
  private waitingSyncTimer: NodeJS.Timeout
  // Last count sent to Redis
  private publishedWaiting = 0
  private immediateSyncRequested = false

  private readonly waitingSyncInterval: NodeJS.Timeout
  private stopped = false

  private constructor () {
    this.inboxQueue = new PQueue({ concurrency: INBOX_CONCURRENCY.OTHERS })
    this.viewsAndDownloadsInboxQueue = new PQueue({ concurrency: INBOX_CONCURRENCY.VIEWS_AND_DOWNLOADS })

    for (const queue of this.getQueues()) {
      queue.addEventListener('add', () => this.onQueueChange())
      queue.addEventListener('next', () => this.onQueueChange())
    }

    // Other processes ignore our count if we don't refresh it
    this.waitingSyncInterval = setInterval(() => this.syncMessagesWaitingStats(), SCHEDULER_INTERVALS_MS.UPDATE_INBOX_STATS)
  }

  canAddInboxMessage (options: {
    host: string
    size: number // In bytes
  }) {
    const bytes = options.size + INBOX_MAX_QUEUED_BYTES.MESSAGE_OVERHEAD

    if ((this.queuedBytesByHost.get(options.host) ?? 0) + bytes > INBOX_MAX_QUEUED_BYTES.PER_HOST) return false
    if (this.queuedBytes + bytes > INBOX_MAX_QUEUED_BYTES.TOTAL) return false

    return true
  }

  addInboxMessage (param: {
    activities: Activity[]
    signatureActor?: MActorSignature
    inboxActor?: MActorDefault
    host: string
    size: number // In bytes
  }) {
    const queue = param.activities.every(activity => this.isViewsOrDownloads(activity))
      ? this.viewsAndDownloadsInboxQueue
      : this.inboxQueue

    const bytes = param.size + INBOX_MAX_QUEUED_BYTES.MESSAGE_OVERHEAD
    this.updateQueuedBytes(param.host, bytes)

    queue.add(async () => {
      const options = { signatureActor: param.signatureActor, inboxActor: param.inboxActor }

      try {
        await processActivities(param.activities, options)
      } finally {
        this.updateQueuedBytes(param.host, -bytes)
      }
    }).catch(err => {
      // Messages removed from the queue when stopping, already logged by drain()
      if (err?.name === 'AbortError') return

      logger.error('Error with inbox queue.', { err })
    })
  }

  private isViewsOrDownloads (activity: Activity) {
    if (this.viewsAndDownloadsActivities.has(activity.type)) return true

    return activity.type === 'Update' && isVideoStatisticsObjectValid(activity.object)
  }

  private updateQueuedBytes (host: string, delta: number) {
    this.queuedBytes += delta

    const hostBytes = (this.queuedBytesByHost.get(host) ?? 0) + delta

    if (hostBytes <= 0) this.queuedBytesByHost.delete(host)
    else this.queuedBytesByHost.set(host, hostBytes)
  }

  static async drain (timeoutMs: number) {
    if (!this.instance) return

    await this.instance.drain(timeoutMs)
  }

  private async drain (timeoutMs: number) {
    const waiting = this.countMessagesWaiting()
    if (waiting !== 0) logger.info('Processing %d inbox messages before stopping.', waiting)

    let timeoutTimer: NodeJS.Timeout
    const timeout = new Promise<'timeout'>(res => {
      timeoutTimer = setTimeout(() => res('timeout'), timeoutMs)
    })

    const result = await Promise.race([
      Promise.all(this.getQueues().map(queue => queue.onIdle())),
      timeout
    ])
    clearTimeout(timeoutTimer)

    if (result === 'timeout') {
      logger.warn('Cannot process %d inbox messages in %dms before stopping, they are lost.', this.countMessagesWaiting(), timeoutMs)

      for (const queue of this.getQueues()) {
        queue.pause()
        queue.clear()
      }
    }

    this.stopped = true
    clearInterval(this.waitingSyncInterval)
    clearTimeout(this.waitingSyncTimer)

    try {
      await this.waitingSync
      await Redis.Instance.removeInboxWaiting(currentProcessId)
    } catch (err) {
      logger.error('Cannot remove the inbox messages waiting count.', { err })
    }
  }

  private countMessagesWaiting () {
    return this.getQueues().reduce((total, queue) => total + queue.size + queue.pending, 0)
  }

  private getQueues () {
    return [ this.inboxQueue, this.viewsAndDownloadsInboxQueue ]
  }

  private onQueueChange () {
    // Never report an idle process while it has messages (would break tests that wait for pending AP activities)
    if (this.publishedWaiting === 0 && this.countMessagesWaiting() !== 0) {
      return this.syncMessagesWaitingStats({ immediate: true })
    }

    this.requestMessagesWaitingStatsSync()
  }

  private requestMessagesWaitingStatsSync () {
    if (this.stopped || this.waitingSyncTimer !== undefined) return

    this.waitingSyncTimer = setTimeout(() => {
      this.waitingSyncTimer = undefined
      this.syncMessagesWaitingStats()
    }, INBOX_WAITING_SYNC_THROTTLE_MS)
  }

  private syncMessagesWaitingStats (options: {
    immediate?: boolean
  } = {}) {
    if (this.stopped) return

    // Don't let an older count overwrite a newer one
    if (this.waitingSync !== undefined) {
      if (options.immediate) this.immediateSyncRequested = true
      else this.requestMessagesWaitingStatsSync()

      return
    }

    const waiting = this.countMessagesWaiting()
    this.publishedWaiting = waiting

    this.waitingSync = Redis.Instance.setInboxWaiting(currentProcessId, waiting)
      .catch(err => logger.error('Cannot update the inbox messages waiting count.', { err }))
      .finally(() => {
        this.waitingSync = undefined

        // A message arrived while we were writing an older count
        if (this.immediateSyncRequested) {
          this.immediateSyncRequested = false
          this.syncMessagesWaitingStats()
        }
      })
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}
