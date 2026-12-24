import { NgClass } from '@angular/common'
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, OnInit, output, viewChild } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ServerService } from '@app/core'
import {
  VIDEO_AUDIO_TRACK_FILE_VALIDATOR,
  VIDEO_AUDIO_TRACK_LABEL_VALIDATOR,
  VIDEO_AUDIO_TRACK_LANGUAGE_VALIDATOR
} from '@app/shared/form-validators/video-audio-tracks-validators'
import { FormReactive } from '@app/shared/shared-forms/form-reactive'
import { FormReactiveService } from '@app/shared/shared-forms/form-reactive.service'
import { SelectOptionsComponent } from '@app/shared/shared-forms/select/select-options.component'
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap'
import { ConstantLabel, HTMLServerConfig, VideoAudioTrackState } from '@peertube/peertube-models'
import { ReactiveFileComponent } from '../../../shared/shared-forms/reactive-file.component'
import { GlobalIconComponent } from '../../../shared/shared-icons/global-icon.component'
import { VideoAudioTrackEdit, VideoAudioTrackUpload } from '../common/video-audio-track-edit.model'
import { VideoManageController } from '../video-manage-controller.service'

@Component({
  selector: 'my-video-audio-track-add-modal',
  styleUrls: [ './video-audio-track-add-modal.component.scss' ],
  templateUrl: './video-audio-track-add-modal.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [ NgClass, FormsModule, ReactiveFormsModule, GlobalIconComponent, ReactiveFileComponent, SelectOptionsComponent ]
})
export class VideoAudioTrackAddModalComponent extends FormReactive implements OnInit {
  protected formReactiveService = inject(FormReactiveService)
  private modalService = inject(NgbModal)
  private serverService = inject(ServerService)
  private manageController = inject(VideoManageController)
  private destroyRef = inject(DestroyRef)

  readonly audioTracks = input.required<VideoAudioTrackEdit[]>()
  readonly serverConfig = input.required<HTMLServerConfig>()

  readonly audioTrackAdded = output<VideoAudioTrackUpload>()

  readonly modal = viewChild<ElementRef>('modal')

  languages: ConstantLabel<string>[] = []

  private openedModal: NgbModalRef

  get extensions () {
    return this.serverConfig().videoAudioTrack.file.extensions
  }

  getFileButtonTooltip () {
    return $localize`(extensions: ${this.extensions.join(', ')})`
  }

  ngOnInit () {
    this.serverService.getVideoTextLanguages()
      .subscribe(languages => this.languages = languages)

    this.buildForm({
      language: VIDEO_AUDIO_TRACK_LANGUAGE_VALIDATOR,
      label: VIDEO_AUDIO_TRACK_LABEL_VALIDATOR,
      audiofile: VIDEO_AUDIO_TRACK_FILE_VALIDATOR
    })

    this.form.get('language').valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(language => this.fillCurrentLabel(language))
  }

  show (toReplace?: VideoAudioTrackEdit) {
    // A click outside of the modal closes it without calling hide()
    this.form.reset()

    if (toReplace) this.form.patchValue({ language: toReplace.language.id })

    this.openedModal = this.modalService.open(this.modal(), { centered: true, keyboard: false })
  }

  hide () {
    this.openedModal.close()
    this.form.reset()
  }

  isReplacingAudioTrack () {
    return !!this.getSelectedAudioTrack()
  }

  isBeingTranscoded () {
    return this.getSelectedAudioTrack()?.state === VideoAudioTrackState.TO_TRANSCODE
  }

  addAudioTrack () {
    if (!this.form.valid || this.isBeingTranscoded()) return

    const { language, label, audiofile } = this.form.value
    if (!this.manageController.checkAudioTrackQuota(audiofile)) return

    this.audioTrackAdded.emit({
      language: this.languages.find(l => l.id === language),
      // The server uses the name of the language by default
      newLabel: label?.trim() || undefined,
      audiofile
    })

    this.hide()
  }

  // The server resets the label if we replace an audio track without sending its label
  private fillCurrentLabel (language: string) {
    const labelControl = this.form.get('label')
    if (labelControl.dirty && labelControl.value) return

    const audioTrack = this.getAudioTrack(language)
    const label = audioTrack?.action
      ? audioTrack.newLabel
      : audioTrack?.label

    labelControl.setValue(label && label !== audioTrack.language.label ? label : null)
  }

  private getSelectedAudioTrack () {
    return this.getAudioTrack(this.form.value['language'])
  }

  private getAudioTrack (language: string) {
    return this.audioTracks().find(a => a.language.id === language)
  }
}
