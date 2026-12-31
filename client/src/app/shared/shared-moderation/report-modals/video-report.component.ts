import { NgClass } from '@angular/common'
import { Component, OnInit, inject, input, output, viewChild, ChangeDetectionStrategy } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { Notifier } from '@app/core'
import { ABUSE_REASON_VALIDATOR } from '@app/shared/form-validators/abuse-validators'
import { FormReactive } from '@app/shared/shared-forms/form-reactive'
import { FormReactiveService } from '@app/shared/shared-forms/form-reactive.service'
import { Video } from '@app/shared/shared-main/video/video.model'
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap'
import { abusePredefinedReasonsMap } from '@peertube/peertube-core-utils'
import { AbusePredefinedReasonsString } from '@peertube/peertube-models'
import { PeertubeCheckboxComponent } from '../../shared-forms/peertube-checkbox.component'
import { TimestampInputComponent } from '../../shared-forms/timestamp-input.component'
import { GlobalIconComponent } from '../../shared-icons/global-icon.component'
import { PeerTubeTemplateDirective } from '../../shared-main/common/peertube-template.directive'
import { EmbedComponent } from '../../shared-main/video/embed.component'
import { AbuseService } from '../abuse.service'

@Component({
  selector: 'my-video-report',
  templateUrl: './video-report.component.html',
  styleUrls: [ './report.component.scss' ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    GlobalIconComponent,
    FormsModule,
    ReactiveFormsModule,
    PeertubeCheckboxComponent,
    PeerTubeTemplateDirective,
    EmbedComponent,
    TimestampInputComponent,
    NgClass
  ]
})
export class VideoReportComponent extends FormReactive implements OnInit {
  protected formReactiveService = inject(FormReactiveService)
  private modalService = inject(NgbModal)
  private abuseService = inject(AbuseService)
  private notifier = inject(Notifier)

  readonly video = input<Video>(null)

  readonly modal = viewChild<NgbModal>('modal')

  readonly modalClosed = output()

  error: string = null
  predefinedReasons: { id: AbusePredefinedReasonsString, label: string, description?: string, help?: string }[] = []

  private openedModal: NgbModalRef

  get currentHost () {
    return window.location.host
  }

  get originHost () {
    if (this.isRemote()) {
      return this.video().account.host
    }

    return ''
  }

  get timestamp () {
    return this.form.get('timestamp').value
  }

  ngOnInit () {
    this.buildForm({
      reason: ABUSE_REASON_VALIDATOR,
      predefinedReasons: Object.fromEntries(Object.keys(abusePredefinedReasonsMap).map(k => [ k, null as any ])),
      timestamp: {
        hasStart: null,
        startAt: null,
        hasEnd: null,
        endAt: null
      }
    })

    this.predefinedReasons = this.abuseService.getPredefinedReasons('video')
  }

  show () {
    this.openedModal = this.modalService.open(this.modal(), { centered: true, keyboard: false, size: 'lg' })

    this.openedModal.hidden.subscribe(() => this.modalClosed.emit())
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
    const { hasStart, startAt, hasEnd, endAt } = this.form.get('timestamp').value

    this.abuseService.reportVideo({
      reason,
      predefinedReasons,
      video: {
        // Use the UUID: it is required by the server to report unlisted and password protected videos
        id: this.video().uuid,
        startAt: hasStart && startAt ? startAt : undefined,
        endAt: hasEnd && endAt ? endAt : undefined
      }
    }).subscribe({
      next: () => {
        this.notifier.success($localize`Video reported.`)
        this.hide()
      },

      error: err => this.notifier.handleError(err)
    })
  }

  isRemote () {
    return !this.video().isLocal
  }
}
