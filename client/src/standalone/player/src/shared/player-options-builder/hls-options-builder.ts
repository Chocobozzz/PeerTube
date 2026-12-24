import {
  encodeVideoPasswordHeader,
  exists,
  generateSwarmId,
  getAudioTrackIdFromUrl,
  getResolutionAndFPSLabel,
  getResolutionLabel,
  timeToInt
} from '@peertube/peertube-core-utils'
import { LiveVideoLatencyMode } from '@peertube/peertube-models'
import { logger } from '@root-helpers/logger'
import { peertubeLocalStorage } from '@root-helpers/peertube-web-storage'
import { isSameOrigin } from '@root-helpers/url'
import { isMobile } from '@root-helpers/web-browser'
import debug from 'debug'
import { Level, MediaPlaylist } from 'hls.js'
import type { CoreConfig } from 'p2p-media-loader-core'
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
      hlsjsConfig: this.getHLSJSOptions(p2pMediaLoaderConfig),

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
        // Original audio of a video that doesn't have a language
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

    const specificLiveOrVODOptions = this.options.isLive
      ? this.getP2PMediaLoaderLiveOptions()
      : this.getP2PMediaLoaderVODOptions()

    const loaderOptions: Partial<CoreConfig> = {
      announceTrackers,
      rtcConfig: getRtcConfig(this.options.stunServers),

      streamSwarmIdBuilder: context => {
        const options = {
          peerProtocolVersion: context.peerProtocolVersion,
          streamType: context.streamType,
          videoUUID: this.options.videoUUID,
          resolution: context.properties.height || context.properties.width
            ? Math.min(context.properties.height ?? Infinity, context.properties.width ?? Infinity)
            : 0,
          audioTrackId: getAudioTrackIdFromUrl(context.runtimeId)
        }

        const swarmId = generateSwarmId(options)

        debugLogger('Generated swarmId for segment', { options, swarmId })

        return swarmId
      },

      httpRequestSetup: (segmentUrlArg, segmentByteRange, requestAbortSignal, requestByteRange) => {
        const { requiresUserAuth, requiresPassword } = this.options

        const segmentUrl = redundancyUrlManager
          ? redundancyUrlManager.buildUrl(segmentUrlArg)
          : segmentUrlArg

        const headers = new Headers()

        if (requestByteRange) {
          headers.set('Range', `bytes=${requestByteRange.start}-${requestByteRange.end ?? ''}`)
        }

        if (isSameOrigin(this.options.serverUrl, segmentUrl)) {
          if (requiresPassword) {
            headers.set('x-peertube-video-password', encodeVideoPasswordHeader(this.options.videoPassword()))
          } else if (requiresUserAuth) {
            headers.set('Authorization', this.options.authorizationHeader())
          }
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

      validateHTTPSegment: segmentValidator
        ? segmentValidator.validate.bind(segmentValidator)
        : null,

      isP2PDisabled: !p2pEnabled,
      isP2PUploadDisabled,

      segmentMemoryStorageLimit: isMobile()
        ? 128
        : 256,

      swarmId: this.options.hls.playlistUrl,

      ...specificLiveOrVODOptions
    }

    return { loader: loaderOptions }
  }

  private getP2PMediaLoaderLiveOptions (): Partial<CoreConfig> {
    return {
      highDemandTimeWindow: 4
    }
  }

  private getP2PMediaLoaderVODOptions (): Partial<CoreConfig> {
    return {
      highDemandTimeWindow: 15
    }
  }

  // ---------------------------------------------------------------------------

  private getHLSJSOptions (p2pMediaLoaderConfig: { loader: CoreConfig }): HLSPluginOptions {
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
        const { requiresUserAuth, requiresPassword } = this.options

        if (isSameOrigin(this.options.serverUrl, url)) {
          if (requiresPassword) {
            xhr.setRequestHeader('x-peertube-video-password', encodeVideoPasswordHeader(this.options.videoPassword()))
          } else if (requiresUserAuth) {
            xhr.setRequestHeader('Authorization', this.options.authorizationHeader())
          }
        }
      },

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

  private getHLSLiveOptions () {
    const latencyMode = this.options.liveOptions.latencyMode
    const liveSyncDurationCountMap = {
      [LiveVideoLatencyMode.SMALL_LATENCY]: 2,
      [LiveVideoLatencyMode.DEFAULT]: 5,
      [LiveVideoLatencyMode.HIGH_LATENCY]: 10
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
