import { createLogger } from '../../helpers/logger.js'
import { CONFIG } from '../../initializers/config.js'
import { SCHEDULER_INTERVALS_MS } from '../../initializers/constants.js'
import { UserNotificationModel } from '../../models/user/user-notification.js'
import { AbstractScheduler } from './abstract-scheduler.js'

const logger = createLogger('schedulers')

export class RemoveOldUserNotificationsScheduler extends AbstractScheduler {
  private static instance: AbstractScheduler

  protected schedulerIntervalMs = SCHEDULER_INTERVALS_MS.REMOVE_OLD_USER_NOTIFICATIONS

  private constructor () {
    super({ randomRunOnEnable: true })
  }

  protected internalExecute () {
    if (CONFIG.USER.NOTIFICATIONS.MAX_AGE === -1) return

    logger.info('Removing old user notifications.')

    const now = new Date()
    const beforeDate = new Date(now.getTime() - CONFIG.USER.NOTIFICATIONS.MAX_AGE).toISOString()

    return UserNotificationModel.removeOldNotifications(beforeDate)
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}
