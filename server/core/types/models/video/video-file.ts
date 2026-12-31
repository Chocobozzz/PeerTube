import { PickWith } from '@peertube/peertube-typescript-utils'
import { VideoFileModel } from '../../../models/video/video-file.js'
import { MInfohash } from './video-infohash.js'
import { MStreamingPlaylistVideo } from './video-streaming-playlist.js'
import { MVideo } from './video.js'

type Use<K extends keyof VideoFileModel, M> = PickWith<VideoFileModel, K, M>

// ############################################################################

export type MVideoFile = Omit<VideoFileModel, 'Video' | 'VideoStreamingPlaylist' | 'InfoHash'>

export type MVideoFileInfoHash =
  & MVideoFile
  & Use<'InfoHash', MInfohash>

export type MVideoFileVideo =
  & MVideoFile
  & Use<'Video', MVideo>

export type MVideoFileStreamingPlaylistVideo =
  & MVideoFile
  & Use<'VideoStreamingPlaylist', MStreamingPlaylistVideo>

export function isWebVideoFile (file: any): file is MVideoFileVideo {
  return !!file.videoId
}
