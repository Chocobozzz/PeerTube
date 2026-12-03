import { pick } from '@peertube/peertube-core-utils'
import { HttpStatusCode, UserRegister, UserRegistrationRequest, UserRegistrationState } from '@peertube/peertube-models'
import { exists, isBooleanValid, isIdValid, toArray, toBooleanOrNull } from '@server/helpers/custom-validators/misc.js'
import {
  isRegistrationModerationResponseValid,
  isRegistrationReasonValid,
  isRegistrationStateArrayValid
} from '@server/helpers/custom-validators/user-registration.js'
import { t } from '@server/helpers/i18n.js'
import { CONFIG } from '@server/initializers/config.js'
import { loadReservedActorName } from '@server/lib/local-actor.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { asyncMiddleware } from '@server/middlewares/async.js'
import express from 'express'
import { body, param, query, ValidationChain } from 'express-validator'
import {
  isUserDisplayNameValid,
  isUserPasswordValid,
  isUserSignupClientValid,
  isUserUsernameValid
} from '../../../helpers/custom-validators/users.js'
import { isVideoChannelDisplayNameValid, isVideoChannelUsernameValid } from '../../../helpers/custom-validators/video-channels.js'
import { isSignupAllowed, isSignupAllowedForCurrentIP, SignupMode } from '../../../lib/signup.js'
import { areValidationErrors, checkUsernameOrEmailDoNotAlreadyExist } from '../shared/index.js'
import { checkRegistrationHandlesDoNotAlreadyExist, checkRegistrationIdExist } from './shared/user-registrations.js'

const usersRegistrationValidator = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.locals.signupMode === 'direct-registration') {
    return asyncMiddleware(usersCommonRegistrationValidatorFactory())(req, res, next)
  }

  return asyncMiddleware(usersRequestRegistrationValidator)(req, res, next)
}

const usersRequestRegistrationValidator = [
  ...usersCommonRegistrationValidatorFactory([
    body('registrationReason')
      .custom(isRegistrationReasonValid)
  ]),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const body: UserRegistrationRequest = req.body
    // CONFIG.SIGNUP.REQUIRES_APPROVAL is only used for /registrations/request endpoint
    const requiresApproval = (res.locals.signupMode === 'request-registration') || CONFIG.SIGNUP.REQUIRES_APPROVAL

    if (requiresApproval !== true) {
      return res.fail({
        status: HttpStatusCode.BAD_REQUEST_400,
        message: req.t('Signup approval is not enabled on this instance')
      })
    }

    const options = { username: body.username, email: body.email, channelHandle: body.channel?.name, res }
    if (!await checkRegistrationHandlesDoNotAlreadyExist(options)) return

    return next()
  }
]

// ---------------------------------------------------------------------------

const determineSignupMode = [
  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const { registrationReason, requiresApproval } = await Hooks.wrapObject(
      {
        requiresApproval: CONFIG.SIGNUP.REQUIRES_APPROVAL,
        registrationReason: req.body.registrationReason
      },
      'filter:api.user.signup.requires-approval.result',
      {
        body: pick(req.body, [ 'username', 'email', 'registrationReason' ]),
        headers: req.headers,
        ip: req.ip
      }
    )

    req.body.registrationReason = requiresApproval && CONFIG.SIGNUP.REQUIRES_APPROVAL !== true && !registrationReason
      ? t('A plugin required approval for this registration', CONFIG.INSTANCE.DEFAULT_LANGUAGE)
      : registrationReason

    res.locals.signupMode = requiresApproval ? 'request-registration' : 'direct-registration'

    return next()
  }
]

function ensureUserRegistrationAllowedFactory (sm?: SignupMode) {
  return async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const signupMode = sm || res.locals.signupMode // sm is provided by /registrations/request endpoint
    const allowedParams = {
      body: req.body,
      headers: req.headers,
      ip: req.ip,
      signupMode
    }

    const allowedResult = await Hooks.wrapPromiseFun(
      isSignupAllowed,
      allowedParams,
      signupMode === 'direct-registration'
        ? 'filter:api.user.signup.allowed.result'
        : 'filter:api.user.request-signup.allowed.result'
    )

    if (allowedResult.allowed === false) {
      return res.fail({
        status: HttpStatusCode.FORBIDDEN_403,
        message: allowedResult.errorMessage || req.t('User registration is not allowed')
      })
    }

    return next()
  }
}

const ensureUserRegistrationAllowedForIP = [
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const allowed = isSignupAllowedForCurrentIP(req.ip)

    if (allowed === false) {
      return res.fail({
        status: HttpStatusCode.FORBIDDEN_403,
        message: req.t('You are not on a network authorized for registration.')
      })
    }

    return next()
  }
]

// ---------------------------------------------------------------------------

const acceptOrRejectRegistrationValidator = [
  param('registrationId')
    .custom(isIdValid),

  body('moderationResponse')
    .custom(isRegistrationModerationResponseValid),

  body('preventEmailDelivery')
    .optional()
    .customSanitizer(toBooleanOrNull)
    .custom(isBooleanValid).withMessage('Should have preventEmailDelivery boolean'),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await checkRegistrationIdExist(req.params.registrationId, res)) return

    if (res.locals.userRegistration.state !== UserRegistrationState.PENDING) {
      return res.fail({
        status: HttpStatusCode.CONFLICT_409,
        message: req.t('This registration is already accepted or rejected.')
      })
    }

    return next()
  }
]

// ---------------------------------------------------------------------------

const getRegistrationValidator = [
  param('registrationId')
    .custom(isIdValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await checkRegistrationIdExist(req.params.registrationId, res)) return

    return next()
  }
]

// ---------------------------------------------------------------------------

const listRegistrationsValidator = [
  query('search')
    .optional()
    .custom(exists),

  query('stateOneOf')
    .optional()
    .customSanitizer(toArray)
    .custom(isRegistrationStateArrayValid),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

// ---------------------------------------------------------------------------

export {
  acceptOrRejectRegistrationValidator,
  determineSignupMode,
  ensureUserRegistrationAllowedFactory,
  ensureUserRegistrationAllowedForIP,
  getRegistrationValidator,
  listRegistrationsValidator,
  usersRegistrationValidator,
  usersRequestRegistrationValidator
}

// ---------------------------------------------------------------------------

function usersCommonRegistrationValidatorFactory (additionalValidationChain: ValidationChain[] = []) {
  return [
    body('username')
      .custom(isUserUsernameValid),
    body('password')
      .custom(isUserPasswordValid),
    body('email')
      .isEmail(),
    body('displayName')
      .optional()
      .custom(isUserDisplayNameValid),

    body('channel.name')
      .optional()
      .custom(isVideoChannelUsernameValid),
    body('channel.displayName')
      .optional()
      .custom(isVideoChannelDisplayNameValid),

    body('signupClient')
      .optional()
      .custom(isUserSignupClientValid),

    ...additionalValidationChain,

    async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (areValidationErrors(req, res, { omitBodyLog: true })) return

      const body: UserRegister | UserRegistrationRequest = req.body

      if (!await checkUsernameOrEmailDoNotAlreadyExist({ username: body.username, email: body.email, req, res })) return

      if (body.channel) {
        if (!body.channel.name || !body.channel.displayName) {
          return res.fail({
            message: req.t('Channel is optional but if you specify it, channel.name and channel.displayName are required.')
          })
        }

        if (body.channel.name === body.username) {
          return res.fail({ message: req.t('Channel name cannot be the same as user username.') })
        }

        const existing = await loadReservedActorName(body.channel.name)
        if (existing) {
          return res.fail({
            status: HttpStatusCode.CONFLICT_409,
            message: req.t(`Channel with name {name} already exists.`, { name: body.channel.name })
          })
        }
      }

      return next()
    }
  ]
}
