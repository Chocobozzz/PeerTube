import { createLogger } from '@server/helpers/logger.js'
import { getAbuseIdentifier } from '@server/lib/activitypub/url.js'
import { UserModel } from '@server/models/user/user.js'
import { MUserDefault, MUserWithNotificationSetting } from '@server/types/models/index.js'
import { AbstractNewAbuseMessage } from './abstract-new-abuse-message.js'

const logger = createLogger()

export class NewAbuseMessageForReporter extends AbstractNewAbuseMessage {
  private reporter: MUserDefault

  async prepare () {
    // Only notify our users
    if (this.abuse.ReporterAccount?.isLocal() !== true) return

    await this.loadMessageAccount()

    // No reporter for plugin reports
    const reporter = await UserModel.loadByAccountActorId(this.abuse.ReporterAccount.Actor.id)
    if (!reporter) return

    // Don't notify my own message
    if (reporter.Account.id === this.message.accountId) return

    this.reporter = reporter
  }

  log () {
    logger.info('Notifying reporter of new abuse message on %s.', getAbuseIdentifier(this.abuse))
  }

  getTargetUsers () {
    if (!this.reporter) return []

    return [ this.reporter ]
  }

  createEmail (user: MUserWithNotificationSetting) {
    const to = { email: user.email, language: user.getLanguage() }

    return this.createEmailFor(to, 'reporter')
  }
}
