import { createLogger } from '../../helpers/logger.js'
import { SCHEDULER_INTERVALS_MS } from '../../initializers/constants.js'
import { TagModel } from '../../models/video/tag.js'
import { AbstractScheduler } from './abstract-scheduler.js'

const logger = createLogger('schedulers')

export class RemoveUnusedTagsScheduler extends AbstractScheduler {
  private static instance: AbstractScheduler

  protected schedulerIntervalMs = SCHEDULER_INTERVALS_MS.REMOVE_UNUSED_TAGS

  private constructor () {
    super({ randomRunOnEnable: true })
  }

  protected internalExecute () {
    logger.info('Removing unused tags.')

    return TagModel.removeUnusedTags()
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}
