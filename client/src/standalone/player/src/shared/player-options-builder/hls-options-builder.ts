import {
  buildP2PMediaLoaderStreamId,
  buildP2PMediaLoaderSwarmId,
  encodeVideoPasswordHeader,
  exists,
  getAudioTrackIdFromUrl,
  getResolutionAndFPSLabel,
  getResolutionLabel,
  P2P_MEDIA_LOADER_PEER_PROTOCOL_VERSION,
  timeToInt
} from '@peertube/peertube-core-utils'
import { LiveVideoLatencyMode } from '@peertube/peertube-models'
import { logger } from '@root-helpers/logger'
import { peertubeLocalStorage } from '@root-helpers/peertube-web-storage'
import { isSameOrigin } from '@root-helpers/url'
import { isMobile } from '@root-helpers/web-browser'
import debug from 'debug'
import Hlsjs, { type HlsConfig, type Level, type MediaPlaylist } from 'hls.js'
import { type CoreConfig, PEER_PROTOCOL_VERSION } from 'p2p-media-loader-core'
import { getAverageBandwidthInStore } from '../../peertube-player-local-storage'
import {
  HLSPluginOptions,
  P2PMediaLoaderPluginOptions,
  PeerTubePlayerConstructorOptions,
  PeerTubePlayerLoadOptions,
  VideojsPlayer
} from '../../types'
import { getRtcConfig } from '../common'
import { RedundancyUrlManager } from '../p2p-media-loader/redundancy-url-manager'
import { SegmentValidator } from '../p2p-media-loader/segment-validator'

const debugLogger = debug('peertube:player:hls')

type ConstructorOptions =
  & Pick<PeerTubePlayerConstructorOptions, 'pluginsManager' | 'serverUrl' | 'authorizationHeader' | 'stunServers'>
  & Pick<
    PeerTubePlayerLoadOptions,
    | 'videoPassword'
    | 'requiresUserAuth'
    | 'videoFileToken'
    | 'requiresPassword'
    | 'isLive'
    | 'liveOptions'
    | 'p2pEnabled'
    | 'hls'
    | 'startTime'
    | 'duration'
    | 'videoUUID'
  >

export class HLSOptionsBuilder {
  constructor (private options: ConstructorOptions) {
  }

  async getPluginOptions () {
    const segmentsSha256Url = this.options.hls.segmentsSha256Url

    if (!segmentsSha256Url) {
      logger.info('No segmentsSha256Url found. Disabling P2P & redundancy.')
    }

    const p2pEnabled = this.isP2PEnabled()

    const redundancyUrlManager = p2pEnabled
      ? new RedundancyUrlManager(this.options.hls.redundancyBaseUrls)
      : null

    const segmentValidator = p2pEnabled
      ? new SegmentValidator({
        segmentsSha256Url,
        authorizationHeader: this.options.authorizationHeader,
        requiresUserAuth: this.options.requiresUserAuth,
        serverUrl: this.options.serverUrl,
        requiresPassword: this.options.requiresPassword,
        videoPassword: this.options.videoPassword
      })
      : null

    const p2pMediaLoaderConfig = await this.options.pluginsManager.runHook(
      'filter:internal.player.p2p-media-loader.options.result',
      this.getP2PMediaLoaderOptions({ redundancyUrlManager, segmentValidator, p2pEnabled })
    )

    const p2pMediaLoader: P2PMediaLoaderPluginOptions = {
      requiresUserAuth: this.options.requiresUserAuth,
      videoFileToken: this.options.videoFileToken,

      p2pEnabled,

      redundancyUrlManager,
      type: 'application/x-mpegURL',
      src: this.options.hls.playlistUrl,
      segmentValidator
    }

    const hlsjs = {
      hlsjsConfig: this.getHLSJSOptions({ p2pMediaLoaderConfig, redundancyUrlManager }),

      levelLabelHandler: (level: Level, player: VideojsPlayer) => {
        const resolution = Math.min(level.height || 0, level.width || 0)
        const file = this.options.hls.videoFiles.find(f => f.resolution.id === resolution)

        const resolutionLabel = getResolutionLabel({
          resolution,
          height: file?.height ?? level.height,
          width: file?.width ?? level.width
        })

        return player.localize(getResolutionAndFPSLabel(resolutionLabel, file?.fps ?? level.frameRate))
      },

      audioTrackLabelHandler: (audioTrack: MediaPlaylist, player: VideojsPlayer) => {
        if (!audioTrack.lang) return player.localize('Original')

        return this.options.hls.translateAudioTrackLabel(audioTrack.name)
      }
    }

    debugLogger('Creating HLS player options', { hlsjs, p2pMediaLoader, loaderOptions: p2pMediaLoaderConfig })

    return { p2pMediaLoader, hlsjs }
  }

  // ---------------------------------------------------------------------------

  private isP2PEnabled () {
    if (!this.options.hls.segmentsSha256Url) return false
    if (!this.options.p2pEnabled) return false

    // Segments of small latency lives are too short to be efficiently shared
    if (this.options.isLive && this.options.liveOptions.latencyMode === LiveVideoLatencyMode.SMALL_LATENCY) return false

    return true
  }

  private getP2PMediaLoaderOptions (options: {
    redundancyUrlManager: RedundancyUrlManager | null
    segmentValidator: SegmentValidator | null
    p2pEnabled: boolean
  }) {
    const { redundancyUrlManager, segmentValidator, p2pEnabled } = options

    let isP2PUploadDisabled = false
    if (
      (navigator as any)?.connection?.type === 'cellular' ||
      peertubeLocalStorage.getItem('peertube-videojs-p2p-consume-only') === 'true' // Use for E2E testing
    ) {
      logger.info('We are on a cellular connection: disabling seeding.')
      isP2PUploadDisabled = true
    }

    const announceTrackers = this.options.hls.trackerAnnounce
      .filter(t => t.startsWith('ws'))

    const specificLiveOptions = this.options.isLive
      ? this.getP2PMediaLoaderLiveOptions()
      : {}

    if (PEER_PROTOCOL_VERSION !== P2P_MEDIA_LOADER_PEER_PROTOCOL_VERSION) {
      logger.clientError(
        `p2p-media-loader peer protocol version ${PEER_PROTOCOL_VERSION} differs from ${P2P_MEDIA_LOADER_PEER_PROTOCOL_VERSION}: ` +
          'the tracker will reject our infohashes'
      )
    }

    const loaderOptions: Partial<CoreConfig> = {
      announceTrackers,
      rtcConfig: getRtcConfig(this.options.stunServers),

      swarmId: buildP2PMediaLoaderSwarmId(this.options.videoUUID),

      streamIdBuilder: context => {
        const options = {
          streamType: context.streamType,
          resolution: context.properties.height || context.properties.width
            ? Math.min(context.properties.height ?? Infinity, context.properties.width ?? Infinity)
            : 0,
          audioTrackId: getAudioTrackIdFromUrl(context.runtimeId)
        }

        const streamId = buildP2PMediaLoaderStreamId(options)

        debugLogger('Generated stream id', { options, streamId })

        return streamId
      },

      httpRequestSetup: (segmentUrlArg, segmentByteRange, requestAbortSignal, requestByteRange) => {
        const segmentUrl = redundancyUrlManager
          ? redundancyUrlManager.buildUrl({ url: segmentUrlArg, byteRange: segmentByteRange }, requestByteRange)
          : segmentUrlArg

        const headers = new Headers(this.buildAuthHeaders(segmentUrl))

        if (requestByteRange) {
          headers.set('Range', `bytes=${requestByteRange.start}-${requestByteRange.end ?? ''}`)
        }

        return Promise.resolve(
          new Request(segmentUrl, {
            headers,
            signal: requestAbortSignal
          })
        )
      },

      validateP2PSegment: segmentValidator
        ? segmentValidator.validate.bind(segmentValidator)
        : null,

      validateHTTPSegment: segmentValidator && this.options.hls.redundancyBaseUrls.length !== 0
        ? segmentValidator.validate.bind(segmentValidator)
        : null,

      isP2PDisabled: !p2pEnabled,
      isP2PUploadDisabled,

      segmentMemoryStorageLimit: isMobile()
        ? 128
        : 256,

      ...specificLiveOptions
    }

    return { loader: loaderOptions }
  }

  private buildAuthHeaders (url: string): Record<string, string> {
    const { requiresUserAuth, requiresPassword } = this.options

    if (!isSameOrigin(this.options.serverUrl, url)) return {}

    if (requiresPassword) return { 'x-peertube-video-password': encodeVideoPasswordHeader(this.options.videoPassword()) }
    if (requiresUserAuth) return { Authorization: this.options.authorizationHeader() }

    return {}
  }

  private getP2PMediaLoaderLiveOptions (): Partial<CoreConfig> {
    // Let p2p-media-loader handle the urgency threshold for high latency live streams
    if (this.isPlacedByP2PMediaLoader()) return {}

    // Default latency lives keep their latency (5 segments behind the live edge)
    // Because p2p-media-loader would derive a threshold of 15 seconds from the live window, leaving almost no time
    // for peers to share a segment before the player has to fetch it over HTTP
    return {
      urgentBufferThreshold: 4
    }
  }

  // Only high latency lives with P2P: other lives keep the latency set by liveSyncDurationCount
  private isPlacedByP2PMediaLoader () {
    return this.options.isLive &&
      this.options.liveOptions.latencyMode === LiveVideoLatencyMode.HIGH_LATENCY &&
      this.isP2PEnabled()
  }

  // ---------------------------------------------------------------------------

  private getHLSJSOptions (options: {
    p2pMediaLoaderConfig: { loader: CoreConfig }
    redundancyUrlManager: RedundancyUrlManager | null
  }): HLSPluginOptions {
    const { p2pMediaLoaderConfig, redundancyUrlManager } = options

    const specificLiveOrVODOptions = this.options.isLive
      ? this.getHLSLiveOptions()
      : this.getHLSVODOptions()

    const base: HLSPluginOptions = {
      capLevelToPlayerSize: true,
      autoStartLoad: false,

      startPosition: exists(this.options.startTime)
        ? timeToInt(this.options.startTime)
        : -1,

      durationPlaceholder: this.options.duration,

      backBufferLength: 90,

      enableWorker: false,

      p2pMediaLoaderOptions: p2pMediaLoaderConfig.loader,

      // p2p-media-loader uses hls.js loader to fetch m3u8 playlists
      xhrSetup: (xhr, url) => {
        for (const [ name, value ] of Object.entries(this.buildAuthHeaders(url))) {
          xhr.setRequestHeader(name, value)
        }
      },

      buildRequestHeaders: url => this.buildAuthHeaders(url),

      ...this.getHLSRedundancyOptions(redundancyUrlManager),

      ...specificLiveOrVODOptions
    }

    // Without a stored estimate, hls.js picks the start level using its default estimate (500 kbps)
    const averageBandwidth = getAverageBandwidthInStore()
    if (!averageBandwidth) return base

    return {
      ...base,

      abrEwmaDefaultEstimate: averageBandwidth * 8 // We want bit/s
    }
  }

  // If there are multiple resolutions, hls.js doesn't retry 4xx errors: it changes the resolution, even if the user selected it manually
  // But if the error comes from a redundancy (that removed the video for example), we can still load the segment from the origin
  private getHLSRedundancyOptions (redundancyUrlManager: RedundancyUrlManager | null): Pick<HLSPluginOptions, 'fragLoadPolicy'> {
    if (!redundancyUrlManager || redundancyUrlManager.countBaseUrls() === 0) return {}

    const defaultPolicy = Hlsjs.DefaultConfig.fragLoadPolicy.default

    const shouldRetry: HlsConfig['fragLoadPolicy']['default']['errorRetry']['shouldRetry'] = (
      retryConfig,
      retryCount,
      _isTimeout,
      response,
      retry
    ) => {
      if (retry) return true
      if (!response || retryCount >= retryConfig.maxNumRetry) return false

      return redundancyUrlManager.isWaitingOriginRetry(response.url)
    }

    return {
      fragLoadPolicy: {
        default: {
          ...defaultPolicy,

          errorRetry: { ...defaultPolicy.errorRetry, shouldRetry }
        }
      }
    }
  }

  private getHLSLiveOptions () {
    const latencyMode = this.options.liveOptions.latencyMode
    const liveSyncDurationCountMap = {
      [LiveVideoLatencyMode.SMALL_LATENCY]: 2,
      [LiveVideoLatencyMode.DEFAULT]: 5,
      [LiveVideoLatencyMode.HIGH_LATENCY]: 10
    }

    // p2p-media-loader places the player deep in the live window (max 1 minute behind the live edge) to maximize P2P
    // It does it only if we don't set any of the hls.js live sync options
    if (this.isPlacedByP2PMediaLoader()) {
      return {
        liveDvrEnabled: this.options.liveOptions.dvrEnabled
      }
    }

    return {
      liveDvrEnabled: this.options.liveOptions.dvrEnabled,

      liveSyncDurationCount: liveSyncDurationCountMap[latencyMode] ?? liveSyncDurationCountMap[LiveVideoLatencyMode.DEFAULT]
    }
  }

  private getHLSVODOptions () {
    return {}
  }
}
