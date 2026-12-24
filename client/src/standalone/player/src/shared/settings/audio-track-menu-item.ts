import { escapeHTML } from '@peertube/peertube-core-utils'
import videojs from 'video.js'
import { clearStoredPreferredAudioTrack, savePreferredAudioTrack } from '../../peertube-player-local-storage'
import { VideojsMenuItem, VideojsMenuItemOptions, VideojsPlayer } from '../../types'

const MenuItem = videojs.getComponent('MenuItem') as typeof VideojsMenuItem

export interface AudioTrackMenuItemOptions extends VideojsMenuItemOptions {
  audioTrackId?: number
}

// video.js already has a component named "AudioTrackMenuItem"
class PeerTubeAudioTrackMenuItem extends MenuItem {
  declare readonly audioTrackId: number
  declare private readonly label: string

  declare private updateSelectionHandler: () => void

  constructor (player: VideojsPlayer, options?: AudioTrackMenuItemOptions) {
    super(player, { ...options, selectable: true })

    this.audioTrackId = options.audioTrackId
    this.label = options.label

    this.updateSelectionHandler = () => this.updateSelection()
    player.peertubeAudioTracks().on('audio-track-changed', this.updateSelectionHandler)
  }

  dispose () {
    this.player().peertubeAudioTracks().off('audio-track-changed', this.updateSelectionHandler)

    super.dispose()
  }

  handleClick (event: any) {
    super.handleClick(event)

    this.player().peertubeAudioTracks().select({ id: this.audioTrackId, fireCallback: true })

    // The original audio of a video without language can't be found again in another video
    const selected = this.player().peertubeAudioTracks().getSelected()
    if (selected?.language) savePreferredAudioTrack({ language: selected.language, name: selected.name })
    else clearStoredPreferredAudioTrack()
  }

  // The settings menu injects this label as HTML, but it has been written by the uploader
  getLabel () {
    return `<span class="vjs-audio-track-label">${escapeHTML(this.label)}</span>`
  }

  private updateSelection () {
    this.selected(this.audioTrackId === this.player().peertubeAudioTracks().getSelected()?.id)
  }
}

videojs.registerComponent('PeerTubeAudioTrackMenuItem', PeerTubeAudioTrackMenuItem)

export { PeerTubeAudioTrackMenuItem }
