import { ChangeOwnershipState, ChangeOwnershipStateType, VideoChannelActivityAction } from '@peertube/peertube-models'
import { runTransaction } from '@server/helpers/database-utils.js'
import { auditLog, AuditLogSnapshot, buildOwnershipChangeAuditEntity, getAuditActorFromRes } from '@server/lib/audit-log/index.js'
import { ChangeOwnershipModel } from '@server/models/video/change-ownership.js'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import { VideoChannelModel } from '@server/models/video/video-channel.js'
import { MChangeOwnershipFull } from '@server/types/models/index.js'
import express from 'express'
import { Transaction } from 'sequelize'

type ActivityChannel = Parameters<typeof VideoChannelActivityModel.addChannelOwnershipChangeActivity>[0]['channel'] & { accountId: number }
type ActivityVideo = Parameters<typeof VideoChannelActivityModel.addVideoOwnershipChangeActivity>[0]['video']

/**
 * Common actions to change the ownership of a video or of a channel
 */

// The owner of the channel is the initiator, which is not necessarily the user who made the request (for example a moderator)
export async function createOwnershipChange (options: {
  res: express.Response
  channel: ActivityChannel
  video?: ActivityVideo // The ownership of the channel is changed if not provided
}): Promise<MChangeOwnershipFull> {
  const { res, channel, video } = options
  const nextOwner = res.locals.changeOwnershipNextOwner

  const { id } = await runTransaction(async transaction => {
    const ownershipChange = await ChangeOwnershipModel.create({
      initiatorAccountId: channel.accountId,
      nextOwnerAccountId: nextOwner.id,
      ...(video ? { videoId: video.id } : { videoChannelId: channel.id }),
      state: ChangeOwnershipState.PENDING
    }, { transaction })

    await addOwnershipChangeActivity({
      res,
      action: VideoChannelActivityAction.SEND_OWNERSHIP_REQUEST,
      channel,
      video,
      targetAccount: nextOwner,
      transaction
    })

    return ownershipChange
  })

  const ownershipChange = await ChangeOwnershipModel.load(id)

  auditLog.create(getAuditActorFromRes(res), () => buildOwnershipChangeAuditEntity(ownershipChange.toFormattedJSON()))

  return ownershipChange
}

export async function refuseOwnershipChange (res: express.Response) {
  const { changeOwnership } = res.locals
  const oldAuditEntity = snapshotOwnershipChange(res)

  await runTransaction(async transaction => {
    await updateOwnershipChangeState({ res, state: ChangeOwnershipState.REJECTED, oldAuditEntity, transaction })

    await addOwnershipChangeActivity({
      res,
      action: VideoChannelActivityAction.REFUSE_OWNERSHIP_REQUEST,
      channel: await loadChannelOf(changeOwnership, transaction),
      video: changeOwnership.Video,
      targetAccount: changeOwnership.NextOwner,
      transaction
    })
  })

  return changeOwnership
}

export async function deleteOwnershipChange (res: express.Response) {
  const { changeOwnership } = res.locals

  await runTransaction(async transaction => {
    const channel = await loadChannelOf(changeOwnership, transaction)

    await changeOwnership.destroy({ transaction })

    auditLog.delete(getAuditActorFromRes(res), () => buildOwnershipChangeAuditEntity(changeOwnership.toFormattedJSON()), { transaction })

    await addOwnershipChangeActivity({
      res,
      action: VideoChannelActivityAction.DELETE_OWNERSHIP_REQUEST,
      channel,
      video: changeOwnership.Video,
      targetAccount: changeOwnership.NextOwner,
      transaction
    })
  })
}

// ---------------------------------------------------------------------------

export function snapshotOwnershipChange (res: express.Response) {
  return auditLog.snapshot(() => buildOwnershipChangeAuditEntity(res.locals.changeOwnership.toFormattedJSON()))
}

export async function updateOwnershipChangeState (options: {
  res: express.Response
  state: ChangeOwnershipStateType
  oldAuditEntity: AuditLogSnapshot
  transaction: Transaction
}) {
  const { res, state, oldAuditEntity, transaction } = options
  const { changeOwnership } = res.locals

  changeOwnership.state = state
  await changeOwnership.save({ transaction })

  auditLog.update(
    getAuditActorFromRes(res),
    () => buildOwnershipChangeAuditEntity(changeOwnership.toFormattedJSON()),
    oldAuditEntity,
    { transaction }
  )
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function loadChannelOf (changeOwnership: MChangeOwnershipFull, transaction: Transaction) {
  return VideoChannelModel.loadAndPopulateAccount(changeOwnership.Video?.channelId ?? changeOwnership.videoChannelId, transaction)
}

function addOwnershipChangeActivity (
  options:
    & Omit<Parameters<typeof VideoChannelActivityModel.addChannelOwnershipChangeActivity>[0], 'user'>
    & { res: express.Response, video?: ActivityVideo }
) {
  const { res, video, ...rest } = options
  const attributes = { ...rest, user: res.locals.oauth.token.User }

  if (video) return VideoChannelActivityModel.addVideoOwnershipChangeActivity({ ...attributes, video })

  return VideoChannelActivityModel.addChannelOwnershipChangeActivity(attributes)
}
