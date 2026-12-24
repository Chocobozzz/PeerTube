import { arrayify } from '@peertube/peertube-core-utils'
import { VideoObject } from '@peertube/peertube-models'
import { peertubeTruncate } from '@peertube/peertube-node-utils'
import { createLogger } from '@server/helpers/logger.js'
import { ACTIVITY_PUB, CONSTRAINTS_FIELDS } from '@server/initializers/constants.js'
import { basename } from 'path'
import validator from 'validator'
import { isVideoAudioTrackLabelValid, isVideoAudioTrackLanguageValid } from '../video-audio-tracks.js'
import { isActivityPubUrlValid } from './misc.js'

const logger = createLogger()

// Audio tracks are optional: ignore the invalid ones instead of refusing the video
export function setValidRemoteAudioTracks (video: Pick<VideoObject, 'audioTrack'>) {
  if (!Array.isArray(video.audioTrack)) {
    video.audioTrack = []
    return
  }

  if (video.audioTrack.length > ACTIVITY_PUB.MAX_VIDEO_AUDIO_TRACKS) {
    logger.debug('Truncating remote audio track array from %d to %d entries.', video.audioTrack.length, ACTIVITY_PUB.MAX_VIDEO_AUDIO_TRACKS)

    video.audioTrack = video.audioTrack.slice(0, ACTIVITY_PUB.MAX_VIDEO_AUDIO_TRACKS)
  }

  const languages = new Set<string>()

  video.audioTrack = video.audioTrack.filter(audioTrack => {
    if (!audioTrack || typeof audioTrack.identifier !== 'string') return false
    if (!isVideoAudioTrackLanguageValid(audioTrack.identifier) || languages.has(audioTrack.identifier)) return false

    if (typeof audioTrack.name === 'string') {
      audioTrack.name = peertubeTruncate(audioTrack.name, { length: CONSTRAINTS_FIELDS.VIDEO_AUDIO_TRACKS.LABEL.max })
    }

    if (!isVideoAudioTrackLabelValid(audioTrack.name)) return false

    audioTrack.url = arrayify(audioTrack.url).filter(u => isRemoteAudioTrackUrlValid(u))

    const mediaTypes = audioTrack.url.map(u => u.mediaType)
    if (!mediaTypes.includes('audio/mp4') || !mediaTypes.includes('application/x-mpegURL')) return false

    languages.add(audioTrack.identifier)
    return true
  })
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function isRemoteAudioTrackUrlValid (url: any) {
  if (url?.type !== 'Link' || !isActivityPubUrlValid(url.href)) return false
  if (url.mediaType === 'application/x-mpegURL') return true

  return url.mediaType === 'audio/mp4' &&
    basename(url.href).length <= CONSTRAINTS_FIELDS.VIDEO_AUDIO_TRACKS.FILENAME.max &&
    validator.default.isInt(url.size + '', { min: 0, max: Number.MAX_SAFE_INTEGER })
}
