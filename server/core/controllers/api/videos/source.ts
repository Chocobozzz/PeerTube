import { buildAspectRatio } from '@peertube/peertube-core-utils'
import { HttpStatusCode, VideoChannelActivityAction, VideoState } from '@peertube/peertube-models'
import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { buildNonDuplicatedFederateVideoJob } from '@server/lib/activitypub/videos/federate.js'
import { auditLog, buildVideoSourceAuditEntity, getAuditActorFromRes } from '@server/lib/audit-log/index.js'
import { buildNonDuplicatedVideoAutomaticTagsJob } from '@server/lib/automatic-tags/automatic-tags.js'
import { CreateJobOptions, CreateJobTypeAndPayload, JobQueue } from '@server/lib/job-queue/index.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { regenerateLocalVideoThumbnailsFromVideoIfNeeded } from '@server/lib/thumbnail.js'
import { regenerateTranscriptionTaskIfNeeded } from '@server/lib/transcription/video-transcription.js'
import { cleanupUploadXAndEndSession, getUploadXFileInput, setupUploadResumableRoutes, videoUploadx } from '@server/lib/uploadx.js'
import { autoBlacklistVideoIfNeeded } from '@server/lib/video-blacklist.js'
import { buildNewFile, createVideoSource, removeOldOriginalVideoFiles, storeNewWebVideoFile } from '@server/lib/video-file.js'
import { addRemoteStoryboardJobIfNeeded, buildLocalStoryboardJobIfNeeded, buildMoveVideoJob } from '@server/lib/video-jobs.js'
import { VideoPathManager } from '@server/lib/video-path-manager.js'
import { buildNextVideoState } from '@server/lib/video-state.js'
import { openapiOperationDoc } from '@server/middlewares/doc.js'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import { VideoSourceModel } from '@server/models/video/video-source.js'
import { VideoModel } from '@server/models/video/video.js'
import { MStreamingPlaylistFiles, MVideo, MVideoFile, MVideoFileInfoHash, MVideoFull } from '@server/types/models/index.js'
import express from 'express'
import { createLogger } from '../../../helpers/logger.js'
import {
  asyncMiddleware,
  authenticate,
  replaceVideoSourceResumableInitValidator,
  replaceVideoSourceResumableValidator,
  videoSourceGetLatestValidator
} from '../../../middlewares/index.js'

const logger = createLogger('api', 'video')

const videoSourceRouter = express.Router()

videoSourceRouter.get(
  '/:id/source',
  openapiOperationDoc({ operationId: 'getVideoSource' }),
  authenticate,
  asyncMiddleware(videoSourceGetLatestValidator),
  getVideoLatestSource
)

videoSourceRouter.delete(
  '/:id/source/file',
  openapiOperationDoc({ operationId: 'deleteVideoSourceFile' }),
  authenticate,
  asyncMiddleware(videoSourceGetLatestValidator),
  asyncMiddleware(deleteVideoLatestSourceFile)
)

setupUploadResumableRoutes({
  routePath: '/:id/source/replace-resumable',
  router: videoSourceRouter,

  initMetadataFields: [],

  uploadInitAfterMiddlewares: [ asyncMiddleware(replaceVideoSourceResumableInitValidator) ],
  uploadedMiddlewares: [ asyncMiddleware(replaceVideoSourceResumableValidator) ],
  uploadedController: asyncMiddleware(replaceVideoSourceResumable)
})

// ---------------------------------------------------------------------------

export {
  videoSourceRouter
}

// ---------------------------------------------------------------------------

async function deleteVideoLatestSourceFile (req: express.Request, res: express.Response) {
  const videoSource = res.locals.videoSource
  const video = res.locals.videoWithRights

  const videoFileMutexReleaser = await VideoPathManager.Instance.lockFiles(video.uuid)

  try {
    const currentSource = await VideoSourceModel.findByPk(videoSource.id)
    if (!currentSource?.keptOriginalFilename) return res.sendStatus(HttpStatusCode.NO_CONTENT_204)

    await video.removeOriginalFile(currentSource)

    currentSource.keptOriginalFilename = null
    currentSource.storage = null

    await currentSource.save()
  } finally {
    videoFileMutexReleaser()
  }

  auditLog.delete(getAuditActorFromRes(res), () => buildVideoSourceAuditEntity({ video, inputFilename: videoSource.inputFilename }))

  await VideoChannelActivityModel.addVideoActivity({
    action: VideoChannelActivityAction.UPDATE_SOURCE_FILE,
    user: res.locals.oauth.token.User,
    channel: video.VideoChannel,
    video,
    transaction: null
  })

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

function getVideoLatestSource (req: express.Request, res: express.Response) {
  return res.json(res.locals.videoSource.toFormattedJSON())
}

function replaceVideoSourceResumable (req: express.Request, res: express.Response) {
  return logger.withContext([ res.locals.videoFull.uuid ], async () => {
    let response: Awaited<ReturnType<typeof doReplaceVideoSourceResumable>>

    try {
      response = await doReplaceVideoSourceResumable(req, res)
    } finally {
      // Also when the file could not be built: remove the staged object and its local copy
      await cleanupUploadXAndEndSession(res.locals.updateVideoFileResumable, videoUploadx, req.query.upload_id)
    }

    return res.json(response)
  })
}

async function doReplaceVideoSourceResumable (req: express.Request, res: express.Response) {
  const uploadFile = res.locals.updateVideoFileResumable
  const user = res.locals.oauth.token.User

  const ffmpegInput = uploadFile.ffmpegInput
  const originalFilename = uploadFile.originalname

  let videoFileMutexReleaser: () => void
  let rollbackLocalFile: () => Promise<void>

  try {
    const videoFile = await buildNewFile({
      input: getUploadXFileInput(uploadFile),
      mode: 'web-video',
      ffprobe: res.locals.ffprobe
    }) as MVideoFileInfoHash

    videoFileMutexReleaser = await VideoPathManager.Instance.lockFiles(res.locals.videoFull.uuid)

    const { localPath, cleanup, rollback } = await storeNewWebVideoFile({
      video: res.locals.videoFull,
      videoFile,
      input: uploadFile.stagingKey
        ? { stagingKey: uploadFile.stagingKey }
        : { path: uploadFile.path }
    })
    // If a later step fails, remove the file we just stored instead of leaving it orphaned
    rollbackLocalFile = rollback

    let oldWebVideoFiles: MVideoFile[] = []
    let oldStreamingPlaylists: MStreamingPlaylistFiles[] = []

    const inputFileUpdatedAt = new Date()

    const video = await retryTransactionWrapper(() => {
      return runTransaction(async transaction => {
        const video = await VideoModel.loadFull(res.locals.videoFull.id, transaction)

        oldWebVideoFiles = video.VideoFiles
        oldStreamingPlaylists = video.VideoStreamingPlaylists

        for (const file of video.VideoFiles) {
          await file.destroy({ transaction })
        }
        for (const playlist of oldStreamingPlaylists) {
          await playlist.destroy({ transaction })
        }

        // The instance may have been saved by a rolled back attempt
        videoFile.isNewRecord = true
        videoFile.videoId = video.id
        await videoFile.save({ transaction })

        video.VideoFiles = [ videoFile ]
        video.VideoStreamingPlaylists = []

        video.state = buildNextVideoState()
        video.duration = uploadFile.duration
        video.inputFileUpdatedAt = inputFileUpdatedAt
        video.aspectRatio = buildAspectRatio({ width: videoFile.width, height: videoFile.height })
        await video.save({ transaction })

        await autoBlacklistVideoIfNeeded({
          video,
          user,
          // The name and the description of the video did not change, so its automatic tags are still up to date
          holdIfAutoTagPolicy: false,
          isRemote: false,
          isNew: false,
          isNewFile: true,
          transaction
        })

        await VideoChannelActivityModel.addVideoActivity({
          action: VideoChannelActivityAction.UPDATE_SOURCE_FILE,
          user,
          channel: video.VideoChannel,
          video,
          transaction
        })

        return video
      })
    })

    await removeOldFiles({ video, files: oldWebVideoFiles, playlists: oldStreamingPlaylists })

    const source = await createVideoSource({
      inputFilename: originalFilename,
      inputProbe: res.locals.ffprobe,
      inputFile: localPath
        ? { path: localPath }
        : { url: ffmpegInput, size: videoFile.size, extname: videoFile.extname },
      video,
      createdAt: inputFileUpdatedAt
    })

    await removeOldOriginalVideoFiles(video, source.id)

    await regenerateLocalVideoThumbnailsFromVideoIfNeeded(video, res.locals.ffprobe, localPath ?? ffmpegInput)
    await video.VideoChannel.setAsUpdated()

    await addVideoJobsAfterUpload(video, videoFile.withVideoOrPlaylist(video))

    auditLog.create(getAuditActorFromRes(res), () => buildVideoSourceAuditEntity({ video, inputFilename: originalFilename }))

    logger.info('Replaced video file of video %s with uuid %s.', video.name, video.uuid)

    Hooks.runAction('action:api.video.file-updated', { video, req, res })

    await cleanup()

    return source.toFormattedJSON()
  } catch (err) {
    await rollbackLocalFile?.()
    throw err
  } finally {
    videoFileMutexReleaser?.()
  }
}

async function addVideoJobsAfterUpload (video: MVideoFull, videoFile: MVideoFile) {
  const jobs: (CreateJobTypeAndPayload & CreateJobOptions)[] = [
    {
      type: 'manage-video-torrent' as const,
      payload: {
        videoId: video.id,
        videoFileId: videoFile.id,
        action: 'create'
      }
    },

    await buildLocalStoryboardJobIfNeeded({ video, federate: false }),

    // The video has a new file to analyze: rebuild its automatic tags before re-federating it
    buildNonDuplicatedVideoAutomaticTagsJob({ video, moderation: 'apply', trigger: 'new-file' }),

    buildNonDuplicatedFederateVideoJob({ video })
  ]

  if (video.state === VideoState.TO_MOVE_TO_EXTERNAL_STORAGE) {
    jobs.push(
      await buildMoveVideoJob({
        type: 'move-to-object-storage',
        video,
        moveVideoState: {
          previousVideoState: undefined
        }
      })
    )
  }

  if (video.state === VideoState.TO_TRANSCODE) {
    jobs.push({
      type: 'transcoding-job-builder' as const,
      payload: {
        videoUUID: video.uuid,
        optimizeJob: {}
      }
    })
  }

  await JobQueue.Instance.createSequentialJobFlow(...jobs)

  await addRemoteStoryboardJobIfNeeded(video)
  await regenerateTranscriptionTaskIfNeeded(video)
}

async function removeOldFiles (options: {
  video: MVideo
  files: MVideoFile[]
  playlists: MStreamingPlaylistFiles[]
}) {
  const { video, files, playlists } = options

  for (const file of files) {
    await video.removeWebVideoFile(file)
  }

  for (const playlist of playlists) {
    await video.removeAllStreamingPlaylistFiles({ playlist })
  }
}
