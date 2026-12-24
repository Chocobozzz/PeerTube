import { UploadFilesForCheck } from 'express'
import validator from 'validator'
import { CONSTRAINTS_FIELDS, MIMETYPES, VIDEO_TEXT_LANGUAGES } from '../../initializers/constants.js'
import { exists, isFileValid } from './misc.js'

export function isVideoAudioTrackLanguageValid (value: any) {
  return exists(value) && Object.hasOwn(VIDEO_TEXT_LANGUAGES, value)
}

// The label is written in the HLS master playlist: a line break would let it add its own tags
export function isVideoAudioTrackLabelValid (value: any) {
  return typeof value === 'string' &&
    validator.default.isLength(value, CONSTRAINTS_FIELDS.VIDEO_AUDIO_TRACKS.LABEL) &&
    value.trim().length !== 0 &&
    /[\p{Cc}\u2028\u2029]/u.test(value) === false
}

export function isVideoAudioTrackFileMimeTypeValid (files: UploadFilesForCheck, field: string) {
  return isFileValid({
    files,
    mimeTypeRegex: MIMETYPES.VIDEO_AUDIO_TRACK.MIMETYPES_REGEX,
    field,
    maxSize: null
  })
}
