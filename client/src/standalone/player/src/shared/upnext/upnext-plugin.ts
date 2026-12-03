import videojs from 'video.js'
import { UpNextPluginOptions, VideojsPlayer, VideojsPlugin } from '../../types'
import { EndCard, EndCardOptions } from './end-card'

const Plugin = videojs.getPlugin('plugin') as typeof VideojsPlugin

class UpNextPlugin extends Plugin {
  constructor (player: VideojsPlayer, options: UpNextPluginOptions) {
    super(player)

    const settings: EndCardOptions = {
      next: options.next,
      getTitle: options.getTitle,
      timeout: options.timeout,
      cancelText: player.localize('Cancel'),
      headText: player.localize('Up Next'),
      suspendedText: player.localize('Autoplay is suspended'),
      isDisplayed: options.isDisplayed,
      isSuspended: options.isSuspended
    }

    this.player.ready(() => {
      player.addClass('vjs-upnext')
    })

    const component = new EndCard(player, settings)

    player.addChild(component)
    this.on('dispose', () => {
      // Component.dispose() doesn't remove the component from its parent
      player.removeChild(component)
      component.dispose()
    })
  }
}

videojs.registerPlugin('upnext', UpNextPlugin)
export { UpNextPlugin }
