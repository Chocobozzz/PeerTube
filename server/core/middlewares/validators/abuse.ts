import { forceNumber } from '@peertube/peertube-core-utils'
import { AbuseCreate, HttpStatusCode, UserRight, VideoPrivacy } from '@peertube/peertube-models'
import {
  areAbusePredefinedReasonsValid,
  isAbuseFilterValid,
  isAbuseMessageValid,
  isAbuseModerationCommentValid,
  isAbusePredefinedReasonValid,
  isAbuseReasonValid,
  isAbuseStateValid,
  isAbuseTimestampCoherent,
  isAbuseTimestampValid,
  isAbuseVideoIsValid
} from '@server/helpers/custom-validators/abuses.js'
import { exists, isIdOrUUIDValid, isIdValid, isUUIDValid, toCompleteUUID, toIntOrNull } from '@server/helpers/custom-validators/misc.js'
import { createLogger } from '@server/helpers/logger.js'
import { AbuseMessageModel } from '@server/models/abuse/abuse-message.js'
import { VideoChannelCollaboratorModel } from '@server/models/video/video-channel-collaborator.js'
import { VideoCommentModel } from '@server/models/video/video-comment.js'
import { VideoModel } from '@server/models/video/video.js'
import { MComment, MUserAccountId, MVideo, MVideoFull } from '@server/types/models/index.js'
import express from 'express'
import { body, param, query } from 'express-validator'
import {
  areValidationErrors,
  checkCanSeeVideo,
  doesAbuseExist,
  doesAccountIdExist,
  doesCommentIdExist,
  doesVideoExist
} from './shared/index.js'

const logger = createLogger()

const abuseReportValidator = [
  body('account.id')
    .optional()
    .custom(isIdValid),

  body('video.id')
    .optional()
    .customSanitizer(toCompleteUUID)
    .custom(isIdOrUUIDValid),
  body('video.startAt')
    .optional()
    .customSanitizer(toIntOrNull)
    .custom(isAbuseTimestampValid),
  body('video.endAt')
    .optional()
    .customSanitizer(toIntOrNull)
    .custom(isAbuseTimestampValid)
    .bail()
    .custom(isAbuseTimestampCoherent)
    .withMessage('Should have a startAt timestamp beginning before endAt'),

  body('comment.id')
    .optional()
    .custom(isIdValid),
  body('comment.videoUUID')
    .optional()
    .customSanitizer(toCompleteUUID)
    .custom(isUUIDValid),

  body('reason')
    .custom(isAbuseReasonValid),

  body('predefinedReasons')
    .optional()
    .custom(areAbusePredefinedReasonsValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    const body: AbuseCreate = req.body

    if (body.video?.id && !await doesVideoExist(body.video.id, res)) return
    if (body.account?.id && !await doesAccountIdExist({ id: body.account.id, req, res, checkIsLocal: false, checkCanManage: false })) return
    if (body.comment?.id && !await doesCommentIdExist(body.comment.id, res)) return

    if (!body.video?.id && !body.account?.id && !body.comment?.id) {
      res.fail({ message: 'video id or account id or comment id is required.' })
      return
    }

    if (body.video?.id) {
      const video = res.locals.videoFull

      if (!await checkUserCanSeeReportedVideo({ video, paramId: body.video.id + '', req, res })) return
      if (!await checkUserCanReportVideo({ user: res.locals.oauth.token.User, video, req, res })) return
    }

    if (body.comment?.id) {
      const comment = res.locals.videoCommentFull
      const video = await VideoModel.loadWithRights(comment.videoId)

      const paramId = body.comment.videoUUID === video.uuid
        ? video.uuid
        : video.id + ''

      if (!await checkCanSeeVideo({ req, res, video, paramId })) return
      if (!await checkUserCanSeeReportedComment({ user: res.locals.oauth.token.User, comment, video, req, res })) return
    }

    return next()
  }
]

const abuseGetValidator = [
  param('id')
    .custom(isIdValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await doesAbuseExist(req.params.id, res)) return

    return next()
  }
]

const abuseUpdateValidator = [
  param('id')
    .custom(isIdValid),

  body('state')
    .optional()
    .custom(isAbuseStateValid),
  body('moderationComment')
    .optional()
    .custom(isAbuseModerationCommentValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await doesAbuseExist(req.params.id, res)) return

    return next()
  }
]

const abuseListForAdminsValidator = [
  query('id')
    .optional()
    .custom(isIdValid),
  query('filter')
    .optional()
    .custom(isAbuseFilterValid),
  query('predefinedReason')
    .optional()
    .custom(isAbusePredefinedReasonValid),
  query('search')
    .optional()
    .custom(exists),
  query('state')
    .optional()
    .custom(isAbuseStateValid),
  query('videoIs')
    .optional()
    .custom(isAbuseVideoIsValid),
  query('searchReporter')
    .optional()
    .custom(exists),
  query('searchReportee')
    .optional()
    .custom(exists),
  query('searchVideo')
    .optional()
    .custom(exists),
  query('searchVideoChannel')
    .optional()
    .custom(exists),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

const abuseListForUserValidator = [
  query('id')
    .optional()
    .custom(isIdValid),

  query('search')
    .optional()
    .custom(exists),

  query('state')
    .optional()
    .custom(isAbuseStateValid),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

const getAbuseValidator = [
  param('id')
    .custom(isIdValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return
    if (!await doesAbuseExist(req.params.id, res)) return

    const user = res.locals.oauth.token.user
    const abuse = res.locals.abuse

    if (user.hasRight(UserRight.MANAGE_ABUSES) !== true && abuse.reporterAccountId !== user.Account.id) {
      const message = `User ${user.username} does not have right to get abuse ${abuse.id}`
      logger.warn(message)

      return res.fail({
        status: HttpStatusCode.FORBIDDEN_403,
        message
      })
    }

    return next()
  }
]

const checkAbuseValidForMessagesValidator = [
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const abuse = res.locals.abuse
    // The reporter account may have been deleted
    if (abuse.ReporterAccount?.isLocal() === false) {
      return res.fail({ message: 'This abuse was not created by a user of your instance.' })
    }

    return next()
  }
]

const addAbuseMessageValidator = [
  body('message')
    .custom(isAbuseMessageValid),

  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    return next()
  }
]

const deleteAbuseMessageValidator = [
  param('messageId')
    .custom(isIdValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    const user = res.locals.oauth.token.user
    const abuse = res.locals.abuse

    const messageId = forceNumber(req.params.messageId)
    const abuseMessage = await AbuseMessageModel.loadByIdAndAbuseId(messageId, abuse.id)

    if (!abuseMessage) {
      return res.fail({
        status: HttpStatusCode.NOT_FOUND_404,
        message: 'Abuse message not found'
      })
    }

    if (user.hasRight(UserRight.MANAGE_ABUSES) !== true && abuseMessage.accountId !== user.Account.id) {
      return res.fail({
        status: HttpStatusCode.FORBIDDEN_403,
        message: 'Cannot delete this abuse message'
      })
    }

    res.locals.abuseMessage = abuseMessage

    return next()
  }
]

// ---------------------------------------------------------------------------

// The reporter gets the video name/UUID back in its abuse list: check it can see the video
async function checkUserCanSeeReportedVideo (options: {
  video: MVideoFull
  paramId: string
  req: express.Request
  res: express.Response
}) {
  const { video, paramId, req, res } = options

  // Don't require the password to report a password protected video, but the reporter must know its UUID
  if (video.privacy === VideoPrivacy.PASSWORD_PROTECTED && !video.isBlacklisted()) {
    if (isUUIDValid(paramId)) return true

    res.fail({
      status: HttpStatusCode.FORBIDDEN_403,
      message: req.t('Cannot report this video')
    })
    return false
  }

  return checkCanSeeVideo({ req, res, video, paramId })
}

// Same rule as the comment lists: held comments are only visible to their author and to users allowed to see held comments of the video
async function checkUserCanSeeReportedComment (options: {
  user: MUserAccountId
  comment: MComment
  video: MVideo
  req: express.Request
  res: express.Response
}) {
  const { user, comment, video, req, res } = options

  if (comment.heldForReview !== true) return true
  if (comment.accountId === user.Account.id) return true
  if (await VideoCommentModel.canSeeHeldForReview({ user, video })) return true

  res.fail({
    status: HttpStatusCode.NOT_FOUND_404,
    message: req.t('Video comment thread not found')
  })

  return false
}

async function checkUserCanReportVideo (options: {
  user: MUserAccountId
  video: MVideoFull
  req: express.Request
  res: express.Response
}) {
  const { user, video, req, res } = options

  const channel = video.VideoChannel

  const isOwner = channel.Account.userId === user.id
  const isCollaborator = !isOwner && await VideoChannelCollaboratorModel.isCollaborator({ user, channel })

  if (isOwner || isCollaborator) {
    res.fail({
      status: HttpStatusCode.FORBIDDEN_403,
      message: req.t('You cannot report a video you own or collaborate on.')
    })

    return false
  }

  return true
}

// ---------------------------------------------------------------------------

export {
  abuseGetValidator,
  abuseListForAdminsValidator,
  abuseListForUserValidator,
  abuseReportValidator,
  abuseUpdateValidator,
  addAbuseMessageValidator,
  checkAbuseValidForMessagesValidator,
  deleteAbuseMessageValidator,
  getAbuseValidator
}
