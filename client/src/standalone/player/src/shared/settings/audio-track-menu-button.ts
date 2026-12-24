import videojs from 'video.js'
import { VideojsMenu, VideojsMenuButton, VideojsMenuButtonOptions, VideojsPlayer } from '../../types'
import { PeerTubeAudioTrackMenuItem } from './audio-track-menu-item'

const Menu = videojs.getComponent('Menu') as typeof VideojsMenu
const MenuButton = videojs.getComponent('MenuButton') as typeof VideojsMenuButton

class AudioTrackMenuButton extends MenuButton {
  constructor (player: VideojsPlayer, options?: VideojsMenuButtonOptions) {
    super(player, options)

    this.controlText('Audio Track')

    player.peertubeAudioTracks().on('audio-tracks-updated', () => this.update())

    // For parent
    player.peertubeAudioTracks().on('audio-track-changed', () => {
      setTimeout(() => this.trigger('label-updated'))
    })
  }

  updateARIAAttributes () {
    this.el().setAttribute('aria-label', this.player().localize('Audio Track'))
  }

  createMenu () {
    const menu = new Menu(this.player_, { menuButton: this })

    for (const audioTrack of this.player().peertubeAudioTracks().getAudioTracks()) {
      menu.addItem(
        new PeerTubeAudioTrackMenuItem(this.player_, {
          id: audioTrack.id + '',
          audioTrackId: audioTrack.id,
          label: audioTrack.label,
          selected: audioTrack.selected
        })
      )
    }

    return menu
  }

  update () {
    super.update()

    this.trigger('audio-track-menu-changed')
  }

  hasChoice () {
    return this.player().peertubeAudioTracks().getAudioTracks().length > 1
  }

  buildCSSClass () {
    return 'vjs-audio-track-button ' + super.buildCSSClass()
  }

  buildWrapperCSSClass () {
    return 'vjs-audio-track-control ' + super.buildWrapperCSSClass()
  }
}

videojs.registerComponent('AudioTrackMenuButton', AudioTrackMenuButton)

export { AudioTrackMenuButton }
