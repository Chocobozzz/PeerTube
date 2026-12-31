import {
  ChangeOwnershipState,
  ChangeOwnershipStateType,
  HttpStatusCode,
  VideoBlacklistType,
  VideoChannelActivityAction
} from '@peertube/peertube-models'
import { getAuthUser } from '@server/helpers/express-utils.js'
import { auditLog, buildVideoBlockAuditEntity, getAuditActorFromRes } from '@server/lib/audit-log/index.js'
import { releaseAutoBlacklistOnOwnershipChangeIfNeeded } from '@server/lib/video-blacklist.js'
import { UserModel } from '@server/models/user/user.js'
import { VideoBlacklistModel } from '@server/models/video/video-blacklist.js'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import { VideoChannelCollaboratorModel } from '@server/models/video/video-channel-collaborator.js'
import { VideoLiveModel } from '@server/models/video/video-live.js'
import { VideoPlaylistModel } from '@server/models/video/video-playlist.js'
import express from 'express'
import { runTransaction } from '../../../helpers/database-utils.js'
import { createLogger } from '../../../helpers/logger.js'
import { getFormattedObjects } from '../../../helpers/utils.js'
import { sendUpdateActor } from '../../../lib/activitypub/send/index.js'
import { Notifier } from '../../../lib/notifier/notifier.js'
import {
  acceptChannelChangeOwnershipValidator,
  acceptOrRejectChangeOwnershipValidatorFactory,
  asyncMiddleware,
  asyncRetryTransactionMiddleware,
  authenticate,
  changeChannelOwnershipValidator,
  changeOwnershipSortValidator,
  deleteChangeChannelOwnershipValidator,
  listChannelOwnershipChangesValidator,
  paginationValidator,
  setDefaultPagination
} from '../../../middlewares/index.js'
import { ChangeOwnershipModel } from '../../../models/video/change-ownership.js'
import { VideoChannelModel } from '../../../models/video/video-channel.js'
import { VideoModel } from '../../../models/video/video.js'
import {
  createOwnershipChange,
  deleteOwnershipChange,
  refuseOwnershipChange,
  snapshotOwnershipChange,
  updateOwnershipChangeState
} from '../../shared/ownership-change.js'

const logger = createLogger()

const ownershipChannelRouter = express.Router()

ownershipChannelRouter.post(
  '/:handle/give-ownership',
  authenticate,
  asyncMiddleware(changeChannelOwnershipValidator),
  asyncRetryTransactionMiddleware(createChangeOwnershipRequest)
)

ownershipChannelRouter.get(
  '/:handle/ownership',
  authenticate,
  paginationValidator,
  setDefaultPagination,
  changeOwnershipSortValidator,
  asyncMiddleware(listChannelOwnershipChangesValidator),
  asyncRetryTransactionMiddleware(listChannelOwnershipChanges)
)

ownershipChannelRouter.get(
  '/ownership',
  authenticate,
  paginationValidator,
  setDefaultPagination,
  changeOwnershipSortValidator,
  asyncRetryTransactionMiddleware(listAccountChannelOwnershipChanges)
)

ownershipChannelRouter.post(
  '/ownership/:id/accept',
  authenticate,
  asyncMiddleware(acceptOrRejectChangeOwnershipValidatorFactory('channel')),
  asyncMiddleware(acceptChannelChangeOwnershipValidator),
  asyncRetryTransactionMiddleware(acceptOwnershipChange)
)

ownershipChannelRouter.post(
  '/ownership/:id/refuse',
  authenticate,
  asyncMiddleware(acceptOrRejectChangeOwnershipValidatorFactory('channel')),
  asyncRetryTransactionMiddleware(refuseChannelOwnershipChange)
)

ownershipChannelRouter.delete(
  '/ownership/:id',
  authenticate,
  asyncMiddleware(deleteChangeChannelOwnershipValidator),
  asyncRetryTransactionMiddleware(deleteChannelOwnershipChange)
)

// ---------------------------------------------------------------------------

export {
  ownershipChannelRouter
}

// ---------------------------------------------------------------------------

async function createChangeOwnershipRequest (req: express.Request, res: express.Response) {
  const channel = res.locals.videoChannel
  const ownershipChange = await createOwnershipChange({ res, channel })

  Notifier.Instance.notifyOfRequestedChannelOwnershipChange(ownershipChange)

  logger.info('Ownership change for channel %s created.', channel.Actor.preferredUsername)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function listChannelOwnershipChanges (req: express.Request, res: express.Response) {
  const videoChannelId = res.locals.videoChannel.id
  const state = req.query.state as ChangeOwnershipStateType

  const resultList = await ChangeOwnershipModel.listForChannelApi({
    videoChannelId,
    state,
    start: req.query.start,
    count: req.query.count,
    sort: req.query.sort || 'createdAt'
  })

  return res.json(getFormattedObjects(resultList.data, resultList.total))
}

async function listAccountChannelOwnershipChanges (req: express.Request, res: express.Response) {
  const currentAccountId = getAuthUser(res).Account.id

  const resultList = await ChangeOwnershipModel.listForChannelApi({
    accountId: currentAccountId,
    start: req.query.start,
    count: req.query.count,
    sort: req.query.sort || 'createdAt'
  })

  return res.json(getFormattedObjects(resultList.data, resultList.total))
}

async function acceptOwnershipChange (req: express.Request, res: express.Response) {
  const oldAuditEntity = snapshotOwnershipChange(res)

  await runTransaction(async t => {
    const changeOwnership = res.locals.changeOwnership
    const channel = await VideoChannelModel.load(changeOwnership.VideoChannel.id, t)
    const previousOwnerId = channel.accountId

    channel.accountId = changeOwnership.NextOwner.id
    await channel.save({ transaction: t })

    // Update owner of channel playlists
    await VideoPlaylistModel.updateOwnerOfChannelPlaylists({
      currentOwnerId: previousOwnerId,
      nextOwnerId: changeOwnership.NextOwner.id,
      videoChannelId: channel.id,
      transaction: t
    })

    // Remove collaborator if the next owner is a collaborator of the channel
    const collaborator = await VideoChannelCollaboratorModel.loadByAccountAndChannel({
      accountId: changeOwnership.NextOwner.id,
      channelId: channel.id,
      transaction: t
    })
    if (collaborator) await collaborator.destroy({ transaction: t })

    // The previous owner must not be able to stream on the lives of the new owner
    await VideoLiveModel.regenerateStreamKeysOfChannel(channel.id, t)

    // The previous owner must not be able to take back a video using a request sent before the transfer
    await ChangeOwnershipModel.deletePendingOfChannelVideos({ channelId: channel.id, transaction: t })

    const channelFull = await VideoChannelModel.loadAndPopulateAccount(channel.id, t)
    await sendUpdateActor(channelFull, t)

    const nextOwnerUser = await UserModel.loadByAccountId(changeOwnership.NextOwner.id, t)
    const blockedVideoIds = await VideoBlacklistModel.listVideoIdsOfChannel({
      channelId: channel.id,
      type: VideoBlacklistType.AUTO_BY_INSTANCE_POLICY,
      transaction: t
    })

    for (const videoId of blockedVideoIds) {
      const video = await VideoModel.loadWithRights(videoId, t)
      const releasedBlock = await releaseAutoBlacklistOnOwnershipChangeIfNeeded({ video, nextOwner: nextOwnerUser, transaction: t })

      if (releasedBlock) {
        auditLog.delete(getAuditActorFromRes(res), () => buildVideoBlockAuditEntity({ video, videoBlock: releasedBlock }), {
          transaction: t
        })
      }
    }

    await updateOwnershipChangeState({ res, state: ChangeOwnershipState.ACCEPTED, oldAuditEntity, transaction: t })

    await VideoChannelActivityModel.addChannelOwnershipChangeActivity({
      action: VideoChannelActivityAction.ACCEPT_OWNERSHIP_REQUEST,
      user: res.locals.oauth.token.User,
      channel: channelFull,
      targetAccount: changeOwnership.NextOwner,
      transaction: t
    })

    Notifier.Instance.notifyOfAcceptedChannelOwnershipChange(changeOwnership)
  })

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function refuseChannelOwnershipChange (req: express.Request, res: express.Response) {
  const changeOwnership = await refuseOwnershipChange(res)

  Notifier.Instance.notifyOfRejectedChannelOwnershipChange(changeOwnership)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function deleteChannelOwnershipChange (req: express.Request, res: express.Response) {
  await deleteOwnershipChange(res)

  logger.info('Channel ownership change request %d deleted.', res.locals.changeOwnership.id)

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}
