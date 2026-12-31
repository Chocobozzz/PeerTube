import { NgClass } from '@angular/common'
import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, viewChild } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { Notifier } from '@app/core'
import { formatICU } from '@app/helpers'
import { FormReactive } from '@app/shared/shared-forms/form-reactive'
import { FormReactiveService } from '@app/shared/shared-forms/form-reactive.service'
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap'
import { Observable } from 'rxjs'
import { ABUSE_MODERATION_COMMENT_VALIDATOR } from '../form-validators/abuse-validators'
import { BuildFormValidator } from '../form-validators/form-validator.model'
import { REGISTRATION_MODERATION_COMMENT_VALIDATOR } from '../form-validators/user-validators'
import { VIDEO_BLOCK_INTERNAL_NOTE_VALIDATOR } from '../form-validators/video-block-validators'
import { GlobalIconComponent } from '../shared-icons/global-icon.component'

export type ModerationCommentKind = 'abuse' | 'registration' | 'video-block'

type Wording = {
  validator: BuildFormValidator
  label: string
  placeholder?: string
  title: (count: number) => string
  description?: (count: number) => string
  submit: (count: number) => string
  success: (count: number) => string
}

const WORDINGS: { [kind in ModerationCommentKind]: Wording } = {
  'abuse': {
    validator: ABUSE_MODERATION_COMMENT_VALIDATOR,
    label: $localize`Internal note`,
    title: count => formatICU($localize`{count, plural, =1 {Internal note} other {Internal note of {count} reports}}`, { count }),
    description: count =>
      count > 1
        ? $localize`This note will be set on all selected reports and can only be seen by moderators.`
        : $localize`This note can only be seen by you or the other moderators.`,
    submit: count => formatICU($localize`{count, plural, =1 {Update this note} other {Update all notes}}`, { count }),
    success: count => formatICU($localize`{count, plural, =1 {Internal note updated.} other {{count} internal notes updated.}}`, { count })
  },

  'registration': {
    validator: REGISTRATION_MODERATION_COMMENT_VALIDATOR,
    label: $localize`Internal note`,
    title: count => formatICU($localize`{count, plural, =1 {Internal note} other {Internal note of {count} registrations}}`, { count }),
    description: count =>
      count > 1
        ? $localize`This note will be set on all selected registrations and can only be seen by moderators.`
        : $localize`This note can only be seen by you or the other moderators. Leave empty to remove it.`,
    submit: count => formatICU($localize`{count, plural, =1 {Update this note} other {Update all notes}}`, { count }),
    success: count => formatICU($localize`{count, plural, =1 {Internal note updated.} other {{count} internal notes updated.}}`, { count })
  },

  'video-block': {
    validator: VIDEO_BLOCK_INTERNAL_NOTE_VALIDATOR,
    label: $localize`Internal note`,
    placeholder: $localize`Internal note...`,
    title: count =>
      count === 1
        ? $localize`Set internal note`
        : formatICU($localize`Set internal note for {count} videos`, { count }),
    submit: () => $localize`Save`,
    success: count => formatICU($localize`{count, plural, =1 {Internal note updated} other {{count} internal notes updated}}`, { count })
  }
}

@Component({
  selector: 'my-moderation-comment-modal',
  templateUrl: './moderation-comment-modal.component.html',
  styleUrls: [ './moderation-comment-modal.component.scss' ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [ GlobalIconComponent, FormsModule, ReactiveFormsModule, NgClass ]
})
export class ModerationCommentModalComponent extends FormReactive implements OnInit {
  protected formReactiveService = inject(FormReactiveService)
  private modalService = inject(NgbModal)
  private notifier = inject(Notifier)

  readonly kind = input.required<ModerationCommentKind>()

  readonly modal = viewChild<NgbModal>('modal')
  readonly commentUpdated = output<string>()

  count = 0
  saving = false

  private save: (moderationComment: string) => Observable<unknown>
  private openedModal: NgbModalRef

  ngOnInit () {
    this.buildForm({
      moderationComment: this.getWording().validator
    })
  }

  /**
   * The modal only collects the comment: `save` sends it to the server for every selected entity.
   */
  openModal (options: {
    currentComments: string[]
    save: (comment: string) => Observable<unknown>
  }) {
    const { currentComments, save } = options

    this.count = currentComments.length
    this.save = save

    this.openedModal = this.modalService.open(this.modal(), { centered: true })

    this.form.patchValue({
      moderationComment: this.count === 1
        ? currentComments[0]
        : ''
    })
  }

  hide () {
    // Don't reset count: the title and the submit label are still displayed during the closing animation
    this.save = undefined
    this.openedModal.close()
    this.form.reset()
  }

  getWording () {
    return WORDINGS[this.kind()]
  }

  updateComment () {
    if (this.saving) return

    const moderationComment: string = this.form.value.moderationComment || ''
    const count = this.count

    this.saving = true

    this.save(moderationComment)
      .subscribe({
        next: () => {
          this.saving = false
          this.notifier.success(this.getWording().success(count))

          this.commentUpdated.emit(moderationComment)
          this.hide()
        },

        error: err => {
          this.saving = false
          this.notifier.handleError(err)
        }
      })
  }
}
