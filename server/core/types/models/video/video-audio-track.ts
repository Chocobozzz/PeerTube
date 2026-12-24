import { PickWith } from '@peertube/peertube-typescript-utils'
import { VideoAudioTrackModel } from '../../../models/video/video-audio-track.js'
import { MStreamingPlaylistVideo } from './video-streaming-playlist.js'

type Use<K extends keyof VideoAudioTrackModel, M> = PickWith<VideoAudioTrackModel, K, M>

// ############################################################################

export type MVideoAudioTrack = Omit<VideoAudioTrackModel, 'VideoStreamingPlaylist'>

// Has a file viewers can listen to
export type MVideoAudioTrackPublished = MVideoAudioTrack & { filename: string }

export type MVideoAudioTrackPlaylistVideo =
  & MVideoAudioTrack
  & Use<'VideoStreamingPlaylist', MStreamingPlaylistVideo>
