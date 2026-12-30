import { forceNumber } from '@peertube/peertube-core-utils'
import { HttpStatusCode, UserRole, UserRoleType, UserUpdate, UserUpdateMe } from '@peertube/peertube-models'
import { isStringArray } from '@server/helpers/custom-validators/search.js'
import { isNSFWFlagsValid, isVideoAIUsageArrayValid } from '@server/helpers/custom-validators/videos.js'
import { CONFIG } from '@server/initializers/config.js'
import { loadReservedActorName } from '@server/lib/local-actor.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { MUser } from '@server/types/models/index.js'
import express from 'express'
import { body, param, query } from 'express-validator'
import { isIdValid, toArray, toBooleanOrNull, toIntOrNull } from '../../../helpers/custom-validators/misc.js'
import { isThemeNameValid } from '../../../helpers/custom-validators/plugins.js'
import {
  isUserAdminFlagsValid,
  isUserAutoPlayNextVideoValid,
  isUserAutoPlayVideoValid,
  isUserBlockedReasonValid,
  isUserDescriptionValid,
  isUserDisplayNameValid,
  isUserFeatureInfo,
  isUserLanguage,
  isUserMaxVideoChannelsValid,
  isUserNoModal,
  isUserNSFWPolicyValid,
  isUserP2PEnabledValid,
  isUserPasswordValid,
  isUserPasswordValidOrEmpty,
  isUserRoleValid,
  isUserUsernameValid,
  isUserVideoCategories,
  isUserVideoLanguages,
  isUserVideoLive,
  isUserVideoQuotaDailyValid,
  isUserVideoQuotaValid,
  isUserVideosHistoryEnabledValid
} from '../../../helpers/custom-validators/users.js'
import { isVideoChannelUsernameValid } from '../../../helpers/custom-validators/video-channels.js'
import { createLogger } from '../../../helpers/logger.js'
import { isSecretEqual } from '../../../helpers/peertube-crypto.js'
import { isThemeRegistered } from '../../../lib/plugins/theme-utils.js'
import { Redis } from '../../../lib/redis/index.js'
import {
  areValidationErrors,
  checkCanModerate,
  checkEmailDoesNotAlreadyExist,
  checkPasswordConfirmation,
  checkUserCurrentPassword,
  checkUserEmailExistPermissive,
  checkUserIdExist,
  checkUsernameOrEmailDoNotAlreadyExist,
  doesChannelIdExist,
  doesVideoExist,
  isValidVideoIdParam
} from '../shared/index.js'

const logger = createLogger()

export const usersListValidator = [
  query('blocked')
    .optional()
    .customSanitizer(toBooleanOrNull)
    .isBoolean().withMessage('Should be a valid blocked boolean'),

  query('emailVerified')
    .optional()
    .customSanitizer(toBooleanOrNull)
    .isBoolean().withMessage('Should be a valid emailVerified boolean'),

  query('role')
    .optional()
    .custom(isUserRoleValid),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

export const usersAddValidator = [
  body('username')
    .custom(isUserUsernameValid)
    .withMessage('Should have a valid username (lowercase alphanumeric characters)'),
  body('password')
    .custom(isUserPasswordValidOrEmpty),
  body('email')
    .isEmail(),

  body('channelName')
    .optional()
    .custom(isVideoChannelUsernameValid),

  body('videoQuota')
    .optional()
    .custom(isUserVideoQuotaValid),

  body('videoQuotaDaily')
    .optional()
    .custom(isUserVideoQuotaDailyValid),

  body('maxVideoChannels')
    .optional()
    .custom(isUserMaxVideoChannelsValid)
    .customSanitizer(toIntOrNull),

  body('role')
    .customSanitizer(toIntOrNull)
    .custom(isUserRoleValid),

  body('adminFlags')
    .optional()
    .custom(isUserAdminFlagsValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res, { omitBodyLog: true })) return
    if (!await checkUsernameOrEmailDoNotAlreadyExist({ username: req.body.username, email: req.body.email, req, res })) return

    if (!checkCanSetRole(req.body.role, res)) return

    const effectiveMaxVideoChannels = req.body.maxVideoChannels ?? CONFIG.VIDEO_CHANNELS.MAX_PER_USER

    if (req.body.channelName) {
      if (effectiveMaxVideoChannels === 0) {
        return res.fail({
          message: req.t('Cannot specify a channel name when maximum video channels is 0.')
        })
      }

      if (req.body.channelName === req.body.username) {
        return res.fail({ message: 'Channel name cannot be the same as user username.' })
      }

      const existing = await loadReservedActorName(req.body.channelName)
      if (existing) {
        return res.fail({
          status: HttpStatusCode.CONFLICT_409,
          message: `Channel with name ${req.body.channelName} already exists.`
        })
      }
    }

    if (req.body.role === UserRole.ADMINISTRATOR && !await checkPasswordConfirmation(req, res)) return

    return next()
  }
]

export const usersRemoveValidator = [
  param('id')
    .custom(isIdValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await checkUserIdExist(req.params.id, res)) return

    const user = res.locals.user
    if (user.username === 'root') {
      return res.fail({ message: 'Cannot remove the root user' })
    }

    if (!checkCanModerate({ authUser: res.locals.oauth.token.User, onUser: user, req, res })) return

    return next()
  }
]

export const usersBlockToggleValidator = [
  param('id')
    .custom(isIdValid),
  body('reason')
    .optional()
    .custom(isUserBlockedReasonValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await checkUserIdExist(req.params.id, res)) return

    const user = res.locals.user
    if (user.username === 'root') {
      return res.fail({ message: 'Cannot block the root user' })
    }

    if (!checkCanModerate({ authUser: res.locals.oauth.token.User, onUser: user, req, res })) return

    return next()
  }
]

export const deleteMeValidator = [
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const user = res.locals.oauth.token.User
    if (user.username === 'root') {
      return res.fail({ message: 'You cannot delete your root account.' })
    }

    return next()
  }
]

export const usersUpdateValidator = [
  param('id').custom(isIdValid),

  body('password')
    .optional()
    .custom(isUserPasswordValid),
  body('email')
    .optional()
    .isEmail(),
  body('emailVerified')
    .optional()
    .isBoolean(),
  body('videoQuota')
    .optional()
    .custom(isUserVideoQuotaValid),
  body('videoQuotaDaily')
    .optional()
    .custom(isUserVideoQuotaDailyValid),
  body('maxVideoChannels')
    .optional()
    .custom(isUserMaxVideoChannelsValid)
    .customSanitizer(toIntOrNull),
  body('pluginAuth')
    .optional()
    .exists(),
  body('role')
    .optional()
    .customSanitizer(toIntOrNull)
    .custom(isUserRoleValid),
  body('adminFlags')
    .optional()
    .custom(isUserAdminFlagsValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res, { omitBodyLog: true })) return
    if (!await checkUserIdExist(req.params.id, res)) return

    const user = res.locals.user
    if (user.username === 'root' && req.body.role !== undefined && user.role !== req.body.role) {
      return res.fail({ message: 'Cannot change root role.' })
    }

    if (!checkCanModerate({ authUser: res.locals.oauth.token.User, onUser: user, req, res })) return
    if (req.body.role !== undefined && !checkCanSetRole(req.body.role, res)) return

    if (
      req.body.email &&
      req.body.email !== user.email &&
      !await checkEmailDoesNotAlreadyExist({ email: req.body.email, req, res })
    ) return

    if (isAdminRoleOrCredentialsUpdate(user, req.body) && !await checkPasswordConfirmation(req, res)) return

    return next()
  }
]

export const usersUpdateMeValidator = [
  body('displayName')
    .optional()
    .custom(isUserDisplayNameValid),
  body('description')
    .optional()
    .custom(isUserDescriptionValid),
  body('currentPassword')
    .optional()
    .isString(),
  body('password')
    .optional()
    .custom(isUserPasswordValid),
  body('email')
    .optional()
    .isEmail(),

  body('nsfwPolicy')
    .optional()
    .custom(isUserNSFWPolicyValid),
  body('nsfwFlagsDisplayed')
    .optional()
    .custom(isNSFWFlagsValid),
  body('nsfwFlagsHidden')
    .optional()
    .custom(isNSFWFlagsValid),
  body('nsfwFlagsWarned')
    .optional()
    .custom(isNSFWFlagsValid),
  body('nsfwFlagsBlurred')
    .optional()
    .custom(isNSFWFlagsValid),
  body('aiUsagesHidden')
    .optional()
    .custom(isVideoAIUsageArrayValid).withMessage('Should have a valid aiUsagesHidden array'),

  body('autoPlayVideo')
    .optional()
    .custom(isUserAutoPlayVideoValid),
  body('p2pEnabled')
    .optional()
    .custom(isUserP2PEnabledValid).withMessage('Should have a valid p2p enabled boolean'),
  body('videoLanguages')
    .optional()
    .custom(isUserVideoLanguages),
  body('videoCategories')
    .optional()
    .custom(isUserVideoCategories),
  body('videoLive')
    .optional()
    .custom(isUserVideoLive),
  body('language')
    .optional()
    .custom(isUserLanguage),
  body('videosHistoryEnabled')
    .optional()
    .custom(isUserVideosHistoryEnabledValid).withMessage('Should have a valid videos history enabled boolean'),
  body('theme')
    .optional()
    .custom(v => isThemeNameValid(v) && isThemeRegistered(v)),

  body('noInstanceConfigWarningModal')
    .optional()
    .custom(v => isUserNoModal(v)).withMessage('Should have a valid noInstanceConfigWarningModal boolean'),
  body('noWelcomeModal')
    .optional()
    .custom(v => isUserNoModal(v)).withMessage('Should have a valid noWelcomeModal boolean'),
  body('noAccountSetupWarningModal')
    .optional()
    .custom(v => isUserNoModal(v)).withMessage('Should have a valid noAccountSetupWarningModal boolean'),

  body('autoPlayNextVideo')
    .optional()
    .custom(v => isUserAutoPlayNextVideoValid(v)).withMessage('Should have a valid autoPlayNextVideo boolean'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const user = res.locals.oauth.token.User

    const body = req.body as UserUpdateMe

    if (
      ((body.nsfwFlagsBlurred || 0) & (body.nsfwFlagsWarned || 0)) !== 0 ||
      ((body.nsfwFlagsBlurred || 0) & (body.nsfwFlagsDisplayed || 0)) !== 0 ||
      ((body.nsfwFlagsBlurred || 0) & (body.nsfwFlagsHidden || 0)) !== 0 ||
      ((body.nsfwFlagsDisplayed || 0) & (body.nsfwFlagsHidden || 0)) !== 0 ||
      ((body.nsfwFlagsDisplayed || 0) & (body.nsfwFlagsWarned || 0)) !== 0 ||
      ((body.nsfwFlagsHidden || 0) & (body.nsfwFlagsWarned || 0)) !== 0
    ) {
      return res.fail({
        status: HttpStatusCode.BAD_REQUEST_400,
        message: req.t(
          'Cannot use same flags in nsfwFlagsDisplayed, nsfwFlagsHidden, nsfwFlagsBlurred and nsfwFlagsWarned at the same time'
        )
      })
    }

    if (body.password || body.email) {
      if (user.pluginAuth !== null) {
        return res.fail({ message: req.t('You cannot update your email or password that is associated with an external auth system.') })
      }

      if (!body.currentPassword) {
        return res.fail({ message: req.t('currentPassword parameter is missing') })
      }

      // Validation errors are only checked below, so check the type before using the password
      if (typeof body.currentPassword !== 'string') {
        return res.fail({ message: req.t('currentPassword parameter is invalid') })
      }

      const passwordValid = await checkUserCurrentPassword({
        user,
        currentPassword: body.currentPassword,
        req,
        res,
        invalidStatus: HttpStatusCode.UNAUTHORIZED_401
      })
      if (!passwordValid) return
    }

    if (areValidationErrors(req, res, { omitBodyLog: true })) return

    if (
      body.email &&
      body.email !== user.email &&
      !await checkEmailDoesNotAlreadyExist({ email: body.email, req, res })
    ) return

    return next()
  }
]

export const usersGetValidator = [
  param('id')
    .custom(isIdValid),
  query('withStats')
    .optional()
    .isBoolean().withMessage('Should have a valid withStats boolean'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await checkUserIdExist(req.params.id, res, req.query.withStats)) return

    return next()
  }
]

export const usersVideoRatingValidator = [
  isValidVideoIdParam('videoId'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await doesVideoExist(req.params.videoId, res, 'id')) return

    return next()
  }
]

export const listMyVideosValidator = [
  query('channelId')
    .optional()
    .customSanitizer(toIntOrNull)
    .custom(isIdValid),

  query('channelNameOneOf')
    .optional()
    .customSanitizer(toArray)
    .custom(isStringArray).withMessage('Should have a valid channelNameOneOf array'),

  query('includeCollaborations')
    .optional()
    .customSanitizer(toBooleanOrNull),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    if (
      req.query.channelId &&
      !await doesChannelIdExist({ id: req.query.channelId, checkCanManage: true, checkIsLocal: true, checkIsOwner: false, req, res })
    ) {
      return
    }

    return next()
  }
]

export const usersAskResetPasswordValidator = [
  body('email')
    .isEmail(),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    const { email } = await Hooks.wrapObject({
      email: req.body.email
    }, 'filter:api.users.ask-reset-password.body')

    const exists = await checkUserEmailExistPermissive(email, res, false)
    if (!exists) {
      logger.debug('User with email %s does not exist (asking reset password).', email)
      // Do not leak our emails
      return res.status(HttpStatusCode.NO_CONTENT_204).end()
    }

    if (res.locals.user.pluginAuth) {
      logger.debug('User with email %s uses a plugin authentication, cannot recover its password.', email)
      // Do not leak our emails
      return res.status(HttpStatusCode.NO_CONTENT_204).end()
    }

    return next()
  }
]

export const usersResetPasswordValidator = [
  param('id')
    .custom(isIdValid),
  body('verificationString')
    .not().isEmpty(),
  body('password')
    .custom(isUserPasswordValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await checkUserIdExist(req.params.id, res)) return

    const user = res.locals.user
    const redisVerificationString = await Redis.Instance.getResetPasswordVerificationString(user.id)

    if (!isSecretEqual(redisVerificationString, req.body.verificationString)) {
      return res.fail({
        status: HttpStatusCode.FORBIDDEN_403,
        message: 'Invalid verification string.'
      })
    }

    return next()
  }
]

export const usersCheckCurrentPasswordFactory = (targetUserIdGetter: (req: express.Request) => number | string) => {
  return [
    body('currentPassword').optional().isString(),

    async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (areValidationErrors(req, res)) return

      const user = res.locals.oauth.token.User
      const isAdminOrModerator = user.role === UserRole.ADMINISTRATOR || user.role === UserRole.MODERATOR
      const targetUserId = forceNumber(targetUserIdGetter(req))

      // Admin/moderator action on another user, skip the password check
      if (isAdminOrModerator && targetUserId !== user.id) {
        return next()
      }

      if (!req.body.currentPassword) {
        return res.fail({
          status: HttpStatusCode.BAD_REQUEST_400,
          message: 'currentPassword is missing'
        })
      }

      if (!await checkUserCurrentPassword({ user, currentPassword: req.body.currentPassword, req, res })) return

      return next()
    }
  ]
}

export const userAutocompleteValidator = [
  query('search')
    .isString()
    .not().isEmpty(),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

export const usersNewFeatureInfoReadValidator = [
  body('feature')
    .custom(isUserFeatureInfo),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function isAdminRoleOrCredentialsUpdate (user: MUser, body: UserUpdate) {
  if (body.role === UserRole.ADMINISTRATOR && user.role !== UserRole.ADMINISTRATOR) return true
  if (user.role !== UserRole.ADMINISTRATOR) return false

  return body.password !== undefined ||
    (body.email !== undefined && body.email !== user.email) ||
    (body.pluginAuth !== undefined && body.pluginAuth !== user.pluginAuth)
}

function checkCanSetRole (role: UserRoleType, res: express.Response) {
  const authUser = res.locals.oauth.token.User

  if (authUser.role !== UserRole.ADMINISTRATOR && role !== UserRole.USER) {
    res.fail({
      status: HttpStatusCode.FORBIDDEN_403,
      message: 'Only administrators can assign admin or moderator roles'
    })

    return false
  }

  return true
}
