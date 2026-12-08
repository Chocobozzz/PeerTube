import { getAllPrivacies, pick } from '@peertube/peertube-core-utils'
import {
  ActorImageType,
  UserVideoRate as FormattedUserVideoRate,
  HttpStatusCode,
  UserNewFeatureInfoRead,
  UserUpdateMe,
  UserVideoQuota,
  VideoInclude
} from '@peertube/peertube-models'
import { AttributesOnly } from '@peertube/peertube-typescript-utils'
import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { pickCommonVideoQuery } from '@server/helpers/query.js'
import { auditLog, buildUserAuditEntity, getAuditActorFromRes } from '@server/lib/audit-log/index.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { Redis } from '@server/lib/redis/index.js'
import { OAuthTokenModel } from '@server/models/oauth/oauth-token.js'
import { guessAdditionalAttributesFromQuery } from '@server/models/video/formatter/video-api-format.js'
import { VideoCommentModel } from '@server/models/video/video-comment.js'
import { MAccountDefault } from '@server/types/models/index.js'
import express from 'express'
import 'multer'
import { createReqFiles, getCountVideos } from '../../../helpers/express-utils.js'
import { getFormattedObjects } from '../../../helpers/utils.js'
import { MIMETYPES } from '../../../initializers/constants.js'
import { sendUpdateActor } from '../../../lib/activitypub/send/index.js'
import { isEmailVerificationRequiredFor } from '../../../lib/auth/auth-utils.js'
import { deleteLocalActorImageFile, updateLocalActorImageFiles } from '../../../lib/local-actor.js'
import { getOriginalVideoFileTotalDailyFromUser, getOriginalVideoFileTotalFromUser, sendVerifyUserChangeEmail } from '../../../lib/user.js'
import {
  asyncMiddleware,
  asyncRetryTransactionMiddleware,
  authenticate,
  paginationValidator,
  setDefaultPagination,
  setDefaultSort,
  setDefaultVideosSort,
  usersUpdateMeValidator,
  usersVideoRatingValidator
} from '../../../middlewares/index.js'
import { updateAvatarValidator } from '../../../middlewares/validators/actor-image.js'
import {
  commonVideosFiltersValidatorFactory,
  deleteMeValidator,
  listCommentsOnUserVideosValidator,
  listMyVideoImportsValidator,
  listMyVideosValidator,
  usersNewFeatureInfoReadValidator,
  videoCommentsValidator,
  videoImportsSortValidator,
  videosSortValidator
} from '../../../middlewares/validators/index.js'
import { AccountVideoRateModel } from '../../../models/account/account-video-rate.js'
import { AccountModel } from '../../../models/account/account.js'
import { UserModel } from '../../../models/user/user.js'
import { VideoImportModel } from '../../../models/video/video-import.js'
import { VideoModel } from '../../../models/video/video.js'

const reqAvatarFile = createReqFiles([ 'avatarfile' ], MIMETYPES.IMAGE.MIMETYPE_EXT)

const meRouter = express.Router()

meRouter.delete('/me', authenticate, deleteMeValidator, asyncMiddleware(deleteMe))

meRouter.post(
  '/me/avatar/pick',
  authenticate,
  reqAvatarFile,
  updateAvatarValidator,
  asyncRetryTransactionMiddleware(updateMyAvatar)
)

meRouter.delete(
  '/me/avatar',
  authenticate,
  asyncRetryTransactionMiddleware(deleteMyAvatar)
)

meRouter.get('/me', authenticate, asyncMiddleware(getMyInformation))

meRouter.put(
  '/me',
  authenticate,
  asyncMiddleware(usersUpdateMeValidator),
  asyncMiddleware(updateMe)
)

meRouter.post(
  '/me/new-feature-info/read',
  authenticate,
  usersNewFeatureInfoReadValidator,
  asyncMiddleware(usersNewFeatureInfoRead)
)

meRouter.get('/me/video-quota-used', authenticate, asyncMiddleware(getMyVideoQuotaUsed))

meRouter.get(
  '/me/videos/imports',
  authenticate,
  paginationValidator,
  videoImportsSortValidator,
  setDefaultSort,
  setDefaultPagination,
  listMyVideoImportsValidator,
  asyncMiddleware(listMyVideoImports)
)

meRouter.get(
  '/me/videos/comments',
  authenticate,
  paginationValidator,
  videoCommentsValidator,
  setDefaultSort,
  setDefaultPagination,
  asyncMiddleware(listCommentsOnUserVideosValidator),
  asyncMiddleware(listCommentsOnUserVideos)
)

meRouter.get(
  '/me/videos',
  authenticate,
  paginationValidator,
  videosSortValidator,
  setDefaultVideosSort,
  setDefaultPagination,
  commonVideosFiltersValidatorFactory({ allowPrivacyFilterForAllUsers: true }),
  asyncMiddleware(listMyVideosValidator),
  asyncMiddleware(listMyVideos)
)

meRouter.get(
  '/me/videos/:videoId/rating',
  authenticate,
  asyncMiddleware(usersVideoRatingValidator),
  asyncMiddleware(getMyVideoRating)
)

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------

export {
  meRouter
}

// ---------------------------------------------------------------------------

async function listMyVideos (req: express.Request, res: express.Response) {
  const user = res.locals.oauth.token.User
  const countVideos = getCountVideos(req)
  const query = pickCommonVideoQuery(req.query)

  const include = (query.include || VideoInclude.NONE) | VideoInclude.BLACKLISTED | VideoInclude.NOT_PUBLISHED_STATE |
    VideoInclude.BLOCKED_OWNER | VideoInclude.TAGS

  const apiOptions = await Hooks.wrapObject(
    {
      privacyOneOf: getAllPrivacies(),

      ...query,

      // Display all
      nsfw: null,

      user,
      accountId: user.Account.id,
      displayOnlyForFollower: null,

      videoChannelId: res.locals.videoChannel?.id,
      channelNameOneOf: req.query.channelNameOneOf,
      includeCollaborations: req.query.includeCollaborations || false,

      countVideos,

      include
    } satisfies Parameters<typeof VideoModel.listForApi>[0],
    'filter:api.user.me.videos.list.params'
  )

  const resultList = await Hooks.wrapPromiseFun(
    VideoModel.listForApi.bind(VideoModel),
    apiOptions,
    'filter:api.user.me.videos.list.result'
  )

  return res.json(getFormattedObjects(resultList.data, resultList.total, guessAdditionalAttributesFromQuery({ include })))
}

async function listCommentsOnUserVideos (req: express.Request, res: express.Response) {
  const userAccount = res.locals.oauth.token.User.Account

  const resultList = await VideoCommentModel.listForApi({
    ...pick(req.query, [
      'start',
      'count',
      'sort',
      'search',
      'searchAccount',
      'searchVideo',
      'autoTagOneOf'
    ]),

    autoTagOfAccountId: userAccount.id,

    videoAccountOwnerId: userAccount.id,
    videoAccountOwnerIncludeCollaborations: req.query.includeCollaborations || false,

    heldForReview: req.query.isHeldForReview,

    videoChannelOwnerId: res.locals.videoChannel?.id,
    videoId: res.locals.videoWithRights?.id
  })

  return res.json({
    total: resultList.total,
    data: resultList.data.map(c => c.toFormattedForAdminOrUserJSON())
  })
}

async function listMyVideoImports (req: express.Request, res: express.Response) {
  const user = res.locals.oauth.token.User
  const resultList = await VideoImportModel.listUserVideoImportsForApi({
    userId: user.id,

    collaborationAccountId: req.query.includeCollaborations
      ? user.Account.id
      : undefined,

    ...pick(req.query, [
      'id',
      'videoId',
      'targetUrl',
      'start',
      'count',
      'sort',
      'search',
      'videoChannelSyncId',
      'includeCollaborations',
      'stateOneOf'
    ])
  })

  return res.json(getFormattedObjects(resultList.data, resultList.total))
}

async function getMyInformation (req: express.Request, res: express.Response) {
  // We did not load channels in res.locals.user
  const user = await UserModel.loadForMeAPI(res.locals.oauth.token.user.id)

  const result = await Hooks.wrapObject(
    user.toMeFormattedJSON(),
    'filter:api.user.me.get.result',
    { user }
  )

  return res.json(result)
}

async function getMyVideoQuotaUsed (req: express.Request, res: express.Response) {
  const user = res.locals.oauth.token.user
  const videoQuotaUsed = await getOriginalVideoFileTotalFromUser(user)
  const videoQuotaUsedDaily = await getOriginalVideoFileTotalDailyFromUser(user)

  const data: UserVideoQuota = {
    videoQuotaUsed,
    videoQuotaUsedDaily
  }
  return res.json(data)
}

async function getMyVideoRating (req: express.Request, res: express.Response) {
  const videoId = res.locals.videoId.id
  const accountId = +res.locals.oauth.token.User.Account.id

  const ratingObj = await AccountVideoRateModel.load(accountId, videoId, null)
  const rating = ratingObj ? ratingObj.type : 'none'

  const json: FormattedUserVideoRate = {
    videoId,
    rating
  }
  return res.json(json)
}

async function deleteMe (req: express.Request, res: express.Response) {
  const user = await UserModel.loadByIdWithChannels(res.locals.oauth.token.User.id)

  auditLog.delete(getAuditActorFromRes(res), () => buildUserAuditEntity(user))

  await retryTransactionWrapper(() => {
    return runTransaction(t => {
      return user.destroy({ transaction: t })
    })
  })

  Hooks.runAction('action:api.user.deleted', { user, req, res })

  return res.status(HttpStatusCode.NO_CONTENT_204).end()
}

async function updateMe (req: express.Request, res: express.Response) {
  const body: UserUpdateMe = req.body
  let sendVerificationEmail = false

  const user = res.locals.oauth.token.user
  const oldUserAuditEntity = await auditLog.snapshot(() => loadUserAuditEntity(user.id))

  const keysToUpdate: (keyof UserUpdateMe & keyof AttributesOnly<UserModel>)[] = [
    'password',
    'nsfwPolicy',
    'nsfwFlagsDisplayed',
    'nsfwFlagsHidden',
    'nsfwFlagsWarned',
    'nsfwFlagsBlurred',
    'aiUsagesHidden',
    'p2pEnabled',
    'autoPlayVideo',
    'autoPlayNextVideo',
    'autoPlayNextVideoPlaylist',
    'videosHistoryEnabled',
    'videoLanguages',
    'videoCategories',
    'videoLive',
    'language',
    'theme',
    'noInstanceConfigWarningModal',
    'noAccountSetupWarningModal',
    'noWelcomeModal',
    'p2pEnabled'
  ]

  for (const key of keysToUpdate) {
    if (body[key] !== undefined) user.set(key, body[key])
  }

  if (body.email !== undefined) {
    if (isEmailVerificationRequiredFor(user)) {
      user.pendingEmail = body.email
      sendVerificationEmail = true
    } else {
      user.email = body.email
      user.pendingEmail = null
    }
  }

  const changedKeys = user.changed() || []
  let updatedAccount: MAccountDefault

  await retryTransactionWrapper(async () => {
    try {
      await runTransaction(async t => {
        if (body.password !== undefined) {
          await OAuthTokenModel.deleteUserToken({
            userId: user.id,
            accessTokenException: res.locals.oauth.token.accessToken,
            transaction: t
          })
        }

        await user.save({ transaction: t })

        if (body.displayName === undefined && body.description === undefined) return

        const userAccount = await AccountModel.load(user.Account.id, t)

        if (body.displayName !== undefined) userAccount.name = body.displayName
        if (body.description !== undefined) userAccount.description = body.description
        await userAccount.save({ transaction: t })

        await sendUpdateActor(userAccount, t)

        updatedAccount = userAccount
      })
    } catch (err) {
      // The password has been hashed by the save hook, restore the clear one so it is hashed only once
      if (body.password !== undefined) user.password = body.password

      for (const key of changedKeys) {
        user.changed(key as keyof UserModel, true)
      }

      throw err
    }
  })

  if (body.password !== undefined || changedKeys.includes('email')) {
    await Redis.Instance.removePasswordVerificationString(user.id)
  }

  auditLog.update(getAuditActorFromRes(res), () => loadUserAuditEntity(user.id), oldUserAuditEntity, {
    secretChanges: body.password !== undefined
      ? [ 'password' ]
      : []
  })

  if (sendVerificationEmail === true) {
    await sendVerifyUserChangeEmail(user)
  }

  if (updatedAccount) {
    Hooks.runAction('action:api.account.updated', { account: updatedAccount, req, res })
  }

  return res.status(HttpStatusCode.NO_CONTENT_204).end()
}

async function updateMyAvatar (req: express.Request, res: express.Response) {
  const avatarPhysicalFile = req.files['avatarfile'][0]
  const user = res.locals.oauth.token.user

  const userAccount = await AccountModel.load(user.Account.id)
  const oldUserAuditEntity = await auditLog.snapshot(() => loadUserAuditEntity(user.id))

  const avatars = await updateLocalActorImageFiles({
    accountOrChannel: userAccount,
    imagePhysicalFile: avatarPhysicalFile,
    type: ActorImageType.AVATAR,
    sendActorUpdate: true
  })

  auditLog.update(getAuditActorFromRes(res), () => loadUserAuditEntity(user.id), oldUserAuditEntity)

  Hooks.runAction('action:api.account.updated', { account: userAccount, req, res })

  return res.json({
    avatars: avatars.map(avatar => avatar.toFormattedJSON())
  })
}

async function deleteMyAvatar (req: express.Request, res: express.Response) {
  const user = res.locals.oauth.token.user

  const userAccount = await AccountModel.load(user.Account.id)
  const oldUserAuditEntity = await auditLog.snapshot(() => loadUserAuditEntity(user.id))

  await deleteLocalActorImageFile(userAccount, ActorImageType.AVATAR)

  auditLog.update(getAuditActorFromRes(res), () => loadUserAuditEntity(user.id), oldUserAuditEntity)

  Hooks.runAction('action:api.account.updated', { account: userAccount, req, res })

  return res.json({ avatars: [] })
}

async function usersNewFeatureInfoRead (req: express.Request, res: express.Response) {
  const user = res.locals.oauth.token.user
  const body: UserNewFeatureInfoRead = req.body

  user.newFeaturesInfoRead |= body.feature
  await user.save()

  return res.status(HttpStatusCode.NO_CONTENT_204).end()
}

async function loadUserAuditEntity (userId: number) {
  const user = await UserModel.loadByIdFull(userId)

  return buildUserAuditEntity(user)
}
