import { ChangeOwnershipState, ChangeOwnershipStateType, HttpStatusCode, VideoChannelActivityAction } from '@peertube/peertube-models'
import { canVideoBeFederated, scheduleVideoFederation } from '@server/lib/activitypub/videos/federate.js'
import { auditLog, buildVideoBlockAuditEntity, getAuditActorFromRes } from '@server/lib/audit-log/index.js'
import { buildUUID } from '@peertube/peertube-node-utils'
import { LiveManager } from '@server/lib/live/live-manager.js'
import { releaseAutoBlacklistOnOwnershipChangeIfNeeded } from '@server/lib/video-blacklist.js'
import { UserModel } from '@server/models/user/user.js'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import { MVideoWithRights } from '@server/types/models/index.js'
import express from 'express'
import { runTransaction } from '../../../helpers/database-utils.js'
import { createLogger } from '../../../helpers/logger.js'
import { getFormattedObjects } from '../../../helpers/utils.js'
import { changeVideoChannelShare } from '../../../lib/activitypub/share.js'
import { Notifier } from '../../../lib/notifier/notifier.js'
import {
  acceptOrRejectChangeOwnershipValidatorFactory,
  acceptVideoChangeOwnershipValidator,
  asyncMiddleware,
  asyncRetryTransactionMiddleware,
  authenticate,
  changeOwnershipSortValidator,
  changeVideoOwnershipValidator,
  deleteChangeVideoOwnershipValidator,
  listVideoOwnershipChangesValidator,
  paginationValidator,
  setDefaultPagination
} from '../../../middlewares/index.js'
import { ChangeOwnershipModel } from '../../../models/video/change-ownership.js'
import { VideoChannelModel } from '../../../models/video/video-channel.js'
import { VideoLiveModel } from '../../../models/video/video-live.js'
import { VideoModel } from '../../../models/video/video.js'
import {
  createOwnershipChange,
  deleteOwnershipChange,
  refuseOwnershipChange,
  snapshotOwnershipChange,
  updateOwnershipChangeState
} from '../../shared/ownership-change.js'

const logger = createLogger()

const ownershipVideoRouter = express.Router()

ownershipVideoRouter.post(
  '/:videoId/give-ownership',
  authenticate,
  asyncMiddleware(changeVideoOwnershipValidator),
  asyncRetryTransactionMiddleware(createChangeOwnershipRequest)
)

ownershipVideoRouter.get(
  '/:videoId/ownership',
  authenticate,
  paginationValidator,
  setDefaultPagination,
  changeOwnershipSortValidator,
  asyncMiddleware(listVideoOwnershipChangesValidator),
  asyncRetryTransactionMiddleware(listVideoOwnershipChanges)
)

ownershipVideoRouter.get(
  '/ownership',
  authenticate,
  paginationValidator,
  setDefaultPagination,
  changeOwnershipSortValidator,
  asyncRetryTransactionMiddleware(listAccountVideoOwnershipChanges)
)

ownershipVideoRouter.post(
  '/ownership/:id/accept',
  authenticate,
  asyncMiddleware(acceptOrRejectChangeOwnershipValidatorFactory('video')),
  asyncMiddleware(acceptVideoChangeOwnershipValidator),
  asyncRetryTransactionMiddleware(acceptOwnershipChange)
)

ownershipVideoRouter.post(
  '/ownership/:id/refuse',
  authenticate,
  asyncMiddleware(acceptOrRejectChangeOwnershipValidatorFactory('video')),
  asyncRetryTransactionMiddleware(refuseVideoOwnershipChange)
)

ownershipVideoRouter.delete(
  '/ownership/:id',
  authenticate,
  asyncMiddleware(deleteChangeVideoOwnershipValidator),
  asyncRetryTransactionMiddleware(deleteVideoOwnershipChange)
)

// ---------------------------------------------------------------------------

export {
  ownershipVideoRouter
}

// ---------------------------------------------------------------------------

async function createChangeOwnershipRequest (req: express.Request, res: express.Response) {
  const video = res.locals.videoWithRights
  const ownershipChange = await createOwnershipChange({ res, channel: video.VideoChannel, video })

  Notifier.Instance.notifyOfRequestedVideoOwnershipChange(ownershipChange)

  logger.info('Ownership change for video %s created.', video.name)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function listVideoOwnershipChanges (req: express.Request, res: express.Response) {
  const videoId = res.locals.videoWithRights.id
  const state = req.query.state as ChangeOwnershipStateType

  const resultList = await ChangeOwnershipModel.listForVideoApi({
    videoId,
    state,
    start: req.query.start,
    count: req.query.count,
    sort: req.query.sort || 'createdAt'
  })

  return res.json(getFormattedObjects(resultList.data, resultList.total))
}

async function listAccountVideoOwnershipChanges (req: express.Request, res: express.Response) {
  const currentAccountId = res.locals.oauth.token.User.Account.id

  const resultList = await ChangeOwnershipModel.listForVideoApi({
    accountId: currentAccountId,
    start: req.query.start,
    count: req.query.count,
    sort: req.query.sort || 'createdAt'
  })

  return res.json(getFormattedObjects(resultList.data, resultList.total))
}

async function acceptOwnershipChange (req: express.Request, res: express.Response) {
  const oldAuditEntity = snapshotOwnershipChange(res)

  const { isLive, videoUUID } = await runTransaction(async t => {
    const changeOwnership = res.locals.changeOwnership
    const channel = res.locals.videoChannel

    // We need the blacklist and the channel to know if we can federate the video
    const targetVideo = await VideoModel.loadWithRights(changeOwnership.Video.id, t)

    const oldVideoChannel = await VideoChannelModel.loadAndPopulateAccount(targetVideo.channelId, t)

    targetVideo.channelId = channel.id

    const targetVideoUpdated = await targetVideo.save({ transaction: t }) as MVideoWithRights
    targetVideoUpdated.VideoChannel = channel

    // The previous owner knows the stream key: it must not be able to stream on the channel of the new owner
    if (targetVideoUpdated.isLive) {
      const videoLive = await VideoLiveModel.loadByVideoId(targetVideoUpdated.id, t)

      if (videoLive) {
        videoLive.streamKey = buildUUID()
        await videoLive.save({ transaction: t })
      }
    }

    if (canVideoBeFederated(targetVideoUpdated)) {
      await changeVideoChannelShare(targetVideoUpdated, oldVideoChannel, t)

      // Send the update on behalf of the previous owner so its followers are also notified
      scheduleVideoFederation({ video: targetVideoUpdated, overriddenBy: oldVideoChannel.Account.Actor, transaction: t })
    }

    const nextOwnerUser = await UserModel.loadByAccountId(changeOwnership.NextOwner.id, t)

    // The function will federate the video if needed
    const releasedBlock = await releaseAutoBlacklistOnOwnershipChangeIfNeeded({
      video: targetVideoUpdated,
      nextOwner: nextOwnerUser,
      transaction: t
    })

    if (releasedBlock) {
      auditLog.delete(
        getAuditActorFromRes(res),
        () => buildVideoBlockAuditEntity({ video: targetVideoUpdated, videoBlock: releasedBlock }),
        { transaction: t }
      )
    }

    await updateOwnershipChangeState({ res, state: ChangeOwnershipState.ACCEPTED, oldAuditEntity, transaction: t })

    for (const channel of [ oldVideoChannel, targetVideoUpdated.VideoChannel ]) {
      await VideoChannelActivityModel.addVideoOwnershipChangeActivity({
        action: VideoChannelActivityAction.ACCEPT_OWNERSHIP_REQUEST,
        user: res.locals.oauth.token.User,
        channel,
        video: targetVideoUpdated,
        targetAccount: changeOwnership.NextOwner,
        transaction: t
      })
    }

    Notifier.Instance.notifyOfAcceptedVideoOwnershipChange(changeOwnership)

    return { isLive: targetVideoUpdated.isLive, videoUUID: targetVideoUpdated.uuid }
  })

  // Stop the session the previous owner may be streaming with the previous stream key
  if (isLive) {
    await LiveManager.Instance.stopSessionOfVideo({ videoUUID, error: null })
  }

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function refuseVideoOwnershipChange (req: express.Request, res: express.Response) {
  const changeOwnership = await refuseOwnershipChange(res)

  Notifier.Instance.notifyOfRejectedVideoOwnershipChange(changeOwnership)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function deleteVideoOwnershipChange (req: express.Request, res: express.Response) {
  await deleteOwnershipChange(res)

  logger.info('Video ownership change request %d deleted.', res.locals.changeOwnership.id)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}
