import { UserNotificationSettingValue, UserNotificationType_Type } from '@peertube/peertube-models'
import { AccountBlocklistModel } from '@server/models/blocklist/account-blocklist.js'
import { UserModel } from '@server/models/user/user.js'
import { MUserDefault, MUserWithNotificationSetting } from '@server/types/models/index.js'
import { MChangeOwnershipFull } from '@server/types/models/video/change-ownership.js'
import { AbstractNotification } from '../common/abstract-notification.js'
import { buildChangeOwnershipNotification } from './change-ownership-utils.js'

export abstract class AbstractRequestChangeOwnership extends AbstractNotification<MChangeOwnershipFull> {
  protected user: MUserDefault
  private channelAccountMuted: boolean

  async prepare () {
    this.user = await UserModel.loadByAccountId(this.payload.nextOwnerAccountId)
    if (!this.user) return

    const hash = await AccountBlocklistModel.isAccountMutedByAccounts([ this.user.Account.id ], this.payload.initiatorAccountId)
    this.channelAccountMuted = hash[this.user.Account.id] === true
  }

  isDisabled () {
    return false
  }

  getSetting (_user: MUserWithNotificationSetting) {
    if (this.channelAccountMuted) return UserNotificationSettingValue.NONE

    return UserNotificationSettingValue.WEB | UserNotificationSettingValue.EMAIL
  }

  getTargetUsers () {
    if (!this.user) return []

    return [ this.user ]
  }

  createNotification (user: MUserWithNotificationSetting) {
    return buildChangeOwnershipNotification({
      user,
      payload: this.payload,
      notificationType: this.getNotificationType()
    })
  }

  protected abstract getNotificationType (): UserNotificationType_Type
}
