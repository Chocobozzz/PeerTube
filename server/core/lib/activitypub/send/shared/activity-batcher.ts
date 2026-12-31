import { ACTIVITY_PUB } from '@server/initializers/constants.js'
import { createLogger } from '../../../../helpers/logger.js'
import { ActivityBatch } from './activity-batch.js'
import { broadcastBatch } from './broadcast.js'

const logger = createLogger()

/**
 * Delay for a few seconds the frequent activities (views, downloads...), so followers receive them in a single request
 */
export class ActivityBatcher {
  private static instance: ActivityBatcher

  private batch = new ActivityBatch()
  private timeout: NodeJS.Timeout
  private lastFlush: Promise<unknown> = Promise.resolve()

  private constructor () {
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }

  add (options: Parameters<ActivityBatch['add']>[0]) {
    this.batch.add(options)
    if (this.batch.size === 0) return

    if (this.batch.size >= ACTIVITY_PUB.BATCH.MAX_ACTIVITIES) {
      this.flushInBackground()
      return
    }

    this.timeout ??= setTimeout(() => this.flushInBackground(), ACTIVITY_PUB.BATCH.DELAY)
  }

  async flush () {
    clearTimeout(this.timeout)
    this.timeout = undefined

    if (this.batch.size === 0) {
      await this.lastFlush
      return
    }

    const batch = this.batch
    this.batch = new ActivityBatch()

    const flush = this.lastFlush.then(() => broadcastBatch({ batch, parallelizable: true }))
    this.lastFlush = flush.catch(() => {})

    await flush
  }

  private flushInBackground () {
    this.flush()
      .catch(err => logger.error('Cannot send batched activities.', { err }))
  }
}
