import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { Account } from '../shared-main/account/account.model'

export type AccountBlockBadgeInput = Partial<
  Pick<
    Account,
    | 'mutedByUser'
    | 'mutedServerByUser'
    | 'mutedByInstance'
    | 'mutedByInstanceSubscription'
    | 'mutedServerByInstance'
    | 'mutedServerByInstanceSubscription'
  >
>

@Component({
  selector: 'my-account-block-badges',
  styleUrls: [ './account-block-badges.component.scss' ],
  templateUrl: './account-block-badges.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  host: {
    '[class.empty]': 'empty()',
    '[class.small]': 'small()'
  },
  imports: []
})
export class AccountBlockBadgesComponent {
  readonly account = input.required<AccountBlockBadgeInput>()

  readonly platformOnly = input(false, { transform: booleanAttribute })
  readonly small = input(false, { transform: booleanAttribute })

  readonly visible = computed(() => {
    const account = this.account()
    const platformOnly = this.platformOnly()

    return {
      muted: !!(account.mutedByUser || (platformOnly && account.mutedByInstance)),
      serverMuted: !!(account.mutedServerByUser || (platformOnly && account.mutedServerByInstance)),
      mutedByInstance: !platformOnly && !!account.mutedByInstance,
      serverMutedByInstance: !platformOnly && !!account.mutedServerByInstance
    }
  })

  // Hide the host when there is nothing to display
  readonly empty = computed(() => !Object.values(this.visible()).some(v => v))

  getSubscriptionTitle (subscriptionName: string | undefined) {
    if (!subscriptionName) return undefined

    return $localize`Muted by subscription "${subscriptionName}"`
  }
}
