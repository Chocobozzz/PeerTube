export interface VideoAudioTrackCreate {
  language: string

  label?: string

  audiofile: Blob | string
}
