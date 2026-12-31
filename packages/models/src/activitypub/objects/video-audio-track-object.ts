import { ActivityIdentifierObject } from './common-objects.js'

export interface VideoAudioTrackObject extends ActivityIdentifierObject {
  url: (VideoAudioTrackFileUrlObject | VideoAudioTrackPlaylistUrlObject)[]
}

export interface VideoAudioTrackFileUrlObject {
  type: 'Link'
  mediaType: 'audio/mp4'
  href: string
  size: number
}

export interface VideoAudioTrackPlaylistUrlObject {
  type: 'Link'
  mediaType: 'application/x-mpegURL'
  href: string
}
