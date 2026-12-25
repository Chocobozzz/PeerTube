import { hasAudioStream } from '@peertube/peertube-ffmpeg'
import { HttpStatusCode, ServerErrorCode, UserRight } from '@peertube/peertube-models'
import {
  isVideoAudioTrackFileMimeTypeValid,
  isVideoAudioTrackLabelValid,
  isVideoAudioTrackLanguageValid
} from '@server/helpers/custom-validators/video-audio-tracks.js'
import { isVideoFileSizeValid } from '@server/helpers/custom-validators/videos.js'
import { cleanUpReqFiles } from '@server/helpers/express-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { CONSTRAINTS_FIELDS } from '@server/initializers/constants.js'
import { isLocalVideoAudioTrackAccepted } from '@server/lib/moderation.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { VideoAudioTrackModel } from '@server/models/video/video-audio-track.js'
import { VideoJobInfoModel } from '@server/models/video/video-job-info.js'
import { MVideoWithAllFiles } from '@server/types/models/index.js'
import express from 'express'
import { body, param } from 'express-validator'
import {
  areValidationErrors,
  checkCanManageVideo,
  checkCanSeeVideo,
  checkUserQuota,
  doesVideoAudioTrackExist,
  doesVideoExist,
  isValidVideoIdParam,
  isValidVideoPasswordHeader
} from '../shared/index.js'
import { checkVideoFileCanBeEdited } from './shared/video-validators.js'

const logger = createLogger('api', 'audio-track')

const isValidAudioTrackLanguageParam = () => {
  return param('audioTrackLanguage')
    .custom(isVideoAudioTrackLanguageValid).withMessage('Should have a valid audio track language')
}

export const addVideoAudioTrackValidator = [
  isValidVideoIdParam('videoId'),

  isValidAudioTrackLanguageParam(),

  body('label')
    .optional()
    .custom(isVideoAudioTrackLabelValid).withMessage(
      `Should have a label between ${CONSTRAINTS_FIELDS.VIDEO_AUDIO_TRACKS.LABEL.min} and ` +
        `${CONSTRAINTS_FIELDS.VIDEO_AUDIO_TRACKS.LABEL.max} characters long, without line breaks`
    ),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    try {
      if (!await checkAddAudioTrack(req, res)) return cleanUpReqFiles(req)
    } catch (err) {
      cleanUpReqFiles(req)

      throw err
    }

    return next()
  }
]

export const listVideoAudioTracksValidator = [
  isValidVideoIdParam('videoId'),

  isValidVideoPasswordHeader(),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!await checkRequestedVideo(req, res)) return
    if (!await checkCanSeeVideo({ req, res, video: res.locals.videoFull, paramId: req.params.videoId })) return

    return next()
  }
]

export const deleteVideoAudioTrackValidator = [
  isValidVideoIdParam('videoId'),

  isValidAudioTrackLanguageParam(),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!await checkRequestedVideo(req, res)) return
    if (!await checkCanManageAudioTracks(req, res)) return
    if (!await doesVideoAudioTrackExist(res.locals.videoFull, req.params.audioTrackLanguage, res)) return

    return next()
  }
]

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function checkRequestedVideo (req: express.Request, res: express.Response) {
  if (areValidationErrors(req, res)) return false

  return doesVideoExist(req.params.videoId, res, 'full')
}

function checkCanManageAudioTracks (req: express.Request, res: express.Response) {
  return checkCanManageVideo({
    user: res.locals.oauth.token.User,
    video: res.locals.videoFull,
    right: UserRight.UPDATE_ANY_VIDEO,
    req,
    res,
    checkIsLocal: true,
    checkIsOwner: false
  })
}

async function checkAddAudioTrack (req: express.Request, res: express.Response) {
  if (areValidationErrors(req, res)) return false

  if (CONFIG.TRANSCODING.ENABLED !== true || CONFIG.TRANSCODING.HLS.ENABLED !== true) {
    res.fail({
      status: HttpStatusCode.BAD_REQUEST_400,
      message: req.t('HLS transcoding is disabled on this instance')
    })
    return false
  }

  if (!await doesVideoExist(req.params.videoId, res, 'full')) return false
  if (!await checkCanManageAudioTracks(req, res)) return false

  const video = res.locals.videoFull

  if (!checkVideoFileCanBeEdited(video, req, res)) return false
  if (!checkHasHLSVideoStream(video, req, res)) return false
  if (!await checkNoPendingTranscoding(req, res)) return false

  return checkAudioTrackFile(req, res)
}

function checkHasHLSVideoStream (video: MVideoWithAllFiles, req: express.Request, res: express.Response) {
  if (video.getHLSPlaylist()?.VideoFiles.some(f => f.hasVideo())) return true

  res.fail({
    status: HttpStatusCode.BAD_REQUEST_400,
    message: req.t('Cannot add an audio track to a video without an HLS playlist that contains a video stream')
  })

  return false
}

async function checkNoPendingTranscoding (req: express.Request, res: express.Response) {
  const video = res.locals.videoFull

  const info = await VideoJobInfoModel.load(video.id)
  if (info?.pendingTranscode > 0) {
    res.fail({
      status: HttpStatusCode.CONFLICT_409,
      type: ServerErrorCode.VIDEO_ALREADY_BEING_TRANSCODED,
      message: req.t('This video is already being transcoded')
    })
    return false
  }

  const existingTrack = await VideoAudioTrackModel.loadByVideoIdAndLanguage(video.id, req.params.audioTrackLanguage)
  if (existingTrack?.isBeingTranscoded()) {
    res.fail({
      status: HttpStatusCode.CONFLICT_409,
      message: req.t('This audio track is already being transcoded')
    })
    return false
  }

  return true
}

async function checkAudioTrackFile (req: express.Request, res: express.Response) {
  const files = req.files as express.UploadFilesForCheck

  if (!isVideoAudioTrackFileMimeTypeValid(files, 'audiofile')) {
    res.fail({
      status: HttpStatusCode.UNSUPPORTED_MEDIA_TYPE_415,
      message: req.t(
        'This file is not supported. Please, make sure it is of the following type: {types}',
        { types: CONSTRAINTS_FIELDS.VIDEO_AUDIO_TRACKS.EXTNAME.join(', ') }
      )
    })
    return false
  }

  const file: Express.Multer.File = req.files['audiofile'][0]

  if (!isVideoFileSizeValid(file.size.toString())) {
    res.fail({
      status: HttpStatusCode.PAYLOAD_TOO_LARGE_413,
      message: req.t('This file is too large. It exceeds the maximum file size authorized'),
      type: ServerErrorCode.MAX_FILE_SIZE_REACHED
    })
    return false
  }

  const channelUser = { id: res.locals.videoFull.VideoChannel.Account.userId }
  if (!await checkUserQuota({ channelUser, uploadSize: file.size, req, res })) return false

  if (!await containsAudioStream(file.path)) {
    res.fail({
      status: HttpStatusCode.BAD_REQUEST_400,
      message: req.t('This file does not contain a readable audio stream')
    })
    return false
  }

  return checkAudioTrackIsAccepted(file, req, res)
}

async function checkAudioTrackIsAccepted (file: Express.Multer.File, req: express.Request, res: express.Response) {
  const acceptParameters = {
    video: res.locals.videoFull,
    audioTrackBody: { language: req.params.audioTrackLanguage, label: req.body.label },
    audioFile: file,
    user: res.locals.oauth.token.User
  }

  const acceptedResult = await Hooks.wrapFun(
    isLocalVideoAudioTrackAccepted,
    acceptParameters,
    'filter:api.video-audio-track.upload.accept.result'
  )

  if (acceptedResult?.accepted === true) return true

  logger.info('Refused local audio track.', { acceptedResult, audioTrackBody: acceptParameters.audioTrackBody, audioFile: file })

  res.fail({
    status: HttpStatusCode.FORBIDDEN_403,
    message: acceptedResult?.errorMessage || req.t('Refused local audio track')
  })

  return false
}

async function containsAudioStream (path: string) {
  try {
    return await hasAudioStream(path)
  } catch (err) {
    logger.debug('Cannot probe audio track file %s.', path, { err })

    return false
  }
}
