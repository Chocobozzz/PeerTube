import { VideoShareModel } from '../../../models/video/video-share.js'

export type MVideoShare = Omit<VideoShareModel, 'Actor' | 'Video'>
