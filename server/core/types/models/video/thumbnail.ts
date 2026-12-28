import { ThumbnailModel } from '../../../models/video/thumbnail.js'

export type MThumbnail = Omit<ThumbnailModel, 'Video' | 'VideoPlaylist'>
