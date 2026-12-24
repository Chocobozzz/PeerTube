import { ChangeDetectionStrategy, Component, inject, OnInit, viewChild } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ServerService } from '@app/core'
import { AlertComponent } from '@app/shared/shared-main/common/alert.component'
import { BytesPipe } from '@app/shared/shared-main/common/bytes.pipe'
import { PTDatePipe } from '@app/shared/shared-main/common/date.pipe'
import { HTMLServerConfig, VideoAudioTrackState } from '@peertube/peertube-models'
import debug from 'debug'
import { GlobalIconComponent } from '../../../shared/shared-icons/global-icon.component'
import { ButtonComponent } from '../../../shared/shared-main/buttons/button.component'
import { DeleteButtonComponent } from '../../../shared/shared-main/buttons/delete-button.component'
import { getAudioTracksUnavailability } from '../common/unavailable-features'
import { VideoAudioTrackEdit } from '../common/video-audio-track-edit.model'
import { VideoEdit } from '../common/video-edit.model'
import { VideoManageController } from '../video-manage-controller.service'
import { VideoAudioTrackAddModalComponent } from './video-audio-track-add-modal.component'

const debugLogger = debug('peertube:video-manage')

@Component({
  selector: 'my-video-audio-tracks',
  styleUrls: [
    '../common/video-manage-page-common.scss',
    './video-audio-tracks.component.scss'
  ],
  templateUrl: './video-audio-tracks.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    FormsModule,
    ReactiveFormsModule,
    GlobalIconComponent,
    DeleteButtonComponent,
    ButtonComponent,
    AlertComponent,
    BytesPipe,
    PTDatePipe,
    VideoAudioTrackAddModalComponent
  ]
})
export class VideoAudioTracksComponent implements OnInit {
  private serverService = inject(ServerService)
  private manageController = inject(VideoManageController)

  readonly audioTrackAddModal = viewChild<VideoAudioTrackAddModalComponent>('audioTrackAddModal')

  readonly VideoAudioTrackState = VideoAudioTrackState

  serverConfig: HTMLServerConfig
  videoEdit: VideoEdit

  ngOnInit () {
    this.serverConfig = this.serverService.getHTMLConfig()
    this.videoEdit = this.manageController.getStore().videoEdit
  }

  getUnavailability () {
    return getAudioTracksUnavailability({
      ...this.videoEdit.getVideoAttributes(),

      instanceName: this.serverConfig.instance.name,
      hlsTranscodingEnabled: this.serverConfig.transcoding.hls.enabled === true
    })
  }

  isLive () {
    return this.videoEdit.getVideoAttributes().isLive
  }

  getAudioTracks () {
    return this.videoEdit.getAudioTracksEdit()
  }

  // Only display the label if it does not repeat the language
  getCustomLabel (audioTrack: VideoAudioTrackEdit) {
    const isUploading = audioTrack.action === 'CREATE' || audioTrack.action === 'UPDATE'
    const label = isUploading
      ? audioTrack.newLabel
      : audioTrack.label

    if (label === audioTrack.language.label) return undefined

    return label
  }

  openAddAudioTrackModal () {
    this.audioTrackAddModal().show()
  }

  onAudioTrackAdded (added: Required<Pick<VideoAudioTrackEdit, 'language' | 'audiofile'>> & Pick<VideoAudioTrackEdit, 'newLabel'>) {
    const existing = this.getAudioTracks().find(a => a.language.id === added.language.id)

    if (existing) {
      existing.action = existing.action === 'CREATE'
        ? 'CREATE'
        : 'UPDATE'

      existing.newLabel = added.newLabel
      existing.audiofile = added.audiofile
    } else {
      this.videoEdit.addAudioTrackEdit({ ...added, action: 'CREATE' })
    }

    debugLogger('Audio track added', added)
  }

  deleteAudioTrack (audioTrack: VideoAudioTrackEdit) {
    audioTrack.action = 'REMOVE'

    debugLogger('Audio track deleted', audioTrack)
  }

  cancelChange (audioTrack: VideoAudioTrackEdit) {
    if (audioTrack.action === 'CREATE') {
      this.videoEdit.removeAudioTrackEdit(audioTrack)
      return
    }

    audioTrack.action = undefined
    audioTrack.newLabel = undefined
    audioTrack.audiofile = undefined
  }
}
