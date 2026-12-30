import { Directive, OnInit } from '@angular/core'
import { getVideoQuotaDailyOptions, getVideoQuotaOptions } from '@app/+admin/shared/user-quota-options'
import { AuthService, ScreenService, ServerService, User } from '@app/core'
import { AdminConfigService } from '@app/shared/shared-admin/admin-config.service'
import { FormReactive } from '@app/shared/shared-forms/form-reactive'
import { peertubeTranslate, USER_ROLE_LABELS } from '@peertube/peertube-core-utils'
import { AbuseState, HTMLServerConfig, UserAdminFlag, UserRole } from '@peertube/peertube-models'
import { SelectOptionsItem } from '../../../../../types/select-options-item.model'

@Directive()
export abstract class UserEdit extends FormReactive implements OnInit {
  videoQuotaOptions: SelectOptionsItem[] = []
  videoQuotaDailyOptions: SelectOptionsItem[] = []
  username: string
  user: User

  roles: { value: string, label: string }[] = []

  readonly abuseStateAccepted = AbuseState.ACCEPTED

  protected serverConfig: HTMLServerConfig

  protected abstract serverService: ServerService
  protected abstract configService: AdminConfigService
  protected abstract screenService: ScreenService
  protected abstract auth: AuthService
  abstract isCreation (): boolean
  abstract getFormButtonTitle (): string

  ngOnInit () {
    this.serverConfig = this.serverService.getHTMLConfig()

    this.buildRoles()
  }

  get subscribersCount () {
    const forAccount = this.user
      ? this.user.account.followersCount
      : 0
    const forChannels = this.user
      ? this.user.videoChannels.map(c => c.followersCount).reduce((a, b) => a + b, 0)
      : 0
    return forAccount + forChannels
  }

  getAuthPlugins () {
    return this.serverConfig.plugin.registeredIdAndPassAuths.map(p => p.npmName)
      .concat(this.serverConfig.plugin.registeredExternalAuths.map(p => p.npmName))
  }

  buildRoles () {
    const authUser = this.auth.getUser()

    this.serverService.getServerLocale()
      .subscribe(translations => {
        if (authUser.role.id === UserRole.ADMINISTRATOR) {
          this.roles = Object.entries(USER_ROLE_LABELS)
            .map(([ key, value ]) => ({ value: key.toString(), label: peertubeTranslate(value, translations) }))
          return
        }

        this.roles = [
          { value: UserRole.USER.toString(), label: peertubeTranslate(USER_ROLE_LABELS[UserRole.USER], translations) }
        ]
      })
  }

  displayPasswordZone () {
    if (this.isCreation()) return false
    if (!this.user) return false
    if (this.user.pluginAuth) return false
    if (this.auth.getUser().id === this.user.id) return false

    return true
  }

  displayTokenSessions () {
    if (this.isCreation()) return false
    if (!this.user) return false

    return true
  }

  resetPassword () {
    return
  }

  disableTwoFactorAuth () {
    return
  }

  getUserVideoQuota () {
    return this.form.value['videoQuota']
  }

  getInstanceMaxVideoChannels () {
    return this.serverConfig.videoChannels.maxPerUser
  }

  getEffectiveMaxVideoChannels () {
    const value = this.form?.get('maxVideoChannels')?.value
    if (value === null || value === undefined || value === '') {
      return this.getInstanceMaxVideoChannels()
    }

    const parsed = parseInt(value, 10)
    return isNaN(parsed) ? this.getInstanceMaxVideoChannels() : parsed
  }

  canSetChannelName () {
    return this.isCreation() && this.getEffectiveMaxVideoChannels() > 0
  }

  protected parseMaxVideoChannels (value: any): number | null {
    if (value === null || value === undefined || value === '') return null

    return parseInt(value, 10)
  }

  protected buildAdminFlags (formValue: any) {
    return formValue.byPassAutoBlock ? UserAdminFlag.BYPASS_VIDEO_AUTO_BLACKLIST : UserAdminFlag.NONE
  }

  protected buildQuotaOptions () {
    this.videoQuotaOptions = getVideoQuotaOptions()
    this.videoQuotaDailyOptions = getVideoQuotaDailyOptions()
  }
}
