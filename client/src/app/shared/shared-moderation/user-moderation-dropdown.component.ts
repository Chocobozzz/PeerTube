import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnChanges, inject, input, output, viewChild } from '@angular/core'
import { AuthService, ConfirmService, HooksService, Notifier, UserService } from '@app/core'
import { getDisplayHandle, getDisplayHost } from '@app/helpers'
import { BulkRemoveCommentsOfBody, User, UserRight } from '@peertube/peertube-models'
import { Account } from '../shared-main/account/account.model'
import { ActionDropdownComponent, DropdownAction } from '../shared-main/buttons/action-dropdown.component'
import { UserAdminService } from '../shared-users/user-admin.service'
import { BlocklistService } from './blocklist.service'
import { BulkService } from './bulk.service'
import { buildMuteHostsLabel } from './mute-labels'
import { UserBanModalComponent } from './user-ban-modal.component'

export type AccountMutedStatus = Pick<
  Account,
  'id' | 'nameWithHost' | 'host' | 'userId' | 'mutedByInstance' | 'mutedByUser' | 'mutedServerByInstance' | 'mutedServerByUser'
>

export type UserModerationDisplayType = {
  myAccount?: boolean
  instanceAccount?: boolean
  instanceUser?: boolean
}

@Component({
  selector: 'my-user-moderation-dropdown',
  templateUrl: './user-moderation-dropdown.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [ UserBanModalComponent, ActionDropdownComponent ]
})
export class UserModerationDropdownComponent implements OnChanges {
  private cd = inject(ChangeDetectorRef)
  private authService = inject(AuthService)
  private notifier = inject(Notifier)
  private confirmService = inject(ConfirmService)
  private userAdminService = inject(UserAdminService)
  private blocklistService = inject(BlocklistService)
  private bulkService = inject(BulkService)
  private userService = inject(UserService)
  private hooks = inject(HooksService)

  readonly userBanModal = viewChild<UserBanModalComponent>('userBanModal')

  readonly user = input<User>(undefined)
  readonly account = input<AccountMutedStatus>(undefined)
  readonly prependActions = input<DropdownAction<{
    user: User
    account: AccountMutedStatus
  }>[]>(undefined)

  readonly buttonSize = input<'normal' | 'small'>('normal')
  readonly buttonStyled = input(true)
  readonly placement = input('right-top right-bottom auto')
  readonly label = input<string>(undefined)
  readonly container = input<'body' | undefined>(undefined)

  readonly displayOptions = input<UserModerationDisplayType>({
    myAccount: true,
    instanceAccount: true,
    instanceUser: true
  })

  readonly userChanged = output()
  readonly userDeleted = output()

  userActions: DropdownAction<{ user: User, account: AccountMutedStatus }>[][] = []

  ngOnChanges () {
    this.buildActions()
  }

  openBanUserModal (user: User) {
    if (user.username === 'root') {
      this.notifier.error($localize`You cannot ban root.`)
      return
    }

    this.userBanModal().openModal(user)
  }

  onUserBanned ({ muted }: { muted: boolean }) {
    if (muted) this.account().mutedByInstance = true

    this.emitUserChanged()
  }

  async unbanUser (user: User) {
    const res = await this.confirmService.confirm($localize`Do you really want to unban ${user.username}?`, $localize`Unban`)
    if (res === false) return

    this.userAdminService.unbanUsers(user)
      .subscribe({
        next: () => {
          this.notifier.success($localize`User ${user.username} unbanned.`)
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  async removeUser (user: User) {
    if (user.username === 'root') {
      this.notifier.error($localize`You cannot delete root.`)
      return
    }

    const message = $localize`Their videos will be deleted and their comments will be marked as deleted.` + ' ' +
      $localize`You won't be able to create another user or channel with <strong>${user.username}</strong> username!`
    const res = await this.confirmService.confirm(message, $localize`Delete ${user.username}`)
    if (res === false) return

    this.userAdminService.removeUsers(user)
      .subscribe({
        next: () => {
          this.notifier.success($localize`User ${user.username} deleted.`)
          this.emitUserDeleted()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  setEmailAsVerified (user: User) {
    this.userAdminService.updateUser(user.id, { emailVerified: true })
      .subscribe({
        next: () => {
          this.notifier.success($localize`User ${user.username} email set as verified`)
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  resendVerificationEmail (user: User) {
    this.userService.askSendVerifyEmail(user.email)
      .subscribe({
        next: () => {
          this.notifier.success($localize`Verification email sent to ${user.email}`)
        },

        error: err => this.notifier.handleError(err)
      })
  }

  blockAccountByUser (account: AccountMutedStatus) {
    this.blocklistService.blockAccountByUser(account)
      .subscribe({
        next: () => {
          this.notifier.success(
            $localize`Account ${getDisplayHandle(account.nameWithHost)} muted: you will no longer see their videos and comments.`
          )

          this.account().mutedByUser = true
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  unblockAccountByUser (account: AccountMutedStatus) {
    this.blocklistService.unblockAccountByUser(account)
      .subscribe({
        next: () => {
          this.notifier.success($localize`Account ${getDisplayHandle(account.nameWithHost)} unmuted.`)

          this.account().mutedByUser = false
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  blockServerByUser (host: string) {
    this.blocklistService.blockServerByUser(host)
      .subscribe({
        next: () => {
          this.notifier.success($localize`${getDisplayHost(host)} muted: you will no longer see videos and comments from this platform.`)

          this.account().mutedServerByUser = true
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  unblockServerByUser (host: string) {
    this.blocklistService.unblockServerByUser(host)
      .subscribe({
        next: () => {
          this.notifier.success($localize`${getDisplayHost(host)} unmuted.`)

          this.account().mutedServerByUser = false
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  blockAccountByInstance (account: AccountMutedStatus) {
    this.blocklistService.blockAccountByInstance(account)
      .subscribe({
        next: () => {
          this.notifier.success($localize`Account ${getDisplayHandle(account.nameWithHost)} muted for everyone on your platform.`)

          this.account().mutedByInstance = true
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  unblockAccountByInstance (account: AccountMutedStatus) {
    this.blocklistService.unblockAccountByInstance(account)
      .subscribe({
        next: () => {
          this.notifier.success($localize`Account ${getDisplayHandle(account.nameWithHost)} unmuted for everyone on your platform.`)

          this.account().mutedByInstance = false
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  blockServerByInstance (host: string) {
    this.blocklistService.blockServerByInstance(host)
      .subscribe({
        next: () => {
          this.notifier.success($localize`${getDisplayHost(host)} muted for everyone on your platform.`)

          this.account().mutedServerByInstance = true
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  unblockServerByInstance (host: string) {
    this.blocklistService.unblockServerByInstance(host)
      .subscribe({
        next: () => {
          this.notifier.success($localize`${getDisplayHost(host)} unmuted for everyone on your platform.`)

          this.account().mutedServerByInstance = false
          this.emitUserChanged()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  async bulkRemoveCommentsOf (body: BulkRemoveCommentsOfBody) {
    const message = $localize`Are you sure you want to remove all the comments of this account?`
    const res = await this.confirmService.confirm(message, $localize`Delete account comments`)
    if (res === false) return

    this.bulkService.removeCommentsOf(body)
      .subscribe({
        next: () => {
          this.notifier.success($localize`Will remove comments of this account (may take several minutes).`)
        },

        error: err => this.notifier.handleError(err)
      })
  }

  getRouterUserEditLink (user: User) {
    return [ '/admin', 'overview', 'users', 'update', user.id ]
  }

  // We mutate the account object above, and our OnPush parent may not bind our outputs, so nothing else marks this view dirty
  private emitUserChanged () {
    this.userChanged.emit()
    this.cd.markForCheck()
  }

  private emitUserDeleted () {
    this.userDeleted.emit()
    this.cd.markForCheck()
  }

  private isMyUser (user: User) {
    return this.authService.getUser().id === user?.id
  }

  private isMyAccount (account: AccountMutedStatus) {
    return this.authService.getUser().account.id === account?.id
  }

  private async buildActions () {
    const userActions: DropdownAction<{ user: User, account: AccountMutedStatus }>[][] = []

    const prependActions = this.prependActions()
    if (prependActions && prependActions.length !== 0) {
      userActions.push(prependActions)
    }

    const myAccountModerationActions = this.buildMyAccountModerationActions()
    const instanceModerationActions = this.buildInstanceModerationActions()

    if (myAccountModerationActions.length !== 0) userActions.push(myAccountModerationActions)
    if (instanceModerationActions.length !== 0) userActions.push(...instanceModerationActions)

    this.userActions = await this.hooks.wrapObject(userActions, 'moderation', 'filter:user-moderation.actions.create.result')

    this.cd.markForCheck()
  }

  private buildMyAccountModerationActions () {
    if (!this.account() || !this.displayOptions().myAccount || !this.authService.isLoggedIn()) return []

    const myAccountActions: DropdownAction<{ user: User, account: AccountMutedStatus }>[] = [
      {
        label: $localize`Only for you`,
        isHeader: true
      },
      {
        label: $localize`Mute account`,
        iconName: 'eye-close',
        isDisplayed: ({ account }) => !this.isMyAccount(account) && account.mutedByUser === false,
        handler: ({ account }) => this.blockAccountByUser(account)
      },
      {
        label: $localize`Unmute account`,
        iconName: 'eye-open',
        isDisplayed: ({ account }) => !this.isMyAccount(account) && account.mutedByUser === true,
        handler: ({ account }) => this.unblockAccountByUser(account)
      },
      {
        label: ({ account }) => buildMuteHostsLabel([ account.host ], 'mute'),
        iconName: 'globe',
        isDisplayed: ({ account }) => !account.userId && account.mutedServerByUser === false,
        handler: ({ account }) => this.blockServerByUser(account.host)
      },
      {
        label: ({ account }) => buildMuteHostsLabel([ account.host ], 'unmute'),
        iconName: 'globe',
        isDisplayed: ({ account }) => !account.userId && account.mutedServerByUser === true,
        handler: ({ account }) => this.unblockServerByUser(account.host)
      },
      {
        label: $localize`Remove comments on your videos`,
        iconName: 'message-circle',
        isDisplayed: ({ account }) => !this.isMyAccount(account),
        handler: ({ account }) => this.bulkRemoveCommentsOf({ accountName: account.nameWithHost, scope: 'my-videos' })
      }
    ]

    return myAccountActions
  }

  private buildInstanceModerationActions () {
    if (!this.authService.isLoggedIn()) return []

    const authUser = this.authService.getUser()

    const instanceActions: DropdownAction<{ user: User, account: AccountMutedStatus }>[][] = []

    const displayOptions = this.displayOptions()

    const hasManageRight = this.user() && displayOptions.instanceUser && authUser.hasRight(UserRight.MANAGE_USERS) &&
      authUser.canManageUser(this.user())

    const hasAccountBlocklistRight = this.account() && displayOptions.instanceAccount &&
      authUser.hasRight(UserRight.MANAGE_SERVER_ACCOUNTS_BLOCKLIST)
    const hasServerBlocklistRight = this.account() && displayOptions.instanceAccount &&
      authUser.hasRight(UserRight.MANAGE_SERVER_SERVERS_BLOCKLIST)
    const hasBulkRemoveCommentsRight = this.account() && displayOptions.instanceAccount &&
      authUser.hasRight(UserRight.MANAGE_ANY_VIDEO_COMMENT)

    if (hasManageRight) {
      instanceActions.push([
        { label: $localize`Manage user`, isHeader: true },

        {
          label: $localize`Edit user`,
          iconName: 'user',
          linkBuilder: ({ user }) => this.getRouterUserEditLink(user)
        },

        {
          label: $localize`Mark email as verified`,
          iconName: 'tick',
          handler: ({ user }) => this.setEmailAsVerified(user),
          isDisplayed: ({ user }) => !user.blocked && user.emailVerified !== true
        },
        {
          label: $localize`Resend verification email`,
          iconName: 'refresh',
          handler: ({ user }) => this.resendVerificationEmail(user),
          isDisplayed: ({ user }) => !user.blocked && user.emailVerified !== true && !user.pluginAuth
        }
      ])
    }

    // Platform-wide actions: account/server blocklists and ban

    if (hasAccountBlocklistRight || hasServerBlocklistRight || hasManageRight) {
      const platformActions: DropdownAction<{ user: User, account: AccountMutedStatus }>[] = [
        { label: $localize`For everyone on your platform`, isHeader: true }
      ]

      if (hasAccountBlocklistRight) {
        platformActions.push(
          {
            label: $localize`Mute account`,
            iconName: 'eye-close',
            isDisplayed: ({ account }) => !this.isMyAccount(account) && account.mutedByInstance === false,
            handler: ({ account }) => this.blockAccountByInstance(account)
          },
          {
            label: $localize`Unmute account`,
            iconName: 'eye-open',
            isDisplayed: ({ account }) => !this.isMyAccount(account) && account.mutedByInstance === true,
            handler: ({ account }) => this.unblockAccountByInstance(account)
          }
        )
      }

      if (hasServerBlocklistRight) {
        platformActions.push(
          {
            label: ({ account }) => buildMuteHostsLabel([ account.host ], 'mute'),
            iconName: 'globe',
            isDisplayed: ({ account }) => !account.userId && account.mutedServerByInstance === false,
            handler: ({ account }) => this.blockServerByInstance(account.host)
          },
          {
            label: ({ account }) => buildMuteHostsLabel([ account.host ], 'unmute'),
            iconName: 'globe',
            isDisplayed: ({ account }) => !account.userId && account.mutedServerByInstance === true,
            handler: ({ account }) => this.unblockServerByInstance(account.host)
          }
        )
      }

      if (hasManageRight) {
        platformActions.push(
          {
            label: $localize`Ban...`,
            iconName: 'user-x',
            handler: ({ user }) => this.openBanUserModal(user),
            isDisplayed: ({ user }) => !this.isMyUser(user) && !user.blocked
          },
          {
            label: $localize`Unban`,
            iconName: 'undo',
            handler: ({ user }) => this.unbanUser(user),
            isDisplayed: ({ user }) => !this.isMyUser(user) && user.blocked
          }
        )
      }

      instanceActions.push(platformActions)
    }

    const dangerActions: DropdownAction<{ user: User, account: AccountMutedStatus }>[] = []

    if (hasBulkRemoveCommentsRight) {
      dangerActions.push({
        label: $localize`Remove all comments from your platform`,
        iconName: 'message-circle',
        isDisplayed: ({ account }) => !this.isMyAccount(account),
        handler: ({ account }) => this.bulkRemoveCommentsOf({ accountName: account.nameWithHost, scope: 'instance' })
      })
    }

    if (hasManageRight) {
      dangerActions.push({
        label: $localize`Delete user`,
        iconName: 'delete',
        isDisplayed: ({ user }) => !this.isMyUser(user),
        handler: ({ user }) => this.removeUser(user)
      })
    }

    if (dangerActions.length !== 0) instanceActions.push(dangerActions)

    return instanceActions
  }
}
