import { createLogger } from '../../helpers/logger.js'
import { CONFIG } from '../../initializers/config.js'
import { SCHEDULER_INTERVALS_MS } from '../../initializers/constants.js'
import { OAuthTokenModel } from '../../models/oauth/oauth-token.js'
import { AbstractScheduler } from './abstract-scheduler.js'

const logger = createLogger('schedulers')

export class RemoveExpiredOAuthTokensScheduler extends AbstractScheduler {
  private static instance: AbstractScheduler

  protected schedulerIntervalMs = SCHEDULER_INTERVALS_MS.REMOVE_EXPIRED_OAUTH_TOKENS

  private constructor () {
    super({ randomRunOnEnable: true })
  }

  protected internalExecute () {
    if (CONFIG.OAUTH2.EXPIRED_TOKENS.MAX_AGE === -1) return

    logger.info('Removing expired OAuth tokens.')

    const now = new Date()
    const beforeDate = new Date(now.getTime() - CONFIG.OAUTH2.EXPIRED_TOKENS.MAX_AGE).toISOString()

    return OAuthTokenModel.removeExpiredTokens(beforeDate)
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}
