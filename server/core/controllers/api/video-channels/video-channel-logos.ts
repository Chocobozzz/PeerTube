import { ActorImageType, ActorImageType_Type, HttpStatusCode, VideoChannelActivityAction } from '@peertube/peertube-models'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import express from 'express'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { auditLog, buildChannelAuditEntity, getAuditActorFromRes } from '../../../lib/audit-log/index.js'
import { createReqFiles } from '../../../helpers/express-utils.js'
import { MIMETYPES } from '../../../initializers/constants.js'
import { deleteLocalActorImageFile, updateLocalActorImageFiles } from '../../../lib/local-actor.js'
import { asyncMiddleware, authenticate } from '../../../middlewares/index.js'
import { updateAvatarValidator, updateBannerValidator } from '../../../middlewares/validators/actor-image.js'
import { videoChannelsHandleValidatorFactory } from '../../../middlewares/validators/index.js'

const reqAvatarFile = createReqFiles([ 'avatarfile' ], MIMETYPES.IMAGE.MIMETYPE_EXT)
const reqBannerFile = createReqFiles([ 'bannerfile' ], MIMETYPES.IMAGE.MIMETYPE_EXT)

const videoChannelLogosRouter = express.Router()

videoChannelLogosRouter.post(
  '/:handle/avatar/pick',
  authenticate,
  asyncMiddleware(videoChannelsHandleValidatorFactory({ checkIsLocal: true, checkCanManage: true, checkIsOwner: false })),
  reqAvatarFile,
  updateAvatarValidator,
  asyncMiddleware(updateVideoChannelAvatar)
)

videoChannelLogosRouter.post(
  '/:handle/banner/pick',
  authenticate,
  asyncMiddleware(videoChannelsHandleValidatorFactory({ checkIsLocal: true, checkCanManage: true, checkIsOwner: false })),
  reqBannerFile,
  updateBannerValidator,
  asyncMiddleware(updateVideoChannelBanner)
)

videoChannelLogosRouter.delete(
  '/:handle/avatar',
  authenticate,
  asyncMiddleware(videoChannelsHandleValidatorFactory({ checkIsLocal: true, checkCanManage: true, checkIsOwner: false })),
  asyncMiddleware(deleteVideoChannelAvatar)
)

videoChannelLogosRouter.delete(
  '/:handle/banner',
  authenticate,
  asyncMiddleware(videoChannelsHandleValidatorFactory({ checkIsLocal: true, checkCanManage: true, checkIsOwner: false })),
  asyncMiddleware(deleteVideoChannelBanner)
)

// ---------------------------------------------------------------------------

export {
  videoChannelLogosRouter
}

// ---------------------------------------------------------------------------

async function updateVideoChannelBanner (req: express.Request, res: express.Response) {
  const banners = await updateChannelImages({ req, res, imagePhysicalFile: req.files['bannerfile'][0], type: ActorImageType.BANNER })

  return res.json({ banners })
}

async function updateVideoChannelAvatar (req: express.Request, res: express.Response) {
  const avatars = await updateChannelImages({ req, res, imagePhysicalFile: req.files['avatarfile'][0], type: ActorImageType.AVATAR })

  return res.json({ avatars })
}

async function updateChannelImages (options: {
  req: express.Request
  res: express.Response
  imagePhysicalFile: Express.Multer.File
  type: ActorImageType_Type
}) {
  const { req, res, imagePhysicalFile, type } = options

  const images = await runChannelUpdate(req, res, () => {
    return updateLocalActorImageFiles({
      accountOrChannel: res.locals.videoChannel,
      imagePhysicalFile,
      type,
      sendActorUpdate: true
    })
  })

  return images.map(i => i.toFormattedJSON())
}

async function deleteVideoChannelAvatar (req: express.Request, res: express.Response) {
  await runChannelUpdate(req, res, () => deleteLocalActorImageFile(res.locals.videoChannel, ActorImageType.AVATAR))

  return res.status(HttpStatusCode.NO_CONTENT_204).end()
}

async function deleteVideoChannelBanner (req: express.Request, res: express.Response) {
  await runChannelUpdate(req, res, () => deleteLocalActorImageFile(res.locals.videoChannel, ActorImageType.BANNER))

  return res.status(HttpStatusCode.NO_CONTENT_204).end()
}

async function runChannelUpdate<T> (req: express.Request, res: express.Response, updateFn: () => Promise<T>) {
  const videoChannel = res.locals.videoChannel
  const oldChannelAuditEntity = auditLog.snapshot(() => buildChannelAuditEntity(videoChannel.toFormattedJSON()))

  const result = await updateFn()

  await VideoChannelActivityModel.addChannelActivity({
    action: VideoChannelActivityAction.UPDATE,
    user: res.locals.oauth.token.User,
    channel: videoChannel,
    transaction: undefined
  })

  auditLog.update(getAuditActorFromRes(res), () => buildChannelAuditEntity(videoChannel.toFormattedJSON()), oldChannelAuditEntity)

  Hooks.runAction('action:api.video-channel.updated', { videoChannel, req, res })

  return result
}
