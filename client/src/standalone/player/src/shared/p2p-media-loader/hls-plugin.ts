// Thanks https://github.com/streamroot/videojs-hlsjs-plugin
// We duplicated this plugin to choose the hls.js version we want, because streamroot only provide a bundled file

import { omit } from '@peertube/peertube-core-utils'
import { logger } from '@root-helpers/logger'
import Hlsjs, {
  AudioTrackSwitchingData,
  ErrorData,
  FragLoadedData,
  Level,
  LevelSwitchingData,
  ManifestParsedData,
  MediaPlaylist
} from 'hls.js'
import { HlsJsP2PEngine, HlsWithP2PInstance } from 'p2p-media-loader-hlsjs'
import videojs from 'video.js'
import Tech, { SourceObject } from 'video.js/dist/types/tech/tech'
import { getStoredPreferredAudioTrack, getStoredPreferredResolution } from '../../peertube-player-local-storage'
import { HLSPluginOptions, HlsjsConfigHandlerOptions, PeerTubeResolution, VideoJSTechHLS, VideojsPlayer, VideojsPlugin } from '../../types'

const HlsWithP2P = HlsJsP2PEngine.injectMixin(Hlsjs)

type ErrorCounts = {
  [type: string]: number
}

// ---------------------------------------------------------------------------
// Source handler registration
// ---------------------------------------------------------------------------

let alreadyRegistered = false

const registerSourceHandler = function (vjs: typeof videojs) {
  if (!Hlsjs.isSupported()) {
    logger.info('Hls.js is not supported in this browser.')
    return
  }

  const html5 = vjs.getTech('Html5')

  if (!html5) {
    logger.error('No "Html5" tech found in videojs')
    return
  }

  if (alreadyRegistered) return

  alreadyRegistered = true // FIXME: typings
  ;(html5 as any).registerSourceHandler({
    canHandleSource: function (source: SourceObject) {
      const hlsTypeRE = /^application\/x-mpegURL|application\/vnd\.apple\.mpegurl$/i
      const hlsExtRE = /\.m3u8/i

      if (hlsTypeRE.test(source.type)) return 'probably'
      if (hlsExtRE.test(source.src)) return 'maybe'

      return ''
    },

    handleSource: function (source: SourceObject, tech: VideoJSTechHLS) {
      if (tech.hlsProvider) {
        tech.hlsProvider.dispose()
      }

      tech.hlsProvider = new Html5Hlsjs(vjs, source, tech)

      return tech.hlsProvider
    }
  }, 0) // FIXME: typings
  ;(vjs as any).Html5Hlsjs = Html5Hlsjs
}

// ---------------------------------------------------------------------------
// HLS options plugin
// ---------------------------------------------------------------------------

const Plugin = videojs.getPlugin('plugin') as typeof VideojsPlugin

class HLSJSConfigHandler extends Plugin {
  constructor (player: VideojsPlayer, options: HlsjsConfigHandlerOptions) {
    super(player)

    if (!options) return

    if (!player.srOptions_) {
      player.srOptions_ = {}
    }

    if (!player.srOptions_.hlsjsConfig) {
      player.srOptions_.hlsjsConfig = options.hlsjsConfig
    }

    if (options.levelLabelHandler && !player.srOptions_.levelLabelHandler) {
      player.srOptions_.levelLabelHandler = options.levelLabelHandler
    }

    if (options.audioTrackLabelHandler && !player.srOptions_.audioTrackLabelHandler) {
      player.srOptions_.audioTrackLabelHandler = options.audioTrackLabelHandler
    }

    registerSourceHandler(videojs)
  }

  dispose () {
    this.player.srOptions_ = undefined

    const tech = this.player.tech(true) as any
    if (tech.hlsProvider) {
      tech.hlsProvider.dispose()
      tech.hlsProvider = undefined
    }

    super.dispose()
  }
}

videojs.registerPlugin('hlsjs', HLSJSConfigHandler)

// ---------------------------------------------------------------------------
// HLS JS source handler
// ---------------------------------------------------------------------------

export class Html5Hlsjs {
  private readonly videoElement: HTMLVideoElement
  private readonly errorCounts: ErrorCounts = {}
  private readonly player: VideojsPlayer
  private readonly tech: Tech
  private readonly source: SourceObject
  private readonly vjs: typeof videojs

  private maxNetworkErrorRecovery = 5
  private waitingNetworkRecovery = false
  private networkRecoveryTimeout: ReturnType<typeof setTimeout>

  private hls: HlsWithP2PInstance<Hlsjs>
  private hlsjsConfig: HLSPluginOptions = null

  private _duration: number = null
  private metadata: ManifestParsedData = null

  private isLive: boolean = null
  private dvrDuration: number = null
  private edgeMargin: number = null

  private liveEnded = false

  private handlers: { [id in 'play' | 'error']: EventListener } = {
    play: null,
    error: null
  }

  private audioMode = false

  private audioTracks: MediaPlaylist[] = []
  private currentAudioTrack: MediaPlaylist

  private readonly maxAudioTrackErrors = 2
  private audioTrackErrorCount = 0
  private audioTrackCheck: AbortController

  private pendingReload: { startPosition: number, autoplay: boolean }

  constructor (vjs: typeof videojs, source: SourceObject, tech: Tech) {
    this.vjs = vjs
    this.source = source

    this.tech = tech
    ;(this.tech as any).name_ = 'Hlsjs'

    this.videoElement = tech.el() as HTMLVideoElement
    this.player = vjs(tech.options_.playerId) as VideojsPlayer

    this.handlers.error = event => {
      let errorTxt: string
      const mediaError = ((event.currentTarget || event.target) as HTMLVideoElement).error

      if (!mediaError) return

      logger.info(mediaError)
      switch (mediaError.code) {
        case mediaError.MEDIA_ERR_ABORTED:
          errorTxt = 'You aborted the video playback'
          break
        case mediaError.MEDIA_ERR_DECODE:
          errorTxt = 'The video playback was aborted due to a corruption problem or because the video used features ' +
            'your browser did not support'

          // HLS.js only logs native media errors: count it here so the recovery steps run
          this.errorCounts[Hlsjs.ErrorTypes.MEDIA_ERROR] = (this.errorCounts[Hlsjs.ErrorTypes.MEDIA_ERROR] || 0) + 1
          this._handleMediaError(mediaError)
          break
        case mediaError.MEDIA_ERR_NETWORK:
          errorTxt = 'A network error caused the video download to fail part-way'
          break
        case mediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
          errorTxt = 'The video could not be loaded, either because the server or network failed or because the format is not supported'
          break

        default:
          errorTxt = mediaError.message
      }

      logger.error(`MEDIA_ERROR: ${errorTxt}`)
    }
    this.videoElement.addEventListener('error', this.handlers.error)

    this.initialize()
  }

  duration () {
    if (this._duration === Infinity) return Infinity
    if (!isNaN(this.videoElement.duration)) return this.videoElement.duration

    return this._duration || this.hlsjsConfig.durationPlaceholder || 0
  }

  seekable () {
    if (this.hls.media) {
      if (!this.isLive) {
        return this.vjs.time.createTimeRanges(0, this.hls.media.duration)
      }

      // Video.js doesn't seem to like floating point timeranges
      const startTime = Math.round(this.hls.media.duration - this.dvrDuration)
      const endTime = Math.round(this.hls.media.duration - this.edgeMargin)

      return this.vjs.time.createTimeRanges(startTime, endTime)
    }

    return this.vjs.time.createTimeRanges(0, undefined)
  }

  dispose () {
    this.videoElement.removeEventListener('play', this.handlers.play)
    this.videoElement.removeEventListener('error', this.handlers.error)

    // The FRAG_LOADED listener that resets the network error count is destroyed with this HLS.js instance
    this.waitingNetworkRecovery = false
    this.cancelNetworkRecovery()

    this.hls.destroy()
  }

  // ---------------------------------------------------------------------------

  private _getHumanErrorMsg (error: { message: string, code?: number }) {
    switch (error.code) {
      default:
        return error.message
    }
  }

  private _handleUnrecoverableError (error: any) {
    if (this.hls.levels.filter(l => l.id > -1).length > 1) {
      this._removeQuality(this.hls.loadLevel)
      return
    }

    this.cancelNetworkRecovery()
    this.hls.destroy()

    logger.info('bubbling error up to VIDEOJS')

    this.tech.error = () => ({
      ...error,
      message: this._getHumanErrorMsg(error)
    })

    this.tech.trigger('error')
  }

  private _handleMediaError (error: any) {
    if (this.errorCounts[Hlsjs.ErrorTypes.MEDIA_ERROR] === 1) {
      logger.info('trying to recover media error')
      this.hls.recoverMediaError()
      return
    }

    if (this.errorCounts[Hlsjs.ErrorTypes.MEDIA_ERROR] === 2) {
      logger.info('2nd try to recover media error (by swapping audio codec')
      this.hls.swapAudioCodec()
      this.hls.recoverMediaError()
      return
    }

    if (this.errorCounts[Hlsjs.ErrorTypes.MEDIA_ERROR] > 2) {
      this._handleUnrecoverableError(error)
    }
  }

  private _handleNetworkError (error: any, data: ErrorData) {
    if (navigator.onLine === false) return

    // We may have errors if the live ended because of a fast-restream in the same permanent live
    if (this.liveEnded) {
      logger.info('Forcing end of live stream after a network error')
      ;(this.player as any)?.handleTechEnded_()
      this.hls?.stopLoad()

      return
    }

    if (this.isAdditionalAudioTrackError(data)) {
      this.audioTrackErrorCount++

      const hasManyErrors = this.audioTrackErrorCount >= this.maxAudioTrackErrors

      if (this.isNotFoundCode(data.response?.code) && (hasManyErrors || data.fatal)) {
        this.fallbackToDefaultAudioTrack()

        if (data.fatal && !this.audioMode) this.hls.startLoad()
        return
      }

      if (hasManyErrors) this.fallbackIfAudioTrackIsDeleted()
    }

    // HLS.js already retries non fatal network errors
    if (!data.fatal) return

    if (this.errorCounts[Hlsjs.ErrorTypes.NETWORK_ERROR] <= this.maxNetworkErrorRecovery) {
      logger.info('trying to recover network error')

      // Wait 1 second and retry
      clearTimeout(this.networkRecoveryTimeout)
      this.networkRecoveryTimeout = setTimeout(() => this.retryLoad(), 1000)

      // Reset error count on success
      if (!this.waitingNetworkRecovery) {
        this.waitingNetworkRecovery = true

        this.hls.once(Hlsjs.Events.FRAG_LOADED, () => {
          this.waitingNetworkRecovery = false
          this.errorCounts[Hlsjs.ErrorTypes.NETWORK_ERROR] = 0
        })
      }

      return
    }

    this._handleUnrecoverableError(error)
  }

  private retryLoad () {
    if (this.hls.levels.length === 0) {
      this.hls.loadSource(this.hls.url)

      if (this.player.paused()) {
        if (this.hlsjsConfig.autoStartLoad === false) this.videoElement.addEventListener('play', this.handlers.play)
        return
      }
    }

    this.hls.startLoad()
  }

  private _onError (_event: any, data: ErrorData) {
    // A fragment load was cancelled for example on user seek
    if (data.details === Hlsjs.ErrorDetails.INTERNAL_ABORTED) return

    const error: { message: string, code?: number } = {
      message: `HLS.js error: ${data.type} - fatal: ${data.fatal} - ${data.details}`
    }

    // Only count fatal errors: HLS.js recovers from the others by itself
    if (data.fatal) {
      if (this.errorCounts[data.type]) this.errorCounts[data.type] += 1
      else this.errorCounts[data.type] = 1
    }

    // Google Bot doesn't support our codecs, but it should not prevent indexing
    // Browsers without H.264 support (Chromium builds without proprietary codecs, often bots) can't play our videos
    if (!/googlebot/i.test(navigator.userAgent) && !this.isUnsupportedCodecsError(data)) {
      if (data.fatal) logger.error(error.message, this.buildErrorLogMeta(data))
      else logger.clientWarn(error.message)
    }

    if (data.type === Hlsjs.ErrorTypes.NETWORK_ERROR) {
      error.code = 2
      this._handleNetworkError(error, data)
    } else if (
      data.fatal && data.type === Hlsjs.ErrorTypes.MEDIA_ERROR &&
      data.details !== Hlsjs.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR
    ) {
      error.code = 3
      this._handleMediaError(error)
    } else if (data.fatal) {
      this._handleUnrecoverableError(error)
    }
  }

  private isUnsupportedCodecsError (data: ErrorData) {
    if (data.details !== Hlsjs.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR) return false

    const mediaSource: typeof MediaSource = (window as any).ManagedMediaSource || window.MediaSource

    return mediaSource?.isTypeSupported('video/mp4;codecs="avc1.42E01E"') !== true
  }

  private buildErrorLogMeta (data: ErrorData) {
    return {
      currentTime: this.player.currentTime(),
      err: data.error,

      type: data.type,
      details: data.details,
      fatal: data.fatal,
      reason: data.reason,
      url: data.url,
      level: data.level,
      parent: data.parent,
      mimeType: data.mimeType,
      sourceBufferName: data.sourceBufferName,
      buffer: data.buffer,

      response: data.response
        ? { code: data.response.code, text: data.response.text }
        : undefined,

      context: data.context
        ? {
          type: data.context.type,
          url: data.context.url,
          level: data.context.level,
          id: data.context.id,
          groupId: data.context.groupId
        }
        : undefined,

      frag: data.frag
        ? {
          type: data.frag.type,
          sn: data.frag.sn,
          level: data.frag.level,
          url: data.frag.url,
          start: data.frag.start,
          duration: data.frag.duration
        }
        : undefined,

      errorAction: data.errorAction
        ? { action: data.errorAction.action, retryCount: data.errorAction.retryCount }
        : undefined
    }
  }

  // ---------------------------------------------------------------------------

  private buildLevelLabel (level: Level) {
    return this.player.srOptions_.levelLabelHandler(level, this.player)
  }

  private _removeQuality (index: number) {
    this.hls.removeLevel(index)
    this.player.peertubeResolutions().remove(index)
    this.hls.currentLevel = -1
  }

  private _notifyVideoQualities () {
    if (!this.metadata) return

    const resolutions: PeerTubeResolution[] = []

    this.metadata.levels.forEach((level, index) => {
      resolutions.push({
        id: index,
        height: level.height,
        width: level.width,
        bitrate: level.bitrate,
        label: this.buildLevelLabel(level),
        selected: level.id === this.hls.manualLevel,

        selectCallback: () => this.manuallySelectVideoLevel(index)
      })
    })

    // Add a manually injected "Audio only" quality that will reloads hls.js
    const videoResolutions = resolutions.filter(r => r.height !== 0)
    if (videoResolutions.length !== 0 && this.currentAudioTrack) {
      resolutions.push({
        id: -2, // -1 is for "Auto quality"
        height: 0,
        label: this.player.localize('Audio only'),
        selected: false,
        selectCallback: () => {
          if (this.audioMode) return
          this.audioMode = true

          this.updateToAudioOrVideo({ source: this.currentAudioTrack.url, autoplay: true })
        }
      })
    }

    resolutions.push({
      id: -1,
      label: this.player.localize('Auto'),
      selected: true,
      selectCallback: () => this.manuallySelectVideoLevel(-1)
    })

    this.player.peertubeResolutions().add(resolutions)

    const preferredResolution = this.pickPreferredResolution(resolutions)
    if (preferredResolution) {
      this.player.peertubeResolutions().select({ id: preferredResolution.id, fireCallback: true })
    }
  }

  private pickPreferredResolution (resolutions: PeerTubeResolution[]) {
    const preferredHeight = getStoredPreferredResolution()
    if (preferredHeight === undefined) return undefined

    const selectableResolutions = resolutions
      .filter(r => r.id !== -1 && r.height !== undefined)
      .sort((a, b) => a.height - b.height)

    if (selectableResolutions.length === 0) return undefined

    const exactMatch = selectableResolutions.find(r => r.height === preferredHeight)
    if (exactMatch) return exactMatch

    const nearestAbove = selectableResolutions.find(r => r.height >= preferredHeight)
    if (nearestAbove) return nearestAbove

    return selectableResolutions[selectableResolutions.length - 1]
  }

  private manuallySelectVideoLevel (index: number) {
    if (this.audioMode) {
      this.audioMode = false
      this.updateToAudioOrVideo({ source: this.source.src, startLevel: index, autoplay: true })
      return
    }

    this.hls.currentLevel = index
  }

  private _notifyAudioTracks () {
    this.audioTracks = this.metadata.audioTracks.filter(t => !!t.url)

    const preferredAudioTrack = this.pickPreferredAudioTrack()
    this.currentAudioTrack = preferredAudioTrack || this.getDefaultAudioTrack()

    this.player.peertubeAudioTracks().set(
      this.audioTracks.map((audioTrack, index) => ({
        id: index,
        label: this.player.srOptions_.audioTrackLabelHandler(audioTrack, this.player),
        name: audioTrack.name,
        language: audioTrack.lang,
        selected: audioTrack === this.currentAudioTrack,

        selectCallback: () => this.manuallySelectAudioTrack(audioTrack)
      }))
    )

    if (preferredAudioTrack) this.hls.setAudioOption(this.buildAudioOption(preferredAudioTrack))
  }

  private pickPreferredAudioTrack () {
    const preferred = getStoredPreferredAudioTrack()
    if (!preferred) return undefined

    const sameLanguage = this.audioTracks.filter(t => t.lang === preferred.language)

    return sameLanguage.find(t => t.name === preferred.name) || sameLanguage[0]
  }

  private manuallySelectAudioTrack (audioTrack: MediaPlaylist) {
    this.currentAudioTrack = audioTrack
    this.audioTrackErrorCount = 0
    this.audioTrackCheck?.abort()

    if (this.audioMode) {
      this.updateToAudioOrVideo({ source: audioTrack.url, autoplay: this.pendingReload?.autoplay ?? !this.player.paused() })
      return
    }

    this.hls.setAudioOption(this.buildAudioOption(audioTrack))
  }

  private getDefaultAudioTrack () {
    return this.audioTracks.find(t => t.default) || this.audioTracks[0]
  }

  private buildAudioOption (audioTrack: MediaPlaylist) {
    return {
      lang: audioTrack.lang,
      name: audioTrack.name,

      flushImmediate: true
    }
  }

  private isAdditionalAudioTrackError (data: ErrorData) {
    if (this.currentAudioTrack === this.getDefaultAudioTrack()) return false

    if (this.audioMode) return true

    const types: string[] = [ data.context?.type, data.frag?.type ]

    return types.includes('audioTrack') || types.includes('audio')
  }

  private isNotFoundCode (code: number) {
    return code === 404 || code === 410
  }

  private async fallbackIfAudioTrackIsDeleted () {
    this.audioTrackCheck?.abort()

    const check = new AbortController()
    this.audioTrackCheck = check

    const isDeleted = await this.isCurrentAudioTrackDeleted(check.signal)

    if (isDeleted && !check.signal.aborted) this.fallbackToDefaultAudioTrack()
  }

  private async isCurrentAudioTrackDeleted (signal: AbortSignal) {
    const { url } = this.currentAudioTrack

    const status = await this.requestPlaylistStatus(url, signal)
    if (this.isNotFoundCode(status)) return true
    if (!this.isForbiddenOrUnknownCode(status)) return false

    if (await this.requestPlaylistStatus(this.getDefaultAudioTrack().url, signal) !== 200) return false

    const newStatus = await this.requestPlaylistStatus(url, signal)

    return this.isNotFoundCode(newStatus) || this.isForbiddenOrUnknownCode(newStatus)
  }

  private isForbiddenOrUnknownCode (code: number) {
    return code === undefined || code === 403
  }

  private async requestPlaylistStatus (url: string, signal: AbortSignal) {
    try {
      const { status } = await fetch(url, {
        headers: this.hlsjsConfig.buildRequestHeaders?.(url),
        signal,
        cache: 'no-store'
      })

      return status
    } catch (err) {
      if (!signal.aborted) logger.info('Cannot request playlist ' + url, err)

      return undefined
    }
  }

  private fallbackToDefaultAudioTrack () {
    logger.info('Going back to the default audio track after a network error')

    this.errorCounts[Hlsjs.ErrorTypes.NETWORK_ERROR] = 0

    this.player.peertubeAudioTracks().select({
      id: this.audioTracks.indexOf(this.getDefaultAudioTrack()),
      fireCallback: true
    })
  }

  private cancelNetworkRecovery () {
    clearTimeout(this.networkRecoveryTimeout)
    this.audioTrackCheck?.abort()
  }

  private _startLoad () {
    this.hls.startLoad(this.hlsjsConfig.startPosition || -1)
    this.videoElement.removeEventListener('play', this.handlers.play)
  }

  private _onMetaData (_event: any, data: ManifestParsedData) {
    // This could arrive before 'loadedqualitydata' handlers is registered, remember it so we can raise it later
    this.metadata = data
    this._notifyAudioTracks()
    this._notifyVideoQualities()
  }

  private initialize () {
    this.liveEnded = false

    this.buildBaseConfig()

    if ([ '', 'auto' ].includes(this.videoElement.preload) && !this.videoElement.autoplay && this.hlsjsConfig.autoStartLoad === undefined) {
      this.hlsjsConfig.autoStartLoad = false
    }

    // If the user explicitly sets autoStartLoad to false, we're not going to enter the if block above
    // That's why we have a separate if block here to set the 'play' listener
    if (this.hlsjsConfig.autoStartLoad === false) {
      this.handlers.play = this._startLoad.bind(this)
      this.videoElement.addEventListener('play', this.handlers.play)
    }

    this.hls = new HlsWithP2P({
      ...omit(this.hlsjsConfig, [ 'p2pMediaLoaderOptions' ]),

      p2p: {
        core: this.hlsjsConfig.p2pMediaLoaderOptions
      }
    })

    this.player.trigger('hlsjs-initialized', { hlsjs: this.hls })

    this.hls.on(Hlsjs.Events.ERROR, (event, data) => this._onError(event, data))
    this.hls.on(Hlsjs.Events.MANIFEST_PARSED, (event, data) => this._onMetaData(event, data))
    this.hls.on(Hlsjs.Events.LEVEL_LOADED, (_event, data) => {
      // The DVR plugin will auto seek to "live edge" on start up
      // hls.js target latency includes the one set by p2p-media-loader if it places the player in the live window
      const targetLatency = this.hls.targetLatency

      if (typeof targetLatency === 'number' && isFinite(targetLatency)) {
        this.edgeMargin = targetLatency
      } else if (this.hlsjsConfig.liveSyncDuration) {
        this.edgeMargin = this.hlsjsConfig.liveSyncDuration
      } else if (this.hlsjsConfig.liveSyncDurationCount) {
        this.edgeMargin = this.hlsjsConfig.liveSyncDurationCount * data.details.targetduration
      }

      if (this.isLive && !data.details.live) {
        this.liveEnded = true
        this.player.trigger('hlsjs-live-ended')
      }

      this.isLive = data.details.live
      this.dvrDuration = data.details.totalduration

      this._duration = this.isLive
        ? Infinity
        : data.details.totalduration

      // Increase network error recovery for lives since they can be broken (server restart, stream interruption etc)
      if (this.isLive) this.maxNetworkErrorRecovery = 30
    })

    this.registerLevelEventSwitch()
    this.registerAudioTrackEventSwitch()

    this.hls.once(Hlsjs.Events.FRAG_LOADED, () => {
      // Emit custom 'loadedmetadata' event for parity with `videojs-contrib-hls`
      // Ref: https://github.com/videojs/videojs-contrib-hls#loadedmetadata
      this.tech.trigger('loadedmetadata')
    })

    this.hls.attachMedia(this.videoElement)
    this.hls.loadSource(this.source.src)
  }

  private updateToAudioOrVideo (options: {
    source: string
    startLevel?: number
    autoplay: boolean
  }) {
    const { source, startLevel, autoplay } = options

    this.player.addClass('vjs-updating-resolution')

    const startPosition = this.pendingReload?.startPosition ?? this.player.currentTime()
    this.pendingReload = { startPosition, autoplay }

    this.dispose()

    this.buildBaseConfig()
    this.hlsjsConfig.autoStartLoad = true
    this.player.autoplay(autoplay ? 'play' : false)

    this.hls = new HlsWithP2P({
      ...omit(this.hlsjsConfig, [ 'p2pMediaLoaderOptions' ]),

      p2p: {
        core: this.hlsjsConfig.p2pMediaLoaderOptions
      },

      startPosition: this.duration() === Infinity
        ? undefined
        : startPosition,

      audioPreference: this.currentAudioTrack
        ? this.buildAudioOption(this.currentAudioTrack)
        : undefined,

      startLevel
    })

    this.player.trigger('hlsjs-initialized', { hlsjs: this.hls })

    this.hls.on(Hlsjs.Events.ERROR, (event, data) => this._onError(event, data))
    this.registerLevelEventSwitch()
    this.registerAudioTrackEventSwitch()

    this.hls.attachMedia(this.videoElement)
    this.hls.loadSource(source)

    this.player.one('canplay', () => {
      this.pendingReload = undefined
      this.player.removeClass('vjs-updating-resolution')
    })
  }

  private registerLevelEventSwitch () {
    this.hls.on(Hlsjs.Events.LEVEL_SWITCHING, (_e, data: LevelSwitchingData) => {
      let resolutionId = data.level
      let autoResolutionChosenId = -1

      if (this.audioMode) {
        resolutionId = -2
      } else if (this.hls.autoLevelEnabled) {
        resolutionId = -1
        autoResolutionChosenId = data.level
      }

      this.player.peertubeResolutions().select({ id: resolutionId, autoResolutionChosenId, fireCallback: false })
    })
  }

  private registerAudioTrackEventSwitch () {
    this.hls.on(Hlsjs.Events.AUDIO_TRACK_SWITCHING, (_e, data: AudioTrackSwitchingData) => {
      const id = this.audioTracks.findIndex(t => t.url === data.url)
      if (id === -1) return

      this.currentAudioTrack = this.audioTracks[id]
      this.player.peertubeAudioTracks().select({ id, fireCallback: false })
    })

    this.hls.on(Hlsjs.Events.FRAG_LOADED, (_e, data: FragLoadedData) => {
      const type: string = data.frag.type

      if (this.audioMode || type === 'audio') this.audioTrackErrorCount = 0
    })
  }

  private buildBaseConfig () {
    const techOptions = this.tech.options_ as HlsjsConfigHandlerOptions
    const srOptions_ = this.player.srOptions_

    const hlsjsConfigRef = srOptions_?.hlsjsConfig || techOptions.hlsjsConfig

    // Hls.js will write to the reference thus change the object for later streams
    this.hlsjsConfig = hlsjsConfigRef
      ? { ...hlsjsConfigRef }
      : {}
  }
}
