export const VideoAudioTrackState = {
  PUBLISHED: 1,
  TO_TRANSCODE: 2,
  TRANSCODING_FAILED: 3
} as const

export type VideoAudioTrackStateType = typeof VideoAudioTrackState[keyof typeof VideoAudioTrackState]
