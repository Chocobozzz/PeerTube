import videojs from 'video.js'
import { VideojsPlayer, type VideojsPlugin } from '../../types'

const Plugin = videojs.getPlugin('plugin') as typeof VideojsPlugin

class VideoFlipHorizontallyPlugin extends Plugin {
  declare private onFlipOn: () => void
  declare private onFlipOff: () => void

  constructor (player: VideojsPlayer) {
    super(player)

    this.onFlipOn = () => this.player.addClass('vjs-video-flip-horizontally')
    this.onFlipOff = () => this.player.removeClass('vjs-video-flip-horizontally')

    player.on('video-flip-horizontally-on', this.onFlipOn)
    player.on('video-flip-horizontally-off', this.onFlipOff)
  }

  enableFlip () {
    this.player.trigger('video-flip-horizontally-on')
  }

  disableFlip () {
    this.player.trigger('video-flip-horizontally-off')
  }

  toggleFlip () {
    if (this.player.hasClass('vjs-video-flip-horizontally')) {
      this.disableFlip()
    } else {
      this.enableFlip()
    }
  }

  dispose (): void {
    this.player.off('video-flip-horizontally-on', this.onFlipOn)
    this.player.off('video-flip-horizontally-off', this.onFlipOff)

    this.player.removeClass('vjs-video-flip-horizontally')

    super.dispose()
  }
}

videojs.registerPlugin('videoFlipHorizontallyPlugin', VideoFlipHorizontallyPlugin)

export { VideoFlipHorizontallyPlugin }
