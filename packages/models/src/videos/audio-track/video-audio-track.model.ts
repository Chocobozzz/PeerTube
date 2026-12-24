import { ConstantLabel } from '../../common/constant-label.model.js'
import { VideoAudioTrackStateType } from './video-audio-track-state.enum.js'

export interface VideoAudioTrack {
  language: ConstantLabel<string>
  label: string

  state: ConstantLabel<VideoAudioTrackStateType>

  // Bytes used by the audio rendition, 0 until it is transcoded
  size: number

  // null until the audio track is transcoded
  fileUrl: string | null
  playlistUrl: string | null

  updatedAt: string
}
