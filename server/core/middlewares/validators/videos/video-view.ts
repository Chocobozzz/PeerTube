import { HttpStatusCode } from '@peertube/peertube-models'
import {
  isVideoTimeValid,
  isVideoViewEvent,
  isVideoViewUAInfo,
  toVideoViewUADeviceOrNull
} from '@server/helpers/custom-validators/video-view.js'
import { createLogger } from '@server/helpers/logger.js'
import { CONSTRAINTS_FIELDS } from '@server/initializers/constants.js'
import { getLocalVideoViewerActivityPubUrl } from '@server/lib/activitypub/url.js'
import { getCachedVideoDuration } from '@server/lib/video.js'
import { LocalVideoViewerModel } from '@server/models/stat/local-video-viewer.js'
import express from 'express'
import { body, param } from 'express-validator'
import { isUUIDValid, toIntOrNull } from '../../../helpers/custom-validators/misc.js'
import { areValidationErrors, doesVideoExist, isValidVideoUUIDParam } from '../shared/index.js'

const logger = createLogger()

const tags = [ 'views' ]

export const getVideoLocalViewerValidator = [
  param('localViewerUUID')
    .custom(isUUIDValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res, { tags })) return

    const localViewer = await LocalVideoViewerModel.loadFullByUrl(getLocalVideoViewerActivityPubUrl({ uuid: req.params.localViewerUUID }))

    // Viewer stats are only federated to the origin server for remote videos
    // Don't leak viewer stats of local videos (URL of unlisted/private videos, viewer location etc.)
    if (localViewer?.Video.remote !== true) {
      return res.fail({
        status: HttpStatusCode.NOT_FOUND_404,
        message: 'Local viewer not found',
        tags
      })
    }

    res.locals.localViewerFull = localViewer

    return next()
  }
]

export const videoViewValidator = [
  // The video is loaded without checking if the user can see it (fast path for view pings)
  // so require the UUID: the numeric id would allow to enumerate videos and record them in the user history
  isValidVideoUUIDParam('videoId'),

  body('currentTime')
    .customSanitizer(toIntOrNull)
    .isInt(CONSTRAINTS_FIELDS.VIDEO_VIEW.CURRENT_TIME),

  body('sessionId')
    .optional()
    .isAlphanumeric(undefined, { ignore: '-' })
    .isLength(CONSTRAINTS_FIELDS.VIDEO_VIEW.SESSION_ID),

  body('viewEvent')
    .optional()
    .custom(isVideoViewEvent),

  body('client')
    .optional()
    .custom(isVideoViewUAInfo),
  body('device')
    .optional()
    .customSanitizer(toVideoViewUADeviceOrNull),
  body('operatingSystem')
    .optional()
    .custom(isVideoViewUAInfo),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res, { tags })) return
    if (!await doesVideoExist(req.params.videoId, res, 'unsafe-immutable-only')) return

    const video = res.locals.videoImmutable
    const { duration } = await getCachedVideoDuration(video.id)

    const currentTime = req.body.currentTime
    if (!isVideoTimeValid(currentTime, duration)) {
      logger.warn(`Current time ${currentTime} is invalid (video ${video.uuid} duration: ${duration})`, { tags: [ ...tags, video.uuid ] })

      return res.fail({
        status: HttpStatusCode.BAD_REQUEST_400,
        message: `Current time ${currentTime} is invalid for this video`,
        tags: [ ...tags, video.uuid ]
      })
    }

    return next()
  }
]
