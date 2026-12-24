import {
  LiveVideoLatencyModeType,
  VideoAIUsageType,
  VideoCommercialContentType,
  VideoCommentPolicyType,
  VideoRecommendationScopeType,
  VideoStateType
} from '../../videos/index.js'
import {
  ActivityIconObject,
  ActivityIdentifierObject,
  ActivityPubAttributedTo,
  ActivityTagObject,
  ActivityUrlObject
} from './common-objects.js'
import { VideoAudioTrackObject } from './video-audio-track-object.js'
import { VideoCaptionObject } from './video-caption-object.js'
import { VideoChapterObject } from './video-chapters-object.js'

export interface VideoObject {
  type: 'Video'
  id: string
  name: string
  duration: string
  uuid: string
  tag: ActivityTagObject[]
  category: ActivityIdentifierObject
  licence: ActivityIdentifierObject
  language: ActivityIdentifierObject
  subtitleLanguage: VideoCaptionObject[]

  // Additional audio tracks, the original one is in the video files
  // Not sent by instances that do not support them
  audioTrack?: VideoAudioTrackObject[]

  views: number
  downloads: number

  sensitive: boolean
  summary: string

  isLiveBroadcast: boolean
  liveSaveReplay: boolean
  permanentLive: boolean
  latencyMode: LiveVideoLatencyModeType
  dvrWindow: string

  commentsPolicy: VideoCommentPolicyType
  canReply: 'as:Public' | 'https://www.w3.org/ns/activitystreams#Public'

  recommendationScope: VideoRecommendationScopeType

  aiUsage: VideoAIUsageType

  commercialContent: VideoCommercialContentType

  downloadEnabled: boolean
  waitTranscoding: boolean
  state: VideoStateType

  // If null, the embed has restrictions
  embedUrl: string | null

  published: string
  originallyPublishedAt: string
  updated: string
  uploadDate: string

  schedules?: {
    startDate: Date
  }[]

  mediaType: 'text/markdown'
  content: string

  support: string

  aspectRatio: number

  icon: ActivityIconObject[]

  url: ActivityUrlObject[]

  likes: string
  dislikes: string
  shares: string
  comments: string
  hasParts: string | VideoChapterObject[]
  playerSettings: string

  attributedTo: ActivityPubAttributedTo[] | string

  preview?: ActivityPubStoryboard[]

  to?: string[]
  cc?: string[]

  audience: string

  // For export
  attachment?: {
    type: 'Video'
    url: string
    mediaType: string
    height: number
    size: number
    fps: number
  }[]
}

export interface ActivityPubStoryboard {
  type: 'Image'
  rel: ['storyboard']
  url: {
    href: string
    mediaType: string
    width: number
    height: number
    tileWidth: number
    tileHeight: number
    tileDuration: string
  }[]
}
