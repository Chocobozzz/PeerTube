import { abusePredefinedReasonsMap, uniqify } from '@peertube/peertube-core-utils'
import {
  AbusePredefinedReasonsString,
  AbuseState,
  LiveVideoCreate,
  VideoAudioTrackCreate,
  VideoCommentCreate,
  VideoCreate,
  VideoImportCreate
} from '@peertube/peertube-models'
import { afterCommitIfTransaction, runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import {
  AuditLogActor,
  auditLog,
  buildAbuseAuditEntity,
  getAuditActorFromAccount,
  getAuditPluginActor
} from '@server/lib/audit-log/index.js'
import { AbuseModel } from '@server/models/abuse/abuse.js'
import { VideoAbuseModel } from '@server/models/abuse/video-abuse.js'
import { VideoCommentAbuseModel } from '@server/models/abuse/video-comment-abuse.js'
import { AccountModel } from '@server/models/account/account.js'
import { getServerAccount } from '@server/models/application/application.js'
import { VideoFileModel } from '@server/models/video/video-file.js'
import { FilteredModelAttributes } from '@server/types/index.js'
import {
  MAbuseFull,
  MAccountDefault,
  MAccountLight,
  MComment,
  MCommentAbuseAccountVideo,
  MCommentOwnerVideo,
  MUser,
  MUserDefault,
  MVideo,
  MVideoAbuseVideoFull,
  MVideoAccountLightBlacklist
} from '@server/types/models/index.js'
import express, { VideoLegacyUploadFile } from 'express'
import { PathLike } from 'fs-extra/esm'
import { Transaction } from 'sequelize'
import { UserModel } from '../models/user/user.js'
import { VideoCommentModel } from '../models/video/video-comment.js'
import { VideoModel } from '../models/video/video.js'
import { sendAbuse } from './activitypub/send/send-flag.js'
import { Notifier } from './notifier/index.js'

const logger = createLogger()

export type AcceptResult = {
  accepted: boolean
  errorMessage?: string
}

// ---------------------------------------------------------------------------

// Stub function that can be filtered by plugins
function isLocalVideoFileAccepted (object: {
  videoBody: VideoCreate
  videoFile: VideoLegacyUploadFile
  user: MUserDefault
}): AcceptResult {
  return { accepted: true }
}

function isLocalVideoAudioTrackAccepted (_object: {
  video: MVideo
  audioTrackBody: Pick<VideoAudioTrackCreate, 'language' | 'label'>
  audioFile: Express.Multer.File
  user: MUser
}): AcceptResult {
  return { accepted: true }
}

// ---------------------------------------------------------------------------

// Stub function that can be filtered by plugins
function isLocalLiveVideoAccepted (object: {
  liveVideoBody: LiveVideoCreate
  user: UserModel
}): AcceptResult {
  return { accepted: true }
}

// ---------------------------------------------------------------------------

// Stub function that can be filtered by plugins
function isLocalVideoThreadAccepted (_object: {
  req: express.Request
  commentBody: VideoCommentCreate
  video: VideoModel
  user: UserModel
}): AcceptResult {
  return { accepted: true }
}

// Stub function that can be filtered by plugins
function isLocalVideoCommentReplyAccepted (_object: {
  req: express.Request
  commentBody: VideoCommentCreate
  parentComment: VideoCommentModel
  video: VideoModel
  user: UserModel
}): AcceptResult {
  return { accepted: true }
}

// ---------------------------------------------------------------------------

// Stub function that can be filtered by plugins
function isRemoteVideoCommentAccepted (_object: {
  comment: MComment
}): AcceptResult {
  return { accepted: true }
}

// ---------------------------------------------------------------------------

// Stub function that can be filtered by plugins
function isPreImportVideoAccepted (object: {
  videoImportBody: VideoImportCreate
  user: MUser
}): AcceptResult {
  return { accepted: true }
}

// Stub function that can be filtered by plugins
function isPostImportVideoAccepted (object: {
  videoFilePath: PathLike
  videoFile: VideoFileModel
  user: MUser
}): AcceptResult {
  return { accepted: true }
}

// ---------------------------------------------------------------------------

async function createVideoAbuse (options: {
  baseAbuse: FilteredModelAttributes<AbuseModel>
  videoInstance: MVideoAccountLightBlacklist
  startAt: number
  endAt: number
  transaction: Transaction
  reporterAccount: MAccountDefault
  skipNotification: boolean
}) {
  const { baseAbuse, videoInstance, startAt, endAt, transaction, reporterAccount, skipNotification } = options

  const associateFun = async (abuseInstance: MAbuseFull) => {
    const videoAbuseInstance: MVideoAbuseVideoFull = await VideoAbuseModel.create({
      abuseId: abuseInstance.id,
      videoId: videoInstance.id,
      startAt,
      endAt
    }, { transaction })

    videoAbuseInstance.Video = videoInstance
    abuseInstance.VideoAbuse = videoAbuseInstance

    return { isLocal: videoInstance.isLocal() }
  }

  return createAbuse({
    base: baseAbuse,
    reporterAccount,
    flaggedAccount: videoInstance.VideoChannel.Account,
    transaction,
    skipNotification,
    associateFun
  })
}

function createVideoCommentAbuse (options: {
  baseAbuse: FilteredModelAttributes<AbuseModel>
  commentInstance: MCommentOwnerVideo
  transaction: Transaction
  reporterAccount: MAccountDefault
  skipNotification: boolean
}) {
  const { baseAbuse, commentInstance, transaction, reporterAccount, skipNotification } = options

  const associateFun = async (abuseInstance: MAbuseFull) => {
    const commentAbuseInstance: MCommentAbuseAccountVideo = await VideoCommentAbuseModel.create({
      abuseId: abuseInstance.id,
      videoCommentId: commentInstance.id
    }, { transaction })

    commentAbuseInstance.VideoComment = commentInstance
    abuseInstance.VideoCommentAbuse = commentAbuseInstance

    return { isLocal: commentInstance.isLocal() }
  }

  return createAbuse({
    base: baseAbuse,
    reporterAccount,
    flaggedAccount: commentInstance.Account,
    transaction,
    skipNotification,
    associateFun
  })
}

function createAccountAbuse (options: {
  baseAbuse: FilteredModelAttributes<AbuseModel>
  accountInstance: MAccountDefault
  transaction: Transaction
  reporterAccount: MAccountDefault
  skipNotification: boolean

  // Default to true
  forwardToRemote?: boolean
  // Default to the reporter account
  auditActor?: AuditLogActor
}) {
  const { baseAbuse, accountInstance, transaction, reporterAccount, skipNotification, forwardToRemote, auditActor } = options

  const associateFun = () => {
    return Promise.resolve({ isLocal: accountInstance.isLocal() })
  }

  return createAbuse({
    base: baseAbuse,
    reporterAccount,
    flaggedAccount: accountInstance,
    transaction,
    skipNotification,
    forwardToRemote,
    auditActor,
    associateFun
  })
}

function createAccountAbuseByPlugin (options: {
  npmName: string
  accountInstance: MAccountDefault
  reason: string
  predefinedReasons: AbusePredefinedReasonsString[]
  forwardToRemote: boolean
}) {
  const { npmName, accountInstance, reason, predefinedReasons, forwardToRemote } = options

  return runTransaction(async t => {
    const reporterAccount = await AccountModel.load((await getServerAccount()).id, t)

    const baseAbuse = {
      reporterAccountId: reporterAccount.id,
      reason,
      state: AbuseState.PENDING,
      predefinedReasons: predefinedReasons
        ? uniqify(predefinedReasons).map(r => abusePredefinedReasonsMap[r])
        : undefined
    }

    return createAccountAbuse({
      baseAbuse,
      accountInstance,
      reporterAccount,
      transaction: t,
      skipNotification: false,
      forwardToRemote,
      auditActor: getAuditPluginActor(npmName)
    })
  })
}

// ---------------------------------------------------------------------------

export {
  createAccountAbuse,
  createAccountAbuseByPlugin,
  createVideoAbuse,
  createVideoCommentAbuse,
  isLocalLiveVideoAccepted,
  isLocalVideoAudioTrackAccepted,
  isLocalVideoCommentReplyAccepted,
  isLocalVideoFileAccepted,
  isLocalVideoThreadAccepted,
  isPostImportVideoAccepted,
  isPreImportVideoAccepted,
  isRemoteVideoCommentAccepted
}

// ---------------------------------------------------------------------------

async function createAbuse (options: {
  base: FilteredModelAttributes<AbuseModel>
  reporterAccount: MAccountDefault
  flaggedAccount: MAccountLight
  associateFun: (abuseInstance: MAbuseFull) => Promise<{ isLocal: boolean }>
  skipNotification: boolean
  transaction: Transaction
  forwardToRemote?: boolean // default true
  auditActor?: AuditLogActor
}) {
  const { base, reporterAccount, flaggedAccount, associateFun, transaction, skipNotification, forwardToRemote = true, auditActor } = options

  const abuseAttributes = Object.assign({}, base, { flaggedAccountId: flaggedAccount.id })
  const abuseInstance: MAbuseFull = await AbuseModel.create(abuseAttributes, { transaction })

  abuseInstance.ReporterAccount = reporterAccount
  abuseInstance.FlaggedAccount = flaggedAccount

  const { isLocal } = await associateFun(abuseInstance)

  // Only forward reports of our users: we cannot sign an activity on behalf of a remote reporter
  if (forwardToRemote && isLocal === false && reporterAccount.Actor.isLocal()) {
    sendAbuse(reporterAccount.Actor, abuseInstance, abuseInstance.FlaggedAccount, transaction)
  }

  const abuseJSON = abuseInstance.toFormattedAdminJSON()
  auditLog.create(auditActor ?? getAuditActorFromAccount(reporterAccount), () => buildAbuseAuditEntity(abuseInstance), { transaction })

  if (!skipNotification) {
    afterCommitIfTransaction(transaction, () => {
      Notifier.Instance.notifyOnNewAbuse({
        abuse: abuseJSON,
        abuseInstance,
        reporter: reporterAccount.Actor.getIdentifier()
      })
    })
  }

  logger.info('Abuse report %d created.', abuseInstance.id)

  return abuseJSON
}
