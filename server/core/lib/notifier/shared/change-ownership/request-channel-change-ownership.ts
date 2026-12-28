import { UserNotificationType } from '@peertube/peertube-models'
import { t } from '@server/helpers/i18n.js'
import { createLogger } from '@server/helpers/logger.js'
import { WEBSERVER } from '@server/initializers/constants.js'
import { MUserWithNotificationSetting } from '@server/types/models/index.js'
import { AbstractRequestChangeOwnership } from './abstract-request-change-ownership.js'

const logger = createLogger()

export class RequestChannelChangeOwnership extends AbstractRequestChangeOwnership {
  log () {
    logger.info('Notifying %s of ownership request for channel %s.', this.user.username, this.payload.VideoChannel.Actor.preferredUsername)
  }

  protected getNotificationType () {
    return UserNotificationType.CHANNEL_OWNERSHIP_CHANGED_REQUEST
  }

  createEmail (user: MUserWithNotificationSetting) {
    const language = user.getLanguage()
    const to = { email: user.email, language }

    return {
      to,
      subject: t('A channel ownership change request is waiting for you', language),
      text: t('{initiator} wants to transfer ownership of channel {channelName} to you.', language, {
        initiator: this.payload.Initiator.getDisplayName(),
        channelName: this.payload.VideoChannel.name
      }),
      action: {
        text: t('Review the request', language),
        url: WEBSERVER.URL + '/my-account/notifications'
      }
    }
  }
}
