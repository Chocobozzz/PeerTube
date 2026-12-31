import { UserNotificationType } from '@peertube/peertube-models'
import { t } from '@server/helpers/i18n.js'
import { createLogger } from '@server/helpers/logger.js'
import { WEBSERVER } from '@server/initializers/constants.js'
import { MUserWithNotificationSetting } from '@server/types/models/index.js'
import { AbstractRequestChangeOwnership } from './abstract-request-change-ownership.js'

const logger = createLogger()

export class RequestVideoChangeOwnership extends AbstractRequestChangeOwnership {
  log () {
    logger.info('Notifying %s of ownership request for video %s.', this.user.username, this.payload.Video.url)
  }

  protected getNotificationType () {
    return UserNotificationType.VIDEO_OWNERSHIP_CHANGED_REQUEST
  }

  createEmail (user: MUserWithNotificationSetting) {
    const language = user.getLanguage()
    const to = { email: user.email, language }

    return {
      to,
      subject: t('A video ownership change request is waiting for you', language),
      text: t('{initiator} wants to transfer ownership of {videoName} to you.', language, {
        initiator: this.payload.Initiator.getDisplayName(),
        videoName: this.payload.Video.name
      }),
      action: {
        text: t('Review the request', language),
        url: WEBSERVER.URL + '/my-library/ownership'
      }
    }
  }
}
