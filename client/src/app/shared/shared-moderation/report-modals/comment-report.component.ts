import { NgClass } from '@angular/common'
import { Component, OnInit, inject, input, viewChild, ChangeDetectionStrategy } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { Notifier } from '@app/core'
import { ABUSE_REASON_VALIDATOR } from '@app/shared/form-validators/abuse-validators'
import { FormReactive } from '@app/shared/shared-forms/form-reactive'
import { FormReactiveService } from '@app/shared/shared-forms/form-reactive.service'
import { VideoComment } from '@app/shared/shared-video-comment/video-comment.model'
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap'
import { abusePredefinedReasonsMap } from '@peertube/peertube-core-utils'
import { AbusePredefinedReasonsString } from '@peertube/peertube-models'
import { PeertubeCheckboxComponent } from '../../shared-forms/peertube-checkbox.component'
import { GlobalIconComponent } from '../../shared-icons/global-icon.component'
import { PeerTubeTemplateDirective } from '../../shared-main/common/peertube-template.directive'
import { AbuseService } from '../abuse.service'

@Component({
  selector: 'my-comment-report',
  templateUrl: './report.component.html',
  styleUrls: [ './report.component.scss' ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    GlobalIconComponent,
    FormsModule,
    ReactiveFormsModule,
    PeertubeCheckboxComponent,
    PeerTubeTemplateDirective,
    NgClass
  ]
})
export class CommentReportComponent extends FormReactive implements OnInit {
  protected formReactiveService = inject(FormReactiveService)
  private modalService = inject(NgbModal)
  private abuseService = inject(AbuseService)
  private notifier = inject(Notifier)

  readonly comment = input<VideoComment>(null)
  readonly videoUUID = input<string>(undefined)
  readonly videoPassword = input<string>(undefined)

  readonly modal = viewChild<NgbModal>('modal')

  modalTitle: string
  error: string = null
  predefinedReasons: { id: AbusePredefinedReasonsString, label: string, description?: string, help?: string }[] = []

  private openedModal: NgbModalRef

  get currentHost () {
    return window.location.host
  }

  get originHost () {
    if (this.isRemote()) {
      return this.comment().account.host
    }

    return ''
  }

  ngOnInit () {
    this.modalTitle = $localize`Report comment`

    this.buildForm({
      reason: ABUSE_REASON_VALIDATOR,
      predefinedReasons: Object.fromEntries(Object.keys(abusePredefinedReasonsMap).map(k => [ k, null as any ]))
    })

    this.predefinedReasons = this.abuseService.getPredefinedReasons('comment')
  }

  show () {
    this.openedModal = this.modalService.open(this.modal(), { centered: true, keyboard: false, size: 'lg' })
  }

  hide () {
    this.openedModal.close()
    this.openedModal = null
  }

  report () {
    const reason = this.form.get('reason').value
    const predefinedReasons = Object.entries(this.form.get('predefinedReasons').value)
      .filter(([ , checked ]) => !!checked)
      .map(([ reason ]) => reason) as AbusePredefinedReasonsString[]

    this.abuseService.reportVideo({
      reason,
      predefinedReasons,
      comment: {
        id: this.comment().id,
        videoUUID: this.videoUUID()
      }
    }, { videoPassword: this.videoPassword() }).subscribe({
      next: () => {
        this.notifier.success($localize`Comment reported.`)
        this.hide()
      },

      error: err => this.notifier.handleError(err)
    })
  }

  isRemote () {
    return !this.comment().isLocal
  }
}
