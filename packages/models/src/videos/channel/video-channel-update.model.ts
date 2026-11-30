import { VideoChannelDefaultVideoSort } from './video-channel-default-video-sort.type.js'

export interface VideoChannelUpdate {
  displayName?: string
  description?: string
  support?: string
  publicEmail?: string
  defaultVideoSort?: VideoChannelDefaultVideoSort

  bulkVideosSupportUpdate?: boolean
}
