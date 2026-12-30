import { ChangeDetectionStrategy, Component, OnInit, inject, viewChild } from '@angular/core'
import { DomSanitizer, SafeHtml } from '@angular/platform-browser'
import { RouterLink } from '@angular/router'
import { ConfirmService, MarkdownService, Notifier, ServerService } from '@app/core'
import { formatICU } from '@app/helpers'
import { AdvancedFilterDef } from '@app/shared/shared-forms/advanced-input-filter.component'
import { ModerationCommentModalComponent } from '@app/shared/shared-moderation/moderation-comment-modal.component'
import { buildDropdownSimpleAndBulkActions } from '@app/shared/shared-main/buttons/action-dropdown-helpers'
import { PTDatePipe } from '@app/shared/shared-main/common/date.pipe'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap'
import {
  ResultList,
  UserRegistration as UserRegistrationServer,
  UserRegistrationState,
  UserRegistrationStateType
} from '@peertube/peertube-models'
import { switchMap } from 'rxjs'
import { GlobalIconComponent } from '../../../shared/shared-icons/global-icon.component'
import { ActionDropdownComponent, DropdownAction } from '../../../shared/shared-main/buttons/action-dropdown.component'
import { NumberFormatterPipe } from '../../../shared/shared-main/common/number-formatter.pipe'
import { DataLoaderOptionsBase, TableColumnInfo, TableComponent } from '../../../shared/shared-tables/table.component'
import { UserEmailInfoComponent } from '../../shared/user-email-info.component'
import { AdminRegistrationService } from './admin-registration.service'
import { ProcessRegistrationModalComponent } from './process-registration-modal.component'

type UserRegistration = UserRegistrationServer & {
  registrationReasonHTML?: SafeHtml
  moderationResponseHTML?: SafeHtml
  moderationCommentHTML?: SafeHtml
}
type ColumnName =
  | 'account'
  | 'email'
  | 'channel'
  | 'registrationReason'
  | 'state'
  | 'moderationResponse'
  | 'moderationEmailSent'
  | 'moderationComment'
  | 'createdAt'
  | 'processedAt'
type DataLoaderParameter = Parameters<RegistrationListComponent['_dataLoader']>[0]

@Component({
  selector: 'my-registration-list',
  templateUrl: './registration-list.component.html',
  styleUrls: [ '../../../shared/shared-moderation/moderation.scss', './registration-list.component.scss' ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    RouterLink,
    GlobalIconComponent,
    ActionDropdownComponent,
    NgbTooltip,
    UserEmailInfoComponent,
    ProcessRegistrationModalComponent,
    ModerationCommentModalComponent,
    PTDatePipe,
    NumberFormatterPipe,
    TableComponent
  ]
})
export class RegistrationListComponent implements OnInit {
  private server = inject(ServerService)
  private notifier = inject(Notifier)
  private domSanitizer = inject(DomSanitizer)
  private markdownRenderer = inject(MarkdownService)
  private confirmService = inject(ConfirmService)
  private adminRegistrationService = inject(AdminRegistrationService)

  readonly processRegistrationModal = viewChild<ProcessRegistrationModalComponent>('processRegistrationModal')
  readonly moderationCommentModal = viewChild<ModerationCommentModalComponent>('moderationCommentModal')
  readonly table = viewChild<TableComponent<UserRegistration, DataLoaderOptionsBase, ColumnName>>('table')

  registrationActions: DropdownAction<UserRegistration>[][] = []
  bulkActions: DropdownAction<UserRegistration[]>[][] = []

  requiresEmailVerification: boolean

  columns: TableColumnInfo<ColumnName>[] = [
    { id: 'account', label: $localize`Account`, sortable: false },
    { id: 'email', label: $localize`Email`, sortable: false },
    { id: 'channel', label: $localize`Channel`, sortable: false },
    { id: 'registrationReason', label: $localize`Registration reason`, sortable: false },
    { id: 'state', label: $localize`State`, sortable: true },
    { id: 'moderationResponse', label: $localize`Moderation response`, sortable: false },
    { id: 'moderationEmailSent', label: $localize`Email sent`, sortable: false },
    { id: 'moderationComment', label: $localize`Internal note`, sortable: false },
    { id: 'createdAt', label: $localize`Requested on`, sortable: true },
    { id: 'processedAt', label: $localize`Processed on`, sortable: true }
  ]

  dataLoader: typeof this._dataLoader

  defaultInputFilterValues: Partial<DataLoaderParameter> = { state: UserRegistrationState.PENDING }

  inputFilters: AdvancedFilterDef<DataLoaderParameter>[] = [
    {
      type: 'options',
      key: 'state',
      title: $localize`Registration state`,
      options: [
        { value: 'all', label: $localize`All registrations` },
        { value: UserRegistrationState.ACCEPTED, label: $localize`Accepted registrations` },
        { value: UserRegistrationState.REJECTED, label: $localize`Rejected registrations` },
        { value: UserRegistrationState.PENDING, label: $localize`Pending registrations` }
      ]
    },
    {
      type: 'options',
      key: 'emailVerified',
      title: $localize`Email verification`,
      options: [
        { value: 'all', label: $localize`All` },
        { value: true, label: $localize`Verified` },
        { value: false, label: $localize`Not verified` }
      ]
    }
  ]

  constructor () {
    this.dataLoader = this._dataLoader.bind(this)

    const { simpleActions, bulkActions } = buildDropdownSimpleAndBulkActions<UserRegistration>([
      [
        {
          label: () => $localize`Accept and create account...`,
          handler: registrations => this.openRegistrationRequestProcessModal(registrations, 'accept'),
          isDisplayed: registration =>
            registration.state.id === UserRegistrationState.PENDING || registration.state.id === UserRegistrationState.REJECTED,
          enableBulk: true
        },
        {
          label: () => $localize`Reject registration...`,
          handler: registrations => this.openRegistrationRequestProcessModal(registrations, 'reject'),
          isDisplayed: registration => registration.state.id === UserRegistrationState.PENDING,
          enableBulk: true
        }
      ],
      [
        {
          label: () => $localize`Set internal note...`,
          handler: registrations => this.openModerationCommentModal(registrations),
          enableBulk: true
        }
      ],
      [
        {
          label: () => $localize`Remove`,
          handler: registrations => this.removeRegistrations(registrations),
          enableBulk: true
        }
      ]
    ])

    this.registrationActions = simpleActions
    this.bulkActions = bulkActions
  }

  ngOnInit () {
    this.server.getConfig()
      .subscribe(config => {
        this.requiresEmailVerification = config.signup.requiresEmailVerification
      })
  }

  isRegistrationAccepted (registration: UserRegistration) {
    return registration.state.id === UserRegistrationState.ACCEPTED
  }

  isRegistrationRejected (registration: UserRegistration) {
    return registration.state.id === UserRegistrationState.REJECTED
  }

  openModerationCommentModal (registrations: UserRegistration[]) {
    this.moderationCommentModal().openModal({
      currentComments: registrations.map(r => r.moderationComment),
      save: moderationComment => this.adminRegistrationService.updateRegistrations(registrations, { moderationComment })
    })
  }

  onRegistrationProcessed () {
    this.table().loadData()
  }

  getPreviousRejectionsLabel (registration: UserRegistration) {
    return formatICU(
      $localize`{count, plural, =1 {Previously rejected once} other {Previously rejected {count} times}}`,
      { count: registration.previousRejections.length }
    )
  }

  getStateFilterTitle (stateLabel: string) {
    return $localize`Filter by state: ${stateLabel}`
  }

  private _dataLoader (options: DataLoaderOptionsBase & { state?: UserRegistrationStateType, emailVerified?: boolean }) {
    const { state, ...restOptions } = options

    let stateOneOf: UserRegistrationStateType[]

    if (state) stateOneOf = [ state ]

    return this.adminRegistrationService.listRegistrations({ ...restOptions, stateOneOf })
      .pipe(
        switchMap(async (resultList: ResultList<UserRegistration>) => {
          for (const registration of resultList.data) {
            registration.registrationReasonHTML = await this.toHtml(registration.registrationReason)
            registration.moderationResponseHTML = await this.toHtml(registration.moderationResponse)
            registration.moderationCommentHTML = await this.toHtml(registration.moderationComment)
          }

          return resultList
        })
      )
  }

  private openRegistrationRequestProcessModal (registrations: UserRegistration | UserRegistration[], mode: 'accept' | 'reject') {
    this.processRegistrationModal().openModal(registrations, mode)
  }

  private async removeRegistrations (registrations: UserRegistration[]) {
    const icuParams = { count: registrations.length, username: registrations[0].username }

    const message = formatICU(
      $localize`Do you really want to delete {count, plural, =1 {{username} registration request?} other {{count} registration requests?}}`,
      icuParams
    ) + ' ' + $localize`They will be able to register again.`

    const res = await this.confirmService.confirm(message, $localize`Delete`)
    if (res === false) return

    this.adminRegistrationService.removeRegistrations(registrations)
      .subscribe({
        next: () => {
          const message = formatICU(
            $localize`Removed {count, plural, =1 {{username} registration request} other {{count} registration requests}}`,
            icuParams
          )

          this.notifier.success(message)
          this.table().loadData()
        },

        error: err => this.notifier.handleError(err)
      })
  }

  private async toHtml (text: string) {
    // Already sanitized by MarkdownService
    return this.domSanitizer.bypassSecurityTrustHtml(await this.markdownRenderer.textMarkdownToHTML({ markdown: text }))
  }
}
