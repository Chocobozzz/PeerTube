import { HttpStatusCode, UserRight, VideoChannelCollaboratorState } from '@peertube/peertube-models'
import { isIdValid } from '@server/helpers/custom-validators/misc.js'
import { VideoChannelCollaboratorModel } from '@server/models/video/video-channel-collaborator.js'
import express from 'express'
import { body, param } from 'express-validator'
import {
  areValidationErrors,
  checkCanManageAccount,
  checkCanManageChannel,
  checkCanModerateChannelOwner,
  doesAccountHandleExist,
  doesChannelHandleExist
} from '../shared/index.js'
import { CONFIG } from '@server/initializers/config.js'

export const channelListCollaboratorsValidator = [
  param('handle').exists(),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    if (
      !await doesChannelHandleExist({ handle: req.params.handle, checkCanManage: true, checkIsLocal: true, checkIsOwner: false, req, res })
    ) return

    return next()
  }
]

export const channelInviteCollaboratorsValidator = [
  param('handle').exists(),

  body('accountHandle').exists(),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    if (
      !await doesChannelHandleExist({ handle: req.params.handle, checkCanManage: true, checkIsLocal: true, checkIsOwner: true, req, res })
    ) {
      return
    }

    const user = res.locals.oauth.token.User

    // Collaborators can manage the videos of the channel: moderators must not be able to choose them for an administrator
    if (!await checkCanModerateChannelOwner({ authUser: user, channel: res.locals.videoChannel, req, res })) return

    if (!await doesAccountHandleExist({ handle: req.body.accountHandle, req, res, checkIsLocal: true, checkCanManage: false })) return

    if (user.Account.id === res.locals.account.id) {
      res.fail({
        message: req.t('Cannot invite the account owner of the channel to collaborate'),
        status: HttpStatusCode.BAD_REQUEST_400
      })
      return
    }

    const collaborator = await VideoChannelCollaboratorModel.loadByAccountAndChannel({
      accountId: res.locals.account.id,
      channelId: res.locals.videoChannel.id
    })
    res.locals.channelCollaborator = collaborator

    if (collaborator && collaborator.state !== VideoChannelCollaboratorState.REJECTED) {
      res.fail({
        message: req.t('This account is already a collaborator or has a pending invitation for this channel'),
        status: HttpStatusCode.CONFLICT_409
      })
      return
    }

    const count = await VideoChannelCollaboratorModel.countByChannel(res.locals.videoChannel.id)
    if (count >= CONFIG.VIDEO_CHANNELS.MAX_COLLABORATORS_PER_CHANNEL) {
      res.fail({
        message: req.t(
          'The maximum number of collaborators for this channel ({limit}) has been reached',
          { limit: CONFIG.VIDEO_CHANNELS.MAX_COLLABORATORS_PER_CHANNEL }
        ),
        status: HttpStatusCode.BAD_REQUEST_400
      })
      return
    }

    return next()
  }
]

export const channelAcceptOrRejectInviteCollaboratorsValidator = [
  param('handle').exists(),
  param('collaboratorId').custom(isIdValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    if (
      !await doesChannelHandleExist({ handle: req.params.handle, checkCanManage: false, checkIsLocal: true, checkIsOwner: false, req, res })
    ) {
      return
    }

    if (!await doesChannelCollaboratorExist({ collaboratorId: +req.params.collaboratorId, req, res })) return

    const channelCollaborator = res.locals.channelCollaborator

    if (channelCollaborator.state !== VideoChannelCollaboratorState.PENDING) {
      res.fail({ message: req.t('Collaborator is not in pending state') })
      return
    }

    const user = res.locals.oauth.token.User
    if (channelCollaborator.accountId !== user.Account.id) {
      res.fail({ message: req.t('Collaborator is not the current user') })
      return
    }

    return next()
  }
]

export const channelDeleteCollaboratorsValidator = [
  param('handle').exists(),
  param('collaboratorId').custom(isIdValid),

  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (areValidationErrors(req, res)) return

    if (
      !await doesChannelHandleExist({ handle: req.params.handle, checkCanManage: false, checkIsLocal: true, checkIsOwner: false, req, res })
    ) {
      return
    }

    if (!await doesChannelCollaboratorExist({ collaboratorId: +req.params.collaboratorId, req, res })) return

    const user = res.locals.oauth.token.User

    const canManageCollaboratorAccount = checkCanManageAccount({
      user,
      account: res.locals.channelCollaborator.Account,
      req,
      res: null, // Don't return a failed response
      specialRight: UserRight.MANAGE_ANY_VIDEO_CHANNEL
    })

    // Check this is the owner of the channel if the user is not the collaborator account
    // Only the owner and the collaborator can delete the collaboration
    const checkIsOwner = !canManageCollaboratorAccount

    if (!await checkCanManageChannel({ user, channel: res.locals.videoChannel, checkCanManage: true, checkIsOwner, req, res })) return

    // A collaborator can always leave the channel
    if (
      user.Account.id !== res.locals.channelCollaborator.accountId &&
      !await checkCanModerateChannelOwner({ authUser: user, channel: res.locals.videoChannel, req, res })
    ) {
      return
    }

    return next()
  }
]

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function doesChannelCollaboratorExist (options: {
  collaboratorId: number
  req: express.Request
  res: express.Response
}) {
  const { collaboratorId, req, res } = options

  const channelCollaborator = await VideoChannelCollaboratorModel.loadByIdAndChannel({
    id: collaboratorId,
    channelId: res.locals.videoChannel.id
  })
  if (!channelCollaborator) {
    res.fail({
      message: req.t('Channel collaborator does not exist'),
      status: HttpStatusCode.NOT_FOUND_404
    })
    return false
  }

  res.locals.channelCollaborator = channelCollaborator

  return true
}
