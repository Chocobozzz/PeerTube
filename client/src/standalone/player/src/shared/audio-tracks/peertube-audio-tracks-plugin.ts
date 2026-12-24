import videojs from 'video.js'
import { PeerTubeAudioTrack, VideojsPlayer, VideojsPlugin } from '../../types'

const Plugin = videojs.getPlugin('plugin') as typeof VideojsPlugin

class PeerTubeAudioTracksPlugin extends Plugin {
  declare private audioTracks: PeerTubeAudioTrack[]

  constructor (player: VideojsPlayer) {
    super(player)

    this.audioTracks = []

    player.on('video-change', () => this.set([]))
  }

  set (audioTracks: PeerTubeAudioTrack[]) {
    if (this.audioTracks.length === 0 && audioTracks.length === 0) return

    this.audioTracks = audioTracks

    this.trigger('audio-tracks-updated')
  }

  getAudioTracks () {
    return this.audioTracks
  }

  getSelected () {
    return this.audioTracks.find(t => t.selected)
  }

  select (options: {
    id: number
    fireCallback: boolean
  }) {
    const { id, fireCallback } = options

    const audioTrack = this.audioTracks.find(t => t.id === id)
    if (!audioTrack || audioTrack.selected) return

    for (const t of this.audioTracks) {
      t.selected = t === audioTrack
    }

    if (fireCallback) audioTrack.selectCallback()

    this.trigger('audio-track-changed')
  }
}

videojs.registerPlugin('peertubeAudioTracks', PeerTubeAudioTracksPlugin)
export { PeerTubeAudioTracksPlugin }
