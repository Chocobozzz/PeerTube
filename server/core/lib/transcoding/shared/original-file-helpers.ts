import { VideoFileStream, VideoFileStreamType, VideoResolution } from '@peertube/peertube-models'
import type { MVideoSource } from '@server/types/models/video/video-source.js'

/**
 * Pure helpers kept separate from Sequelize models and CONFIG so unit tests can import them
 * directly under tsx without booting the full server/ORM tree.
 */

export function videoSourceHasVideo (videoSource: Pick<MVideoSource, 'resolution'>): boolean {
  return (videoSource.resolution ?? 0) > VideoResolution.H_NOVIDEO
}

export function videoSourceHasAudio (
  videoSource: Pick<MVideoSource, 'metadata'>,
  fallbackVideo?: { hasAudio: () => boolean }
): boolean {
  const streams = videoSource.metadata?.streams

  if (Array.isArray(streams)) {
    return streams.some(s => s?.codec_type === 'audio')
  }

  return fallbackVideo ? fallbackVideo.hasAudio() : false
}

export function videoSourceGetStreamTypes (
  videoSource: Pick<MVideoSource, 'resolution' | 'metadata'>,
  fallbackVideo?: { hasAudio: () => boolean }
): VideoFileStreamType[] {
  const streamTypes: VideoFileStreamType[] = []

  if (videoSourceHasAudio(videoSource, fallbackVideo)) streamTypes.push(VideoFileStream.AUDIO)
  if (videoSourceHasVideo(videoSource)) streamTypes.push(VideoFileStream.VIDEO)

  return streamTypes
}

export function isKeptOriginalSourceUsableForVideo (
  videoSource: Pick<MVideoSource, 'keptOriginalFilename' | 'outdated' | 'resolution' | 'storage'> | null | undefined,
  video: { hasVideo: () => boolean }
): boolean {
  if (!videoSource?.keptOriginalFilename) return false
  if (videoSource.storage === null || videoSource.storage === undefined) return false
  if (videoSource.outdated) return false

  // An audio-only upload merged with a preview thumbnail has a video stream in its playable files
  // while the kept original file contains only audio. Fall back so video resolutions can still be transcoded.
  if (!videoSourceHasVideo(videoSource) && video.hasVideo()) return false

  return true
}
