import { VideoAudioTrackStateType } from '@peertube/peertube-models'

export interface VideoAudioTrackEdit {
  language: {
    id: string
    label?: string
  }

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
