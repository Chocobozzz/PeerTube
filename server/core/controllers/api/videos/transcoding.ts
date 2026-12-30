import { HttpStatusCode, ServerErrorCode, UserRight, VideoResolution, VideoState, VideoTranscodingCreate } from '@peertube/peertube-models'
import { auditLog, buildVideoTranscodingAuditEntity, getAuditActorFromRes } from '@server/lib/audit-log/index.js'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { acquireDistributedLock } from '@server/lib/distributed-lock.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { createTranscodingJobs } from '@server/lib/transcoding/create-transcoding-job.js'
import {
  getUsableKeptOriginalSource,
  videoSourceHasAudio,
  videoSourceHasVideo
} from '@server/lib/transcoding/transcoding-original-file.js'
import { buildOriginalFileResolution, computeResolutionsToTranscode } from '@server/lib/transcoding/transcoding-resolutions.js'
import { VideoJobInfoModel } from '@server/models/video/video-job-info.js'
import express from 'express'
import { asyncMiddleware, authenticate, createTranscodingValidator, ensureUserHasRight } from '../../../middlewares/index.js'

const logger = createLogger('api', 'video')

const transcodingRouter = express.Router()

transcodingRouter.post(
  '/:videoId/transcoding',
  authenticate,
  ensureUserHasRight(UserRight.RUN_VIDEO_TRANSCODING),
  asyncMiddleware(createTranscodingValidator),
  asyncMiddleware(createTranscoding)
)

// ---------------------------------------------------------------------------

export {
  transcodingRouter
}

// ---------------------------------------------------------------------------

function createTranscoding (req: express.Request, res: express.Response) {
  const video = res.locals.videoFull

  return logger.withContext([ video.uuid ], async () => {
    // Check and create the jobs under the same lock so concurrent requests can't transcode the video twice
    const releaseLock = await acquireDistributedLock('video-transcoding-' + video.uuid)

    try {
      return await createTranscodingWithLock(req, res)
    } finally {
      await releaseLock()
    }
  })
}

async function createTranscodingWithLock (req: express.Request, res: express.Response) {
  const video = res.locals.videoFull
  const body: VideoTranscodingCreate = req.body

  if (body.forceTranscoding !== true) {
    const info = await VideoJobInfoModel.load(video.id)

    if (info && info.pendingTranscode > 0) {
      return res.fail({
        status: HttpStatusCode.CONFLICT_409,
        type: ServerErrorCode.VIDEO_ALREADY_BEING_TRANSCODED,
        message: req.t('This video is already being transcoded')
      })
    }
  }

  logger.info('Creating %s transcoding job for %s.', body.transcodingType, video.url)

  await VideoJobInfoModel.abortAllTasks(video.uuid, 'pendingTranscode')

  const keptOriginalSource = await getUsableKeptOriginalSource(video)

  const maxResolution = keptOriginalSource
    ? (videoSourceHasVideo(keptOriginalSource)
      ? buildOriginalFileResolution(keptOriginalSource.resolution)
      : VideoResolution.H_NOVIDEO)
    : video.getMaxResolution()

  const hasAudio = keptOriginalSource
    ? videoSourceHasAudio(keptOriginalSource, video)
    : video.hasAudio()

  const resolutions = await Hooks.wrapObject(
    computeResolutionsToTranscode({
      input: maxResolution,
      type: 'vod',
      includeInput: true,
      strictLower: false,
      hasAudio,
      forceAudioResolution: body.transcodingType === 'web-video' && CONFIG.TRANSCODING.ALWAYS_TRANSCODE_PODCAST_OPTIMIZED_AUDIO
    }),
    'filter:transcoding.manual.resolutions-to-transcode.result',
    body
  )

  logger.debug(`Resolutions built for manual transcoding ${body.transcodingType} for video ${video.uuid}`, {
    resolutions
  })

  if (resolutions.length === 0) {
    return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
  }

  video.state = VideoState.TO_TRANSCODE
  await video.save()

  await createTranscodingJobs({
    video,
    resolutions,
    transcodingType: body.transcodingType,
    keptOriginalSource,
    user: null // Don't specify priority since these transcoding jobs are fired by the admin
  })

  auditLog.create(
    getAuditActorFromRes(res),
    () => buildVideoTranscodingAuditEntity({ video, transcodingType: body.transcodingType, resolutions })
  )

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}
