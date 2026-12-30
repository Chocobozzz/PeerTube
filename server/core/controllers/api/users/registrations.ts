import { pick } from '@peertube/peertube-core-utils'
import {
  HttpStatusCode,
  UserRegister,
  UserRegistrationPreviousRejection,
  UserRegistrationRequest,
  UserRegistrationState,
  UserRegistrationUpdate,
  UserRegistrationUpdateState,
  UserRight
} from '@peertube/peertube-models'
import { USER_REGISTRATION_MAX_PREVIOUS_REJECTIONS, USER_REGISTRATION_STATES } from '@server/initializers/constants.js'
import { Emailer } from '@server/lib/emailer.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { Redis } from '@server/lib/redis/index.js'
import { UserRegistrationModel } from '@server/models/user/user-registration.js'
import { MRegistration } from '@server/types/models/index.js'
import express from 'express'
import { runInReadCommittedTransaction } from '../../../helpers/database-utils.js'
import { createLogger } from '../../../helpers/logger.js'
import { CONFIG, isEmailEnabled } from '../../../initializers/config.js'
import {
  auditLog,
  buildRegistrationAuditEntity,
  buildUserAuditEntity,
  getAuditActorFromRes,
  getAuditActorFromUser,
  getAuditAnonymousActor
} from '../../../lib/audit-log/index.js'
import { Notifier } from '../../../lib/notifier/index.js'
import {
  buildUser,
  createUserAccountAndChannelAndPlaylist,
  sendVerifyRegistrationEmail,
  sendVerifyRegistrationRequestEmail
} from '../../../lib/user.js'
import {
  acceptRegistrationValidator,
  asyncMiddleware,
  asyncRetryTransactionMiddleware,
  authenticate,
  buildRateLimiter,
  determineSignupMode,
  ensureUserHasRight,
  ensureUserRegistrationAllowedFactory,
  ensureUserRegistrationAllowedForIP,
  getRegistrationValidator,
  listRegistrationsValidator,
  paginationValidator,
  rejectRegistrationValidator,
  setDefaultPagination,
  setDefaultSort,
  updateRegistrationValidator,
  userRegistrationsSortValidator,
  usersRegistrationValidator,
  usersRequestRegistrationValidator
} from '../../../middlewares/index.js'

const logger = createLogger()

const registrationRateLimiter = buildRateLimiter({
  enabled: CONFIG.RATES_LIMIT.SIGNUP.ENABLED,
  name: 'signup',
  windowMs: CONFIG.RATES_LIMIT.SIGNUP.WINDOW_MS,
  max: CONFIG.RATES_LIMIT.SIGNUP.MAX,
  skipFailedRequests: true,
  failOnUnavailableRedis: true,
  noBypass: true
})

// Higher rate limit for signup conflicts (username/email/channel name already taken) than `registrationRateLimiter`
const registrationConflictRateLimiter = buildRateLimiter({
  enabled: CONFIG.RATES_LIMIT.SIGNUP_CONFLICT.ENABLED,
  name: 'signup-conflict',
  windowMs: CONFIG.RATES_LIMIT.SIGNUP_CONFLICT.WINDOW_MS,
  max: CONFIG.RATES_LIMIT.SIGNUP_CONFLICT.MAX,
  countRequest: (_req, res) => res.statusCode === HttpStatusCode.CONFLICT_409,
  failOnUnavailableRedis: true,
  noBypass: true
})

const registrationsRouter = express.Router()

registrationsRouter.post(
  '/registrations/request',
  registrationRateLimiter,
  registrationConflictRateLimiter,
  asyncMiddleware(ensureUserRegistrationAllowedFactory('request-registration')),
  ensureUserRegistrationAllowedForIP,
  asyncMiddleware(usersRequestRegistrationValidator),
  asyncRetryTransactionMiddleware(requestRegistration)
)

registrationsRouter.post(
  '/registrations/:registrationId/accept',
  authenticate,
  ensureUserHasRight(UserRight.MANAGE_REGISTRATIONS),
  asyncMiddleware(acceptRegistrationValidator),
  asyncRetryTransactionMiddleware(acceptRegistration)
)
registrationsRouter.post(
  '/registrations/:registrationId/reject',
  authenticate,
  ensureUserHasRight(UserRight.MANAGE_REGISTRATIONS),
  asyncMiddleware(rejectRegistrationValidator),
  asyncRetryTransactionMiddleware(rejectRegistration)
)

registrationsRouter.put(
  '/registrations/:registrationId',
  authenticate,
  ensureUserHasRight(UserRight.MANAGE_REGISTRATIONS),
  asyncMiddleware(updateRegistrationValidator),
  asyncMiddleware(updateRegistration)
)

registrationsRouter.delete(
  '/registrations/:registrationId',
  authenticate,
  ensureUserHasRight(UserRight.MANAGE_REGISTRATIONS),
  asyncMiddleware(getRegistrationValidator),
  asyncRetryTransactionMiddleware(deleteRegistration)
)

registrationsRouter.get(
  '/registrations',
  authenticate,
  ensureUserHasRight(UserRight.MANAGE_REGISTRATIONS),
  paginationValidator,
  userRegistrationsSortValidator,
  setDefaultSort,
  setDefaultPagination,
  listRegistrationsValidator,
  asyncMiddleware(listRegistrations)
)

registrationsRouter.post(
  '/register',
  registrationRateLimiter,
  registrationConflictRateLimiter,
  asyncMiddleware(determineSignupMode),
  asyncMiddleware(ensureUserRegistrationAllowedFactory()),
  ensureUserRegistrationAllowedForIP,
  usersRegistrationValidator,
  asyncRetryTransactionMiddleware(registerUser)
)

// ---------------------------------------------------------------------------

export {
  registrationsRouter
}

// ---------------------------------------------------------------------------

async function requestRegistration (req: express.Request, res: express.Response) {
  const body: UserRegistrationRequest = req.body

  const registration = new UserRegistrationModel({
    ...pick(body, [ 'username', 'password', 'email', 'registrationReason' ]),

    accountDisplayName: body.displayName,
    channelDisplayName: body.channel?.displayName,
    channelHandle: body.channel?.name,

    state: UserRegistrationState.PENDING,

    emailVerified: CONFIG.SIGNUP.REQUIRES_EMAIL_VERIFICATION ? false : null
  })

  const { conflict, deletedRegistrations } = await runInReadCommittedTransaction(async transaction => {
    // Cleanup previous rejected registrations
    const existing = await UserRegistrationModel.listByEmailCaseInsensitiveOrHandle({
      ...pick(body, [ 'username', 'email' ]),
      channelHandle: body.channel?.name,
      transaction
    })

    // Another registration may have been created after the validator ran
    if (existing.some(r => r.state !== UserRegistrationState.REJECTED)) {
      return { conflict: true, deletedRegistrations: [] }
    }

    for (const r of existing) {
      await r.destroy({ transaction })
    }

    registration.previousRejections = buildPreviousRejections(registration, existing)

    await registration.save({ transaction })

    return { conflict: false, deletedRegistrations: existing }
  })

  if (conflict) {
    return res.fail({
      status: HttpStatusCode.CONFLICT_409,
      message: 'Registration with this username, channel name or email already exists.'
    })
  }

  for (const deleted of deletedRegistrations) {
    auditLog.delete(getAuditAnonymousActor(req), () => buildRegistrationAuditEntity(deleted))
    logger.info('Rejected registration of %s deleted by a new registration request', deleted.username)
  }

  if (body.signupClient) await Redis.Instance.setRegistrationSignupClient(registration.id, body.signupClient)

  auditLog.create(getAuditAnonymousActor(req), () => buildRegistrationAuditEntity(registration))

  if (CONFIG.SIGNUP.REQUIRES_EMAIL_VERIFICATION) {
    await sendVerifyRegistrationRequestEmail(registration)
  }

  Notifier.Instance.notifyOnNewRegistrationRequest(registration)

  Hooks.runAction('action:api.user.requested-registration', { body, registration, req, res })

  return res.json(registration.toRequesterFormattedJSON())
}

function buildPreviousRejections (registration: MRegistration, deletedRegistrations: MRegistration[]) {
  // Only keep rejections of the same user, not of another user that used the same channel name
  const previousRejections: UserRegistrationPreviousRejection[] = deletedRegistrations
    .filter(r => r.username === registration.username || r.email.toLowerCase() === registration.email.toLowerCase())
    .flatMap(r => r.toPreviousRejections())
    .sort((a, b) => getRejectionTime(b) - getRejectionTime(a))
    .slice(0, USER_REGISTRATION_MAX_PREVIOUS_REJECTIONS)

  if (previousRejections.length === 0) return null

  return previousRejections
}

function getRejectionTime (rejection: UserRegistrationPreviousRejection) {
  // processedAt is null for registrations rejected before PeerTube 6.1
  return new Date(rejection.processedAt ?? rejection.createdAt).getTime()
}

// ---------------------------------------------------------------------------

async function acceptRegistration (req: express.Request, res: express.Response) {
  const registration = res.locals.userRegistration
  const body: UserRegistrationUpdateState = req.body

  const oldRegistrationAuditEntity = auditLog.snapshot(() => buildRegistrationAuditEntity(registration))

  const userToCreate = buildUser({
    username: registration.username,
    password: registration.password,
    email: registration.email,
    emailVerified: registration.emailVerified
  })
  // We already encrypted password in registration model
  userToCreate.skipPasswordEncryption = true

  const { user, videoChannel } = await createUserAccountAndChannelAndPlaylist({
    userToCreate,
    userDisplayName: registration.accountDisplayName,
    channelNames: registration.channelHandle && registration.channelDisplayName
      ? {
        name: registration.channelHandle,
        displayName: registration.channelDisplayName
      }
      : undefined
  })

  const sendEmail = isEmailEnabled() && body.preventEmailDelivery !== true

  // Keep the history of the rejection, before overwriting it with the acceptance
  if (registration.state === UserRegistrationState.REJECTED) {
    registration.previousRejections = registration.toPreviousRejections().slice(0, USER_REGISTRATION_MAX_PREVIOUS_REJECTIONS)
    registration.moderationComment = null
  }

  registration.userId = user.id
  registration.state = UserRegistrationState.ACCEPTED
  registration.moderationResponse = body.moderationResponse || null
  registration.moderationEmailSent = sendEmail
  if (body.moderationComment !== undefined) registration.moderationComment = body.moderationComment || null

  if (!videoChannel) {
    registration.channelHandle = null
    registration.channelDisplayName = null
  }

  registration.processedAt = new Date()

  await registration.save()

  const auditActor = getAuditActorFromRes(res)
  auditLog.create(auditActor, () => buildUserAuditEntity(user))
  auditLog.update(auditActor, () => buildRegistrationAuditEntity(registration), oldRegistrationAuditEntity)

  logger.info('Registration of %s accepted', registration.username)

  if (sendEmail) {
    const signupClient = await Redis.Instance.getRegistrationSignupClient(registration.id)

    Emailer.Instance.addUserRegistrationRequestProcessedJob(registration, signupClient)
  }

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function rejectRegistration (req: express.Request, res: express.Response) {
  const registration = res.locals.userRegistration
  const body: UserRegistrationUpdateState = req.body

  const oldRegistrationAuditEntity = auditLog.snapshot(() => buildRegistrationAuditEntity(registration))

  const sendEmail = isEmailEnabled() && body.preventEmailDelivery !== true

  registration.state = UserRegistrationState.REJECTED
  registration.moderationResponse = body.moderationResponse || null
  registration.moderationEmailSent = sendEmail
  if (body.moderationComment !== undefined) registration.moderationComment = body.moderationComment || null

  registration.processedAt = new Date()

  await registration.save()

  auditLog.update(getAuditActorFromRes(res), () => buildRegistrationAuditEntity(registration), oldRegistrationAuditEntity)

  if (sendEmail) {
    Emailer.Instance.addUserRegistrationRequestProcessedJob(registration)
  }

  logger.info('Registration of %s rejected', registration.username)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

// ---------------------------------------------------------------------------

async function updateRegistration (req: express.Request, res: express.Response) {
  const registration = res.locals.userRegistration
  const body: UserRegistrationUpdate = req.body

  const oldRegistrationAuditEntity = auditLog.snapshot(() => buildRegistrationAuditEntity(registration))

  if (body.moderationComment !== undefined) registration.moderationComment = body.moderationComment || null

  await registration.save()

  auditLog.update(getAuditActorFromRes(res), () => buildRegistrationAuditEntity(registration), oldRegistrationAuditEntity)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function deleteRegistration (req: express.Request, res: express.Response) {
  const registration = res.locals.userRegistration

  await registration.destroy()

  auditLog.delete(getAuditActorFromRes(res), () => buildRegistrationAuditEntity(registration))

  logger.info('Registration of %s deleted', registration.username)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

// ---------------------------------------------------------------------------

async function listRegistrations (req: express.Request, res: express.Response) {
  const resultList = await UserRegistrationModel.listForApi({
    start: req.query.start,
    count: req.query.count,
    sort: req.query.sort,
    search: req.query.search,
    stateOneOf: req.query.stateOneOf,
    emailVerified: req.query.emailVerified
  })

  return res.json({
    total: resultList.total,
    data: resultList.data.map(d => d.toFormattedJSON())
  })
}

// ---------------------------------------------------------------------------

async function registerUser (req: express.Request, res: express.Response) {
  if (res.locals.signupMode === 'request-registration') {
    return requestRegistration(req, res)
  }

  const body: UserRegister = req.body

  const userToCreate = buildUser({
    ...pick(body, [ 'username', 'password', 'email' ]),

    emailVerified: CONFIG.SIGNUP.REQUIRES_EMAIL_VERIFICATION ? false : null
  })

  const { user, account, videoChannel } = await createUserAccountAndChannelAndPlaylist({
    userToCreate,
    userDisplayName: body.displayName || undefined,
    channelNames: body.channel
  })

  auditLog.create(getAuditActorFromUser(user, req), () => buildUserAuditEntity(user))
  logger.info(
    videoChannel
      ? 'User %s with its channel and account registered.'
      : 'User %s with its account registered.',
    body.username
  )

  if (body.signupClient) await Redis.Instance.setUserSignupClient(user.id, body.signupClient)

  if (CONFIG.SIGNUP.REQUIRES_EMAIL_VERIFICATION) {
    await sendVerifyRegistrationEmail(user)
  }

  Notifier.Instance.notifyOnNewDirectRegistration(user)

  Hooks.runAction('action:api.user.registered', { body, user, account, videoChannel, req, res })

  return res.json({
    state: {
      id: UserRegistrationState.ACCEPTED,
      label: USER_REGISTRATION_STATES[UserRegistrationState.ACCEPTED]
    }
  })
}
