import { HttpStatusCode } from '@peertube/peertube-models'
import { Redis } from '@server/lib/redis/index.js'
import express from 'express'
import { createLogger } from '../../../helpers/logger.js'
import { CONFIG } from '../../../initializers/config.js'
import { sendVerifyRegistrationEmail, sendVerifyRegistrationRequestEmail, sendVerifyUserChangeEmail } from '../../../lib/user.js'
import { asyncMiddleware, buildRateLimiter, confirmTokenRateLimiter } from '../../../middlewares/index.js'
import {
  registrationVerifyEmailValidator,
  usersAskSendRegistrationVerifyEmailValidator,
  usersAskSendUserVerifyEmailValidator,
  usersVerifyEmailValidator
} from '../../../middlewares/validators/index.js'

const logger = createLogger('api', 'users')

const askSendEmailLimiter = buildRateLimiter({
  enabled: CONFIG.RATES_LIMIT.ASK_SEND_EMAIL.ENABLED,
  name: 'ask-send-email',
  windowMs: CONFIG.RATES_LIMIT.ASK_SEND_EMAIL.WINDOW_MS,
  max: CONFIG.RATES_LIMIT.ASK_SEND_EMAIL.MAX,
  failOnUnavailableRedis: true,
  noBypass: true
})

const emailVerificationRouter = express.Router()

emailVerificationRouter.post(
  '/ask-send-verify-email',
  askSendEmailLimiter,
  asyncMiddleware(usersAskSendUserVerifyEmailValidator),
  asyncMiddleware(reSendUserVerifyUserEmail)
)

emailVerificationRouter.post(
  '/registrations/ask-send-verify-email',
  askSendEmailLimiter,
  asyncMiddleware(usersAskSendRegistrationVerifyEmailValidator),
  asyncMiddleware(reSendRegistrationVerifyUserEmail)
)

emailVerificationRouter.post(
  '/:id/verify-email',
  confirmTokenRateLimiter,
  asyncMiddleware(usersVerifyEmailValidator),
  asyncMiddleware(verifyUserEmail)
)

emailVerificationRouter.post(
  '/registrations/:registrationId/verify-email',
  confirmTokenRateLimiter,
  asyncMiddleware(registrationVerifyEmailValidator),
  asyncMiddleware(verifyRegistrationEmail)
)

// ---------------------------------------------------------------------------

export {
  emailVerificationRouter
}

async function reSendUserVerifyUserEmail (req: express.Request, res: express.Response) {
  // Reply before sending the email: the response time must not reveal that the account exists
  res.sendStatus(HttpStatusCode.NO_CONTENT_204)

  try {
    if (res.locals.userPendingEmail) { // User wants to change its current email
      await sendVerifyUserChangeEmail(res.locals.userPendingEmail)
    } else { // After an account creation
      await sendVerifyRegistrationEmail(res.locals.userEmail)
    }
  } catch (err) {
    logger.error('Cannot send user verification email.', { err })
  }
}

async function reSendRegistrationVerifyUserEmail (req: express.Request, res: express.Response) {
  // Reply before sending the email: the response time must not reveal that the registration exists
  res.sendStatus(HttpStatusCode.NO_CONTENT_204)

  try {
    await sendVerifyRegistrationRequestEmail(res.locals.userRegistration)
  } catch (err) {
    logger.error('Cannot send registration verification email.', { err })
  }
}

async function verifyUserEmail (req: express.Request, res: express.Response) {
  const user = res.locals.user
  user.emailVerified = true

  if (req.body.isPendingEmail === true) {
    user.email = user.pendingEmail
    user.pendingEmail = null
  }

  await Redis.Instance.deleteUserVerifyEmailLink(user.id, req.body.isPendingEmail === true)

  await user.save()

  if (req.body.isPendingEmail === true) {
    await Redis.Instance.removePasswordVerificationString(user.id)
  }

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function verifyRegistrationEmail (req: express.Request, res: express.Response) {
  const registration = res.locals.userRegistration
  registration.emailVerified = true

  await registration.save()

  await Redis.Instance.deleteRegistrationVerifyEmailLink(registration.id)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}
