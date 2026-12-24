import {
  LiveVideoLatencyModeType,
  PlayerMode,
  PlayerTheme,
  Thumbnail,
  VideoChapter,
  VideoCommercialContentType,
  VideoFile
} from '@peertube/peertube-models'
import { PluginsManager } from '@root-helpers/plugins-manager'
import { PeerTubeDockPluginOptions } from '../shared/dock/peertube-dock-plugin'
import { PlaylistPluginOptions, VideoJSCaption, VideojsPlayer, VideoJSStoryboard } from './peertube-videojs-typings'

export type PeerTubePlayerConstructorOptions = {
  playerElement: () => HTMLVideoElement

  controls: boolean
  controlBar: boolean

  muted: boolean
  loop: boolean

  peertubeLink: () => boolean

  playbackRate?: number

  enableHotkeys: boolean
  inactivityTimeout: number

  videoViewIntervalMs: number

  instanceName: string

  theaterButton: boolean

  // The player is the main content of the page, so its poster is likely the LCP element
  mainContent?: boolean

  authorizationHeader: () => string

  metricsUrl: string
  metricsInterval: number

  serverUrl: string

  errorNotifier: (message: string) => void

  // Current web browser language
  language: string

  pluginsManager: PluginsManager

  stunServers: string[]

  autoPlayerRatio?: {
    cssRatioVariable: string
    cssPlayerPortraitModeVariable: string
  }
}

export type PeerTubePlayerLoadOptions = {
  mode: PlayerMode

  theme: PlayerTheme

  startTime?: number | string
  stopTime?: number | string

  autoplay: boolean
  forceAutoplay: boolean

  thumbnails: Thumbnail[]

  subtitle?: string
  videoViewUrl: string

  embedUrl: string
  embedTitle: string

  isLive: boolean

  liveOptions?: {
    latencyMode: LiveVideoLatencyModeType

    dvrEnabled: boolean
  }

  videoCaptions: VideoJSCaption[]
  videoChapters: VideoChapter[]
  storyboard: VideoJSStoryboard

  videoUUID: string
  videoShortUUID: string

  duration: number
  videoRatio: number

  requiresUserAuth: boolean
  videoFileToken: () => string
  requiresPassword: boolean
  videoPassword: () => string

  nsfwWarning?: {
    flags: number
    summary: string
  }

  commercialContent?: VideoCommercialContentType

  nextVideo: {
    enabled: boolean
    getVideoTitle: () => string
    handler?: () => void
    displayControlBarButton: boolean
  }

  previousVideo: {
    enabled: boolean
    handler?: () => void
    displayControlBarButton: boolean
  }

  upnext?: {
    isEnabled: () => boolean
    isSuspended: (player: VideojsPlayer) => boolean
    timeout: number
  }

  dock?: PeerTubeDockPluginOptions

  playlist?: PlaylistPluginOptions

  p2pEnabled: boolean

  hls?: HLSOptions
  webVideo?: WebVideoOptions
}

export type WebVideoOptions = {
  videoFiles: VideoFile[]
}

export type HLSOptions = {
  playlistUrl: string
  segmentsSha256Url: string
  trackerAnnounce: string[]
  redundancyBaseUrls: string[]
  videoFiles: VideoFile[]

  // By default an audio track is labelled with the english name of its language
  translateAudioTrackLabel: (label: string) => string
}
