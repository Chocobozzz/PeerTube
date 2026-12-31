import { createLogger } from '@server/helpers/logger.js'
import { OAuthTokenModel } from '@server/models/oauth/oauth-token.js'
import { SCHEDULER_INTERVALS_MS } from '../../initializers/constants.js'
import { AbstractScheduler } from './abstract-scheduler.js'
import { isProdInstance } from '@peertube/peertube-node-utils'

const logger = createLogger('schedulers')

type UpdatePayload = {
  lastActivityDate: Date
  lastActivityIP: string
  lastActivityDevice: string
}

export class UpdateTokenSessionScheduler extends AbstractScheduler {
  private static instance: UpdateTokenSessionScheduler

  protected schedulerIntervalMs = SCHEDULER_INTERVALS_MS.UPDATE_TOKEN_SESSION

  private toUpdate = new Map<number, UpdatePayload>()

  private constructor () {
    super({ randomRunOnEnable: false })
  }

  addToUpdate (id: number, payload: UpdatePayload) {
    this.toUpdate.set(id, payload)
  }

  protected async internalExecute () {
    // Log only on production instances to reduce noise on development/test instances
    if (isProdInstance()) logger.debug('Running update token session scheduler')

    if (this.toUpdate.size === 0) return

    const activities = Array.from(this.toUpdate, ([ id, payload ]) => ({ id, ...payload }))
    this.toUpdate = new Map()

    await OAuthTokenModel.updateSessionActivities(activities)
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}
