export interface VideoAudioTrackCreate {
  language: string

  // Default to the language label
  label?: string

  // Audio file, or video file whose first audio stream is used
  audiofile: Blob | string
}
