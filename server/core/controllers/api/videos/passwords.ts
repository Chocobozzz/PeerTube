import { HttpStatusCode, VideoChannelActivityAction } from '@peertube/peertube-models'
import { auditLog, buildVideoPasswordAuditEntity, getAuditActorFromRes } from '@server/lib/audit-log/index.js'
import { createLogger } from '@server/helpers/logger.js'
import { runTransaction } from '@server/helpers/database-utils.js'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import { VideoTokensManager } from '@server/lib/video-tokens-manager.js'
import { VideoPasswordModel } from '@server/models/video/video-password.js'
import express from 'express'
import { Transaction } from 'sequelize'
import { getFormattedObjects } from '../../../helpers/utils.js'
import {
  asyncMiddleware,
  asyncRetryTransactionMiddleware,
  authenticate,
  setDefaultPagination,
  setDefaultSort
} from '../../../middlewares/index.js'
import {
  addVideoPasswordValidator,
  listVideoPasswordValidator,
  paginationValidator,
  removeVideoPasswordValidator,
  updateVideoPasswordListValidator,
  videoPasswordsSortValidator
} from '../../../middlewares/validators/index.js'

const logger = createLogger('api', 'video')

const videoPasswordRouter = express.Router()

videoPasswordRouter.get(
  '/:videoId/passwords',
  authenticate,
  paginationValidator,
  videoPasswordsSortValidator,
  setDefaultSort,
  setDefaultPagination,
  asyncMiddleware(listVideoPasswordValidator),
  asyncMiddleware(listVideoPasswords)
)

videoPasswordRouter.put(
  '/:videoId/passwords',
  authenticate,
  asyncMiddleware(updateVideoPasswordListValidator),
  asyncMiddleware(updateVideoPasswordList)
)

videoPasswordRouter.post('/:videoId/passwords', authenticate, asyncMiddleware(addVideoPasswordValidator), asyncMiddleware(addVideoPassword))

videoPasswordRouter.delete(
  '/:videoId/passwords/:passwordId',
  authenticate,
  asyncMiddleware(removeVideoPasswordValidator),
  asyncRetryTransactionMiddleware(removeVideoPassword)
)

// ---------------------------------------------------------------------------

export {
  videoPasswordRouter
}

// ---------------------------------------------------------------------------

async function listVideoPasswords (req: express.Request, res: express.Response) {
  const options = {
    videoId: res.locals.videoWithRights.id,
    start: req.query.start,
    count: req.query.count,
    sort: req.query.sort
  }

  const resultList = await VideoPasswordModel.listPasswords(options)

  return res.json(getFormattedObjects(resultList.data, resultList.total))
}

function updateVideoPasswordList (req: express.Request, res: express.Response) {
  const video = res.locals.videoWithRights
  const videoId = video.id

  return logger.withContext([ video.uuid ], async () => {
    const passwordArray = req.body.passwords as string[]
    const oldPasswordsAuditEntity = await auditLog.snapshot(async () => {
      const { total } = await VideoPasswordModel.listPasswords({ videoId, start: 0, count: 1, sort: 'createdAt' })

      return buildVideoPasswordAuditEntity({ video, passwordId: null, passwordsCount: total })
    })

    const passwordsChanged = await runTransaction(async (t: Transaction) => {
      const changed = await VideoPasswordModel.replacePasswords(passwordArray, videoId, t)

      auditLog.update(
        getAuditActorFromRes(res),
        () => buildVideoPasswordAuditEntity({ video, passwordId: null, passwordsCount: passwordArray.length }),
        oldPasswordsAuditEntity,
        // Passwords are replaced even if their count didn't change
        { transaction: t, secretChanges: [ 'passwords' ] }
      )

      await VideoChannelActivityModel.addVideoActivity({
        action: VideoChannelActivityAction.UPDATE_PASSWORDS,
        user: res.locals.oauth.token.User,
        channel: video.VideoChannel,
        video,
        transaction: t
      })

      return changed
    })

    // Video file tokens obtained with a removed password must not give access to the video anymore
    if (passwordsChanged) await VideoTokensManager.Instance.revokeVideoTokens(video.uuid)

    logger.info(`Video passwords for video with name ${video.name} and uuid ${video.uuid} have been updated`)

    return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
  })
}

function addVideoPassword (req: express.Request, res: express.Response) {
  const video = res.locals.videoWithRights
  const videoId = video.id

  return logger.withContext([ video.uuid ], async () => {
    const newPassword = req.body.password as string

    const password = await runTransaction(t => {
      return VideoPasswordModel.addPassword(newPassword, videoId, t)
    })

    auditLog.create(getAuditActorFromRes(res), () => buildVideoPasswordAuditEntity({ video, passwordId: password.id }))

    logger.info(`Video password for video with name ${video.name} and uuid ${video.uuid} have been added`)

    return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
  })
}

function removeVideoPassword (req: express.Request, res: express.Response) {
  const videoInstance = res.locals.videoWithRights
  const password = res.locals.videoPassword

  return logger.withContext([ videoInstance.uuid ], async () => {
    await VideoPasswordModel.deletePassword(password.id)

    // Video file tokens obtained with this password must not give access to the video anymore
    await VideoTokensManager.Instance.revokeVideoTokens(videoInstance.uuid)

    auditLog.delete(getAuditActorFromRes(res), () => buildVideoPasswordAuditEntity({ video: videoInstance, passwordId: password.id }))

    await VideoChannelActivityModel.addVideoActivity({
      action: VideoChannelActivityAction.UPDATE_PASSWORDS,
      user: res.locals.oauth.token.User,
      channel: videoInstance.VideoChannel,
      video: videoInstance,
      transaction: null
    })

    logger.info(
      'Password with id %d of video named %s and uuid %s has been deleted.',
      password.id,
      videoInstance.name,
      videoInstance.uuid
    )

    return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
  })
}
