import { HttpStatusCode, VideoChannelsSearchQuery } from '@peertube/peertube-models'
import { isBooleanBothQueryValid, isSearchTargetValid } from '@server/helpers/custom-validators/search.js'
import { isHostValid } from '@server/helpers/custom-validators/servers.js'
import { isNSFWFlagsValid } from '@server/helpers/custom-validators/videos.js'
import express from 'express'
import { query } from 'express-validator'
import {
  areUUIDsValid,
  hasArrayLength,
  isDateValid,
  isNotEmptyStringArray,
  toArray,
  toCompleteUUIDs,
  toIntOrNull
} from '../../helpers/custom-validators/misc.js'
import { areValidationErrors } from './shared/index.js'

const videosSearchValidator = [
  query('search')
    .optional()
    .not().isEmpty(),

  query('startDate')
    .optional()
    .custom(isDateValid).withMessage('Should have a start date that conforms to ISO 8601'),
  query('endDate')
    .optional()
    .custom(isDateValid).withMessage('Should have a end date that conforms to ISO 8601'),

  query('originallyPublishedStartDate')
    .optional()
    .custom(isDateValid).withMessage('Should have a published start date that conforms to ISO 8601'),
  query('originallyPublishedEndDate')
    .optional()
    .custom(isDateValid).withMessage('Should have a published end date that conforms to ISO 8601'),

  query('durationMin')
    .optional()
    .isInt(),
  query('durationMax')
    .optional()
    .isInt(),

  query('uuids')
    .optional()
    .customSanitizer(toArray)
    .custom(v => hasArrayLength(v, { max: 100 }))
    .customSanitizer(toCompleteUUIDs)
    .custom(areUUIDsValid).withMessage('Should have valid array of uuid'),

  query('searchTarget')
    .optional()
    .custom(isSearchTargetValid),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

const videoChannelsListSearchValidator = [
  query('search')
    .optional()
    .not().isEmpty(),

  query('host')
    .optional()
    .custom(isHostValid),

  query('searchTarget')
    .optional()
    .custom(isSearchTargetValid),

  query('handles')
    .optional()
    .customSanitizer(toArray)
    .custom(v => hasArrayLength(v, { max: 100 }))
    .custom(isNotEmptyStringArray).withMessage('Should have valid array of handles'),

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

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    const query = req.query as VideoChannelsSearchQuery

    if (((query.nsfwFlagsExcluded || 0) & (query.nsfwFlagsIncluded || 0)) !== 0) {
      return res.fail({
        status: HttpStatusCode.BAD_REQUEST_400,
        message: req.t('Cannot use same flags in nsfwFlagsIncluded and nsfwFlagsExcluded at the same time')
      })
    }

    return next()
  }
]

const videoPlaylistsListSearchValidator = [
  query('search')
    .optional()
    .not().isEmpty(),

  query('host')
    .optional()
    .custom(isHostValid),

  query('searchTarget')
    .optional()
    .custom(isSearchTargetValid),

  query('uuids')
    .optional()
    .customSanitizer(toArray)
    .custom(v => hasArrayLength(v, { max: 100 }))
    .customSanitizer(toCompleteUUIDs)
    .custom(areUUIDsValid).withMessage('Should have valid array of uuid'),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

// ---------------------------------------------------------------------------

export {
  videoChannelsListSearchValidator,
  videoPlaylistsListSearchValidator,
  videosSearchValidator
}
