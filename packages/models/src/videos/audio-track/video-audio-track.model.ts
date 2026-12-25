import { ConstantLabel } from '../../common/constant-label.model.js'
import { VideoAudioTrackStateType } from './video-audio-track-state.enum.js'

export interface VideoAudioTrack {
  language: ConstantLabel<string>
  label: string

  state: ConstantLabel<VideoAudioTrackStateType>

  size: number

  fileUrl: string | null
  playlistUrl: string | null

  updatedAt: string
}
