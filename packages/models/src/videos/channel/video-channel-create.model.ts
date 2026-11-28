import { VideoChannelDefaultVideoSort } from './video-channel-default-video-sort.type.js'

export interface VideoChannelCreate {
  name: string
  displayName: string
  description?: string
  support?: string
  publicEmail?: string
  defaultVideoSort?: VideoChannelDefaultVideoSort
}
