import { HttpStatusCode, UserRight } from '@peertube/peertube-models'
import { isIdValid } from '@server/helpers/custom-validators/misc.js'
import { isValidPasswordProtectedPrivacy } from '@server/helpers/custom-validators/videos.js'
import { CONSTRAINTS_FIELDS } from '@server/initializers/constants.js'
import { VideoPasswordModel } from '@server/models/video/video-password.js'
import express from 'express'
import { body, param } from 'express-validator'
import {
  areValidationErrors,
  checkCanDeleteVideoPassword,
  checkCanManageVideo,
  checkVideoIsPasswordProtected,
  doesVideoExist,
  doesVideoPasswordExist,
  isValidVideoIdParam
} from '../shared/index.js'

export const listVideoPasswordValidator = [
  isValidVideoIdParam('videoId'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    if (!await doesVideoExist(req.params.videoId, res, 'with-rights')) return
    if (!checkVideoIsPasswordProtected(req, res)) return

    // Check if the user who did the request is able to access video password list
    const user = res.locals.oauth.token.User
    if (
      !await checkCanManageVideo({
        user,
        video: res.locals.videoWithRights,
        right: UserRight.SEE_ALL_VIDEOS,
        req,
        res,
        checkIsLocal: true,
        checkIsOwner: false
      })
    ) return

    return next()
  }
]

export const updateVideoPasswordListValidator = [
  isValidVideoIdParam('videoId'),

  body('passwords')
    .optional()
    .isArray()
    .withMessage('Video passwords should be an array.'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    if (!await checkAddOrUpdatePasswords(req, res)) return

    return next()
  }
]

export const addVideoPasswordValidator = [
  isValidVideoIdParam('videoId'),

  body('password')
    .isString()
    .withMessage('Video password should be a string')
    .notEmpty()
    .withMessage('Password string should not be empty'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await checkAddOrUpdatePasswords(req, res)) return
    if (!await checkVideoPasswordsLimit(req, res)) return

    const exists = await VideoPasswordModel.isACorrectPassword({ videoId: res.locals.videoWithRights.id, passwords: [ req.body.password ] })
    if (exists) {
      return res.fail({
        status: HttpStatusCode.BAD_REQUEST_400,
        message: req.t('This password already exists for this video')
      })
    }

    return next()
  }
]

export const removeVideoPasswordValidator = [
  isValidVideoIdParam('videoId'),

  param('passwordId')
    .custom(isIdValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    if (!await doesVideoExist(req.params.videoId, res, 'with-rights')) return
    if (!checkVideoIsPasswordProtected(req, res)) return
    if (!await doesVideoPasswordExist({ id: req.params.passwordId, req, res })) return

    if (!await checkCanDeleteVideoPassword({ user: res.locals.oauth.token.User, video: res.locals.videoWithRights, req, res })) return

    return next()
  }
]

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function checkAddOrUpdatePasswords (req: express.Request, res: express.Response) {
  if (!await doesVideoExist(req.params.videoId, res, 'with-rights')) return false
  // Passwords of other videos would be stored but never used
  if (!checkVideoIsPasswordProtected(req, res)) return false
  if (!isValidPasswordProtectedPrivacy(req, res)) return false

  // Check if the user who did the request is able to update video passwords
  const user = res.locals.oauth.token.User
  if (
    !await checkCanManageVideo({
      user,
      video: res.locals.videoWithRights,
      right: UserRight.UPDATE_ANY_VIDEO,
      req,
      res,
      checkIsLocal: true,
      checkIsOwner: false
    })
  ) return false

  return true
}

// The password list endpoints check the max number of passwords on the request body, but here we add a single password
async function checkVideoPasswordsLimit (req: express.Request, res: express.Response) {
  const max = CONSTRAINTS_FIELDS.VIDEOS.PASSWORDS.max
  const count = await VideoPasswordModel.countByVideoId(res.locals.videoWithRights.id)

  if (count >= max) {
    res.fail({
      status: HttpStatusCode.BAD_REQUEST_400,
      message: req.t('A video cannot have more than {max} passwords', { max })
    })
    return false
  }

  return true
}
