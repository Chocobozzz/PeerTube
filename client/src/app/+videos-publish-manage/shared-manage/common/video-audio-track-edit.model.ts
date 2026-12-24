import { VideoAudioTrackStateType } from '@peertube/peertube-models'

export interface VideoAudioTrackEdit {
  language: {
    id: string
    label?: string
  }

  // Not set if the audio track does not exist yet on the server
  label?: string
  state?: VideoAudioTrackStateType
  size?: number
  updatedAt?: string

  action?: 'CREATE' | 'REMOVE' | 'UPDATE'

  newLabel?: string
  audiofile?: File
}

export type VideoAudioTrackUpload =
  & Required<Pick<VideoAudioTrackEdit, 'language' | 'audiofile'>>
  & Pick<VideoAudioTrackEdit, 'newLabel'>
