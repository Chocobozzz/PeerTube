import {
  HttpStatusCode,
  ServerErrorCode,
  UserRight,
  VideoCreateUpdateCommon,
  VideosCommonQuery,
  VideoState
} from '@peertube/peertube-models'
import { isHostValid } from '@server/helpers/custom-validators/servers.js'
import { VideoLoadType } from '@server/lib/model-loaders/video.js'
import {
  buildVideoUploadXFile,
  makeUploadXFileAvailableForHookIfNeeded,
  stageResumableUploadImagesIfNeeded,
  validateCompletedUploadX,
  videoUploadx
} from '@server/lib/uploadx.js'
import { getMaxQualityBytesWithPendingAudioTracks } from '@server/lib/video-audio-tracks.js'
import { ChangeOwnershipModel } from '@server/models/video/change-ownership.js'
import { ExpressPromiseHandler } from '@server/types/express-handler.js'
import { MVideoFull } from '@server/types/models/index.js'
import express from 'express'
import { body, param, query, ValidationChain } from 'express-validator'
import {
  exists,
  hasArrayLength,
  isBooleanValid,
  isDateValid,
  isFileValid,
  isIdValid,
  isNotEmptyIntArray,
  toArray,
  toBooleanOrNull,
  toIntArray,
  toIntOrNull,
  toValueOrNull
} from '../../../helpers/custom-validators/misc.js'
import { isBooleanBothQueryValid, isNumberArray, isStringArray } from '../../../helpers/custom-validators/search.js'
import {
  areVideoTagsValid,
  isNSFWFlagsValid,
  isNSFWSummaryValid,
  isScheduleVideoUpdatePrivacyValid,
  isValidPasswordProtectedPrivacy,
  isVideoCategoryValid,
  isVideoCommentsPolicyValid,
  isVideoDescriptionValid,
  isVideoImageValid,
  isVideoIncludeValid,
  isVideoLanguageValid,
  isVideoLicenceValid,
  isVideoNameValid,
  isVideoPrivacyValid,
  isVideoPublicationDateValid,
  isVideoAIUsageArrayValid,
  isVideoAIUsageValid,
  isVideoCommercialContentValid,
  isVideoRecommendationScopeValid,
  isVideoSourceFilenameValid,
  isVideoSupportValid
} from '../../../helpers/custom-validators/videos.js'
import { cleanUpReqFiles } from '../../../helpers/express-utils.js'
import { createLogger } from '../../../helpers/logger.js'
import { getVideoWithAttributes } from '../../../helpers/video.js'
import { CONFIG } from '../../../initializers/config.js'
import { CONSTRAINTS_FIELDS, OVERVIEWS } from '../../../initializers/constants.js'
import { VideoModel } from '../../../models/video/video.js'
import {
  areValidationErrors,
  checkCanAccessVideoStaticFiles,
  checkCanManageVideo,
  checkCanModerateVideoOwner,
  checkCanSeeVideo,
  checkCanSeeVideoOfMutedOwner,
  checkUserQuota,
  doesChannelIdExist,
  doesVideoExist,
  doesVideoFileOfVideoExist,
  isValidVideoIdParam,
  isValidVideoPasswordHeader
} from '../shared/index.js'
import { addDurationToVideoFileIfNeeded, commonVideoFileChecks, isVideoFileAccepted } from './shared/index.js'

const logger = createLogger()

const getVideoUploadCommonValidator = () => [
  body('name')
    .trim()
    .custom(isVideoNameValid).withMessage(
      `Should have a video name between ${CONSTRAINTS_FIELDS.VIDEOS.NAME.min} and ${CONSTRAINTS_FIELDS.VIDEOS.NAME.max} characters long`
    ),

  body('channelId')
    .customSanitizer(toIntOrNull)
    .custom(isIdValid),

  body('videoPasswords')
    .optional()
    .isArray()
    .withMessage('Video passwords should be an array.'),

  body('generateTranscription')
    .optional()
    .customSanitizer(toBooleanOrNull)
    .custom(isBooleanValid).withMessage('Should have a valid generateTranscription boolean')
]

export const videosAddLegacyValidator = [
  ...getCommonVideoEditAttributes(),
  ...getVideoUploadCommonValidator(),

  body('videofile')
    .custom((_, { req }) => isFileValid({ files: req.files, field: 'videofile', mimeTypeRegex: null, maxSize: null }))
    .withMessage('Should have a file'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return cleanUpReqFiles(req)

    const uploadFile: express.VideoLegacyUploadFile = req.files['videofile'][0]

    if (
      !await commonVideoChecks({ req, res, videoFileSize: uploadFile.size, files: req.files }) ||
      !isValidPasswordProtectedPrivacy(req, res) ||
      !await addDurationToVideoFileIfNeeded({ uploadFile, res, middlewareName: 'videosAddLegacyValidator' }) ||
      !await isVideoFileAccepted({ req, res, videoBody: req.body, uploadFile, hook: 'filter:api.video.upload.accept.result' })
    ) {
      return cleanUpReqFiles(req)
    }

    return next()
  }
]

/**
 * Gets called after the last PUT request
 */
export const videosAddResumableValidator = [
  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const file = await validateCompletedUploadX({
      req,
      res,
      uploadxInstance: videoUploadx,
      buildFile: () => buildVideoUploadXFile(req.body as express.CustomUploadXFile<express.UploadNewVideoXFileMetadata>),
      validate: async file => {
        const channelOk = await doesChannelIdExist({
          id: file.metadata.channelId,
          req,
          res,
          checkCanManage: true,
          checkIsLocal: true,
          checkIsOwner: false
        })
        if (!channelOk) return false

        // The quota was checked when the upload started, but other uploads may have been completed since
        if (!await checkUserQuota({ channelUser: { id: res.locals.videoChannel.Account.userId }, uploadSize: file.size, req, res })) {
          return false
        }

        await makeUploadXFileAvailableForHookIfNeeded(file, 'filter:api.video.upload.accept.result')

        if (!await addDurationToVideoFileIfNeeded({ uploadFile: file, res, middlewareName: 'videosAddResumableValidator' })) return false

        return isVideoFileAccepted({
          req,
          res,
          uploadFile: file,
          videoBody: file.metadata,
          hook: 'filter:api.video.upload.accept.result'
        })
      }
    })
    if (!file) return

    res.locals.uploadVideoFileResumable = { ...file, originalname: file.filename }

    return next()
  }
]

/**
 * File is created in POST initialisation, and its body is saved as a 'metadata' field is saved by uploadx for later use.
 * see https://github.com/kukhariev/node-uploadx/blob/dc9fb4a8ac5a6f481902588e93062f591ec6ef03/packages/core/src/handlers/uploadx.ts
 *
 * Uploadx doesn't use next() until the upload completes, so this middleware has to be placed before uploadx
 * see https://github.com/kukhariev/node-uploadx/blob/dc9fb4a8ac5a6f481902588e93062f591ec6ef03/packages/core/src/handlers/base-handler.ts
 */
export const videosAddResumableInitValidator = [
  ...getCommonVideoEditAttributes(),
  ...getVideoUploadCommonValidator(),

  body('filename')
    .custom(isVideoSourceFilenameValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const cleanup = () => cleanUpReqFiles(req)

    logger.debug('Checking videosAddResumableInitValidator body and headers', {
      body: req.body,
      headers: req.headers,
      files: req.files
    })

    if (areValidationErrors(req, res, { omitLog: true })) return cleanup()

    const fileMetadata = res.locals.uploadVideoFileResumableMetadata
    const files = { videofile: [ fileMetadata ] }
    if (!await commonVideoChecks({ req, res, videoFileSize: fileMetadata.size, files })) return cleanup()

    if (!isValidPasswordProtectedPrivacy(req, res)) return cleanup()

    // Place thumbnail/previewfile in metadata so that uploadx saves it in .META
    // The client cannot set them: they are not kept by resumable upload metadata middleware
    try {
      for (const field of [ 'previewfile', 'thumbnailfile' ] as const) {
        if (req.files?.[field]) req.body[field] = await stageResumableUploadImagesIfNeeded(req.files[field])
      }
    } catch (err) {
      cleanup()
      throw err
    }

    return next()
  }
]

export const videosUpdateValidator = getCommonVideoEditAttributes().concat([
  isValidVideoIdParam('id'),

  body('name')
    .optional()
    .trim()
    .custom(isVideoNameValid).withMessage(
      `Should have a video name between ${CONSTRAINTS_FIELDS.VIDEOS.NAME.min} and ${CONSTRAINTS_FIELDS.VIDEOS.NAME.max} characters long`
    ),
  body('channelId')
    .optional()
    .customSanitizer(toIntOrNull)
    .custom(isIdValid),
  body('videoPasswords')
    .optional()
    .isArray()
    .withMessage('Video passwords should be an array.'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return cleanUpReqFiles(req)
    if (areErrorsInScheduleUpdate(req, res)) return cleanUpReqFiles(req)
    if (areErrorsInNSFW(req, res)) return cleanUpReqFiles(req)
    if (!await doesVideoExist(req.params.id, res)) return cleanUpReqFiles(req)

    if (!isValidPasswordProtectedPrivacy(req, res)) return cleanUpReqFiles(req)

    const video = res.locals.videoFull
    if (exists(req.body.privacy) && video.isLive && video.privacy !== req.body.privacy && video.state !== VideoState.WAITING_FOR_LIVE) {
      return res.fail({ message: req.t('Cannot update privacy of a live that has already started') })
    }

    // Check if the user who did the request is able to update the video
    const user = res.locals.oauth.token.User
    if (!await checkCanManageVideo({ user, video, right: UserRight.UPDATE_ANY_VIDEO, req, res, checkIsLocal: true, checkIsOwner: false })) {
      return cleanUpReqFiles(req)
    }

    if (
      req.body.channelId &&
      !await doesChannelIdExist({ id: req.body.channelId, req, res, checkCanManage: true, checkIsLocal: true, checkIsOwner: false })
    ) {
      return cleanUpReqFiles(req)
    }

    const targetChannel = res.locals.videoChannel

    // Not the same account as original video channel
    if (targetChannel && targetChannel.accountId !== video.VideoChannel.accountId) {
      if (!await checkCanModerateVideoOwner({ authUser: user, channel: video.VideoChannel, req, res })) {
        return cleanUpReqFiles(req)
      }

      const ownershipChange = await ChangeOwnershipModel.loadPendingByVideo(video.id)

      if (ownershipChange) {
        res.fail({
          status: HttpStatusCode.BAD_REQUEST_400,
          message: req.t('Cannot change video channel owner because there is already a pending ownership change for this video')
        })

        return cleanUpReqFiles(req)
      }

      // Check quota of the target channel
      const channelUser = { id: targetChannel.Account.userId }
      if (!await checkUserQuota({ channelUser, uploadSize: await getMaxQualityBytesWithPendingAudioTracks(video), req, res })) {
        return false
      }
    }

    return next()
  }
])

export async function checkVideoOwnerMuteConstraints (req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!await checkCanSeeVideoOfMutedOwner({ req, res, video: res.locals.videoAPI })) return

  return next()
}

export async function checkVideoFollowConstraints (req: express.Request, res: express.Response, next: express.NextFunction) {
  const video = getVideoWithAttributes(res)

  // Anybody can watch local videos
  if (video.isLocal() === true) return next()

  // Logged user
  if (res.locals.oauth) {
    // Users can search or watch remote videos
    if (CONFIG.SEARCH.REMOTE_URI.USERS === true) return next()
  }

  // Anybody can search or watch remote videos
  if (CONFIG.SEARCH.REMOTE_URI.ANONYMOUS === true) return next()

  // Check our instance follows an actor that shared this video
  if (await VideoModel.checkVideoHasInstanceFollow(video.id) === true) return next()

  return res.fail({
    status: HttpStatusCode.FORBIDDEN_403,
    message: req.t('Cannot get this video regarding follow constraints'),
    type: ServerErrorCode.DOES_NOT_RESPECT_FOLLOW_CONSTRAINTS,
    data: {
      originUrl: video.url
    }
  })
}

type FetchType = Extract<VideoLoadType, 'for-api' | 'ap' | 'full' | 'with-blacklist' | 'unsafe-immutable-only'>
export const videoGetValidatorFactory = (fetchType: FetchType) => {
  return [
    isValidVideoIdParam('id'),

    isValidVideoPasswordHeader(),

    async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (areValidationErrors(req, res)) return
      if (!await doesVideoExist(req.params.id, res, fetchType)) return

      // Controllers does not need to check video rights
      if (fetchType === 'unsafe-immutable-only') return next()

      const video = getVideoWithAttributes(res) as MVideoFull

      if (!await checkCanSeeVideo({ req, res, video, paramId: req.params.id })) return

      return next()
    }
  ]
}

export const videoFileMetadataGetValidator = [
  isValidVideoIdParam('id'),

  param('videoFileId')
    .custom(isIdValid).not().isEmpty().withMessage('Should have a valid videoFileId'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await doesVideoFileOfVideoExist(+req.params.videoFileId, req.params.id, res)) return

    return next()
  }
]

export const videosDownloadValidator = [
  isValidVideoIdParam('id'),

  param('resolution')
    .optional()
    .isInt({ min: 0 }),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await doesVideoExist(req.params.id, res, 'full')) return

    const video = getVideoWithAttributes(res)

    if (!await checkCanAccessVideoStaticFiles({ req, res, video, paramId: req.params.id })) return

    return next()
  }
]

export const videosGenerateDownloadValidator = [
  query('videoFileIds')
    .customSanitizer(toIntArray)
    .custom(isNotEmptyIntArray)
    .custom(v => hasArrayLength(v, { max: 2 })),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

export const videosRemoveValidator = [
  isValidVideoIdParam('id'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await doesVideoExist(req.params.id, res)) return

    // Check if the user who did the request is able to delete the video
    if (
      !await checkCanManageVideo({
        user: res.locals.oauth.token.User,
        video: res.locals.videoFull,
        right: UserRight.REMOVE_ANY_VIDEO,
        req,
        res,
        checkIsLocal: true,
        checkIsOwner: false
      })
    ) return

    return next()
  }
]

export const videosOverviewValidator = [
  query('page')
    .optional()
    .isInt({ min: 1, max: OVERVIEWS.VIDEOS.SAMPLES_COUNT }),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

export function getCommonVideoEditAttributes () {
  return [
    body('thumbnailfile')
      .custom((value, { req }) => isVideoImageValid(req.files, 'thumbnailfile')).withMessage(
        'This thumbnail file is not supported or too large. Please, make sure it is of the following type: ' +
          CONSTRAINTS_FIELDS.VIDEOS.IMAGE.EXTNAME.join(', ')
      ),
    body('previewfile')
      .custom((value, { req }) => isVideoImageValid(req.files, 'previewfile')).withMessage(
        'This preview file is not supported or too large. Please, make sure it is of the following type: ' +
          CONSTRAINTS_FIELDS.VIDEOS.IMAGE.EXTNAME.join(', ')
      ),

    body('category')
      .optional()
      .customSanitizer(toIntOrNull)
      .custom(isVideoCategoryValid),
    body('licence')
      .optional()
      .customSanitizer(toIntOrNull)
      .custom(isVideoLicenceValid),
    body('language')
      .optional()
      .customSanitizer(toValueOrNull)
      .custom(isVideoLanguageValid),
    body('nsfw')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have a valid nsfw boolean'),
    body('nsfwFlags')
      .optional()
      .customSanitizer(toIntOrNull)
      .custom(isNSFWFlagsValid),
    body('nsfwSummary')
      .optional()
      .customSanitizer(toValueOrNull)
      .custom(isNSFWSummaryValid),
    body('waitTranscoding')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have a valid waitTranscoding boolean'),
    body('privacy')
      .optional()
      .customSanitizer(toIntOrNull)
      .custom(isVideoPrivacyValid),
    body('description')
      .optional()
      .customSanitizer(toValueOrNull)
      .custom(isVideoDescriptionValid),
    body('support')
      .optional()
      .customSanitizer(toValueOrNull)
      .custom(isVideoSupportValid),
    body('tags')
      .optional()
      .customSanitizer(toValueOrNull)
      .custom(areVideoTagsValid)
      .withMessage(
        `Should have an array of up to ${CONSTRAINTS_FIELDS.VIDEOS.TAGS.max} tags between ` +
          `${CONSTRAINTS_FIELDS.VIDEOS.TAG.min} and ${CONSTRAINTS_FIELDS.VIDEOS.TAG.max} characters each`
      ),
    body('commentsPolicy')
      .optional()
      .custom(isVideoCommentsPolicyValid),
    body('recommendationScope')
      .optional()
      .custom(isVideoRecommendationScopeValid),
    body('aiUsage')
      .optional()
      .customSanitizer(toIntOrNull)
      .custom(isVideoAIUsageValid),
    body('commercialContent')
      .optional()
      .customSanitizer(toIntOrNull)
      .custom(isVideoCommercialContentValid),

    body('downloadEnabled')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have downloadEnabled boolean'),
    body('originallyPublishedAt')
      .optional()
      .customSanitizer(toValueOrNull)
      .custom(isVideoPublicationDateValid),
    body('scheduleUpdate')
      .optional()
      .customSanitizer(toValueOrNull),
    body('scheduleUpdate.updateAt')
      .optional()
      .custom(isDateValid).withMessage('Should have a schedule update date that conforms to ISO 8601'),
    body('scheduleUpdate.privacy')
      .optional()
      .customSanitizer(toIntOrNull)
      .custom(isScheduleVideoUpdatePrivacyValid)
  ] as (ValidationChain | ExpressPromiseHandler)[]
}

export const commonVideosFiltersValidatorFactory = (options: {
  allowPrivacyFilterForAllUsers?: boolean
} = {}) => {
  return [
    query('categoryOneOf')
      .optional()
      .customSanitizer(toArray)
      .custom(isNumberArray).withMessage('Should have a valid categoryOneOf array'),
    query('licenceOneOf')
      .optional()
      .customSanitizer(toArray)
      .custom(isNumberArray).withMessage('Should have a valid licenceOneOf array'),
    query('languageOneOf')
      .optional()
      .customSanitizer(toArray)
      .custom(isStringArray).withMessage('Should have a valid languageOneOf array'),
    query('aiUsageOneOf')
      .optional()
      .customSanitizer(toIntArray)
      .custom(isVideoAIUsageArrayValid).withMessage('Should have a valid aiUsageOneOf array'),
    query('privacyOneOf')
      .optional()
      .customSanitizer(toArray)
      .custom(isNumberArray).withMessage('Should have a valid privacyOneOf array'),
    query('tagsOneOf')
      .optional()
      .customSanitizer(toArray)
      .custom(isStringArray).withMessage('Should have a valid tagsOneOf array'),
    query('tagsAllOf')
      .optional()
      .customSanitizer(toArray)
      .custom(isStringArray).withMessage('Should have a valid tagsAllOf array'),
    query('nsfw')
      .optional()
      .custom(isBooleanBothQueryValid),
    query('nsfwFlagsIncluded')
      .optional()
      .customSanitizer(toIntOrNull)
      .custom(isNSFWFlagsValid),
    query('nsfwFlagsExcluded')
      .optional()
      .customSanitizer(toIntOrNull)
      .custom(isNSFWFlagsValid),
    query('isLive')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have a valid isLive boolean'),
    query('includeScheduledLive')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have a valid includeScheduledLive boolean'),
    query('include')
      .optional()
      .custom(isVideoIncludeValid),
    query('isLocal')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have a valid isLocal boolean'),
    query('hasHLSFiles')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have a valid hasHLSFiles boolean'),
    query('hasWebVideoFiles')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have a valid hasWebVideoFiles boolean'),
    query('skipCount')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have a valid skipCount boolean'),
    query('search')
      .optional()
      .custom(exists),
    query('excludeAlreadyWatched')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .isBoolean().withMessage('Should be a valid excludeAlreadyWatched boolean'),
    query('autoTagOneOf')
      .optional()
      .customSanitizer(toArray)
      .custom(isStringArray).withMessage('Should have a valid autoTagOneOf array'),
    query('stateOneOf')
      .optional()
      .customSanitizer(toArray)
      .custom(isNumberArray).withMessage('Should have a valid stateOneOf array'),
    query('isBlocked')
      .optional()
      .customSanitizer(toBooleanOrNull)
      .custom(isBooleanValid).withMessage('Should have a valid isBlocked boolean'),
    query('host')
      .optional()
      .custom(isHostValid),

    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (areValidationErrors(req, res)) return

      const query = req.query as VideosCommonQuery

      if (((query.nsfwFlagsExcluded || 0) & (query.nsfwFlagsIncluded || 0)) !== 0) {
        return res.fail({
          status: HttpStatusCode.BAD_REQUEST_400,
          message: req.t('Cannot use same flags in nsfwFlagsIncluded and nsfwFlagsExcluded at the same time')
        })
      }

      const user = res.locals.oauth?.token.User

      if ((user?.hasRight(UserRight.SEE_ALL_VIDEOS) !== true)) {
        if (
          query.include ||
          (options.allowPrivacyFilterForAllUsers !== true && query.privacyOneOf) ||
          query.autoTagOneOf ||
          query.stateOneOf ||
          exists(query.isBlocked)
        ) {
          return res.fail({
            status: HttpStatusCode.UNAUTHORIZED_401,
            message: req.t('You are not allowed to see all videos, specify a custom include, auto tags, state or block filter')
          })
        }
      }

      if (!user && exists(query.excludeAlreadyWatched)) {
        res.fail({
          status: HttpStatusCode.BAD_REQUEST_400,
          message: req.t('Cannot use excludeAlreadyWatched parameter when auth token is not provided')
        })
        return false
      }

      if (req.query.filter) {
        res.fail({
          status: HttpStatusCode.BAD_REQUEST_400,
          message: req.t('"filter" query parameter is not supported anymore by PeerTube. Please use "isLocal" and "include" instead')
        })
        return false
      }

      return next()
    }
  ]
}

export function areErrorsInNSFW (req: express.Request, res: express.Response) {
  const body = req.body as VideoCreateUpdateCommon

  if (!body.nsfw) {
    if (body.nsfwFlags) {
      res.fail({ message: req.t('Cannot set nsfwFlags if the video is not NSFW') })
      return true
    }

    if (body.nsfwSummary) {
      res.fail({ message: req.t('Cannot set nsfwSummary if the video is not NSFW') })
      return true
    }
  }

  return false
}

export const videoLanguagesScopeValidator = [
  query('scope')
    .optional()
    .isIn([ 'subtitle' ])
    .withMessage('Should have a valid scope (subtitle)'),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function areErrorsInScheduleUpdate (req: express.Request, res: express.Response) {
  if (req.body.scheduleUpdate) {
    if (!req.body.scheduleUpdate.updateAt) {
      logger.warn('Invalid parameters: scheduleUpdate.updateAt is mandatory.')

      res.fail({ message: req.t('"scheduleUpdate.updateAt" parameter is mandatory') })
      return true
    }
  }

  return false
}

async function commonVideoChecks (options: {
  req: express.Request
  res: express.Response
  videoFileSize: number
  files: express.UploadFilesForCheck
}): Promise<boolean> {
  const { req, res } = options

  if (areErrorsInScheduleUpdate(req, res)) return false
  if (areErrorsInNSFW(req, res)) return false

  if (!await doesChannelIdExist({ id: req.body.channelId, req, res, checkCanManage: true, checkIsLocal: true, checkIsOwner: false })) {
    return false
  }

  if (
    !await commonVideoFileChecks({
      req,
      res,
      channelUser: { id: res.locals.videoChannel.Account.userId },
      videoFileSize: options.videoFileSize,
      files: options.files
    })
  ) return false

  return true
}
