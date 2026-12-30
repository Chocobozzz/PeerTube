import {
  FileStorage,
  hasVideoStudioTaskFile,
  HttpStatusCode,
  RunnerJobState,
  RunnerJobVideoStudioTranscodingPrivatePayload,
  RunnerJobVODHLSTranscodingPayload,
  RunnerJobVODHLSTranscodingPrivatePayload,
  RunnerJobVODWebVideoTranscodingPayload,
  RunnerJobVODWebVideoTranscodingPrivatePayload,
  VideoFileStream
} from '@peertube/peertube-models'
import { pipelineToResponse } from '@server/helpers/express-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { DIRECTORIES } from '@server/initializers/constants.js'
import { buildLocalCommonFileReadStream } from '@server/lib/object-storage/common-files.js'
import { proxifyHLS, proxifyOriginalVideoFile, proxifyWebVideoFile } from '@server/lib/object-storage/index.js'
import { getStagingObjectReadStream } from '@server/lib/object-storage/staging.js'
import {
  getUsableKeptOriginalSource,
  isKeptOriginalSourceUsableForVideo
} from '@server/lib/transcoding/transcoding-original-file.js'
import { VideoPathManager } from '@server/lib/video-path-manager.js'
import { getStudioTaskFilePath } from '@server/lib/video-studio.js'
import { apiRateLimiter, asyncMiddleware } from '@server/middlewares/index.js'
import { jobOfRunnerGetValidatorFactory } from '@server/middlewares/validators/runners/index.js'
import {
  runnerJobGetVideoStudioTaskFileValidator,
  runnerJobGetVideoTranscodingFileValidator
} from '@server/middlewares/validators/runners/job-files.js'
import { VideoSourceModel } from '@server/models/video/video-source.js'
import { MRunnerJob, MRunnerJobRunner } from '@server/types/models/runners/index.js'
import { MVideoFileStreamingPlaylistVideo, MVideoFileVideo, MVideoFull } from '@server/types/models/index.js'
import { MVideoSource } from '@server/types/models/video/video-source.js'
import express from 'express'
import { basename, extname } from 'path'

const logger = createLogger('api', 'runner')

const runnerJobFilesRouter = express.Router()

runnerJobFilesRouter.post(
  '/jobs/:jobUUID/files/videos/:videoId/original-file',
  apiRateLimiter,
  asyncMiddleware(jobOfRunnerGetValidatorFactory([ RunnerJobState.PROCESSING ])),
  asyncMiddleware(runnerJobGetVideoTranscodingFileValidator),
  asyncMiddleware(getOriginalVideoFile)
)

runnerJobFilesRouter.post(
  '/jobs/:jobUUID/files/videos/:videoId/max-quality/audio',
  apiRateLimiter,
  asyncMiddleware(jobOfRunnerGetValidatorFactory([ RunnerJobState.PROCESSING ])),
  asyncMiddleware(runnerJobGetVideoTranscodingFileValidator),
  asyncMiddleware(getMaxQualityAudioFile)
)

runnerJobFilesRouter.post(
  '/jobs/:jobUUID/files/videos/:videoId/max-quality',
  apiRateLimiter,
  asyncMiddleware(jobOfRunnerGetValidatorFactory([ RunnerJobState.PROCESSING ])),
  asyncMiddleware(runnerJobGetVideoTranscodingFileValidator),
  asyncMiddleware(getMaxQualityVideoFile)
)

runnerJobFilesRouter.post(
  [ '/jobs/:jobUUID/files/videos/:videoId/thumbnails/max-quality', '/jobs/:jobUUID/files/videos/:videoId/previews/max-quality' ],
  apiRateLimiter,
  asyncMiddleware(jobOfRunnerGetValidatorFactory([ RunnerJobState.PROCESSING ])),
  asyncMiddleware(runnerJobGetVideoTranscodingFileValidator),
  asyncMiddleware(getMaxQualityVideoThumbnail)
)

// Studio task files are staged in object storage, or stored in the persistent temporary directory
runnerJobFilesRouter.post(
  '/jobs/:jobUUID/files/videos/:videoId/studio/task-files/:filename',
  apiRateLimiter,
  asyncMiddleware(jobOfRunnerGetValidatorFactory([ RunnerJobState.PROCESSING ])),
  asyncMiddleware(runnerJobGetVideoTranscodingFileValidator),
  runnerJobGetVideoStudioTaskFileValidator,
  asyncMiddleware(getVideoStudioTaskFile)
)

// ---------------------------------------------------------------------------

export {
  runnerJobFilesRouter
}

// ---------------------------------------------------------------------------

async function getOriginalVideoFile (req: express.Request, res: express.Response) {
  const runnerJob = res.locals.runnerJob
  const runner = runnerJob.Runner
  const video = res.locals.videoFull

  return logger.withContext([ runner.name, runnerJob.id, runnerJob.type ], async () => {
    if (!canDownloadOriginalFile(runnerJob, video)) {
      return res.fail({
        status: HttpStatusCode.FORBIDDEN_403,
        message: 'This runner job is not allowed to download the original video file'
      })
    }

    logger.info('Get kept original file of video %s of job %s for runner %s', video.uuid, runnerJob.uuid, runner.name)

    const videoSource = await VideoSourceModel.loadLatest(video.id)
    if (!isKeptOriginalSourceUsableForVideo(videoSource, video)) {
      return res.fail({
        status: HttpStatusCode.NOT_FOUND_404,
        message: 'Original video file not found'
      })
    }

    return serveOriginalVideoFile({ videoSource, req, res })
  })
}

async function getMaxQualityAudioFile (req: express.Request, res: express.Response) {
  const runnerJob = res.locals.runnerJob
  const runner = runnerJob.Runner
  const video = res.locals.videoFull

  return logger.withContext([ runner.name, runnerJob.id, runnerJob.type ], async () => {
    if (await tryServeKeptOriginalOrFreshWebVideo({ runnerJob, video, req, res })) return

    logger.info('Get max quality separated audio file of video %s of job %s for runner %s', video.uuid, runnerJob.uuid, runner.name)

    const file = video.getMaxQualityFile(VideoFileStream.AUDIO) || video.getMaxQualityFile(VideoFileStream.VIDEO)

    return serveVideoFile({ video, file, req, res })
  })
}

async function getMaxQualityVideoFile (req: express.Request, res: express.Response) {
  const runnerJob = res.locals.runnerJob
  const runner = runnerJob.Runner
  const video = res.locals.videoFull

  return logger.withContext([ runner.name, runnerJob.id, runnerJob.type ], async () => {
    if (await tryServeKeptOriginalOrFreshWebVideo({ runnerJob, video, req, res })) return

    logger.info('Get max quality file of video %s of job %s for runner %s', video.uuid, runnerJob.uuid, runner.name)

    const file = video.getMaxQualityFile(VideoFileStream.VIDEO) || video.getMaxQualityFile(VideoFileStream.AUDIO)

    return serveVideoFile({ video, file, req, res })
  })
}

async function tryServeKeptOriginalOrFreshWebVideo (options: {
  runnerJob: MRunnerJobRunner
  video: MVideoFull
  req: express.Request
  res: express.Response
}): Promise<boolean> {
  const { runnerJob, video, req, res } = options
  if (!canOverrideWithKeptOriginal(runnerJob)) return false

  const freshWebVideoFile = getFreshWebVideoFileForHLS(runnerJob, video)
  if (freshWebVideoFile) {
    logger.info(
      'Serving freshly transcoded Web Video file for HLS runner job %s of video %s to runner %s',
      runnerJob.uuid,
      video.uuid,
      runnerJob.Runner.name
    )

    await serveVideoFile({ video, file: freshWebVideoFile, req, res })
    return true
  }

  const videoSource = await getUsableKeptOriginalSource(video)
  if (!videoSource) return false

  logger.info(
    'Serving kept original file for VOD runner job %s of video %s to runner %s',
    runnerJob.uuid,
    video.uuid,
    runnerJob.Runner.name
  )

  await serveOriginalVideoFile({ videoSource, req, res })
  return true
}

function canDownloadOriginalFile (runnerJob: MRunnerJob, video: MVideoFull): boolean {
  if (!canUseKeptOriginal(runnerJob)) return false

  const payload = runnerJob.payload as RunnerJobVODHLSTranscodingPayload | RunnerJobVODWebVideoTranscodingPayload
  const videoFileUrl = payload?.input?.videoFileUrl
  if (!videoFileUrl) return false

  try {
    const expectedPath = `/api/v1/runners/jobs/${runnerJob.uuid}/files/videos/${video.uuid}/original-file`
    return new URL(videoFileUrl).pathname === expectedPath
  } catch {
    return false
  }
}

function canUseKeptOriginal (runnerJob: MRunnerJob): boolean {
  if (runnerJob.type === 'vod-hls-transcoding') return true

  if (runnerJob.type === 'vod-web-video-transcoding') {
    const privatePayload = runnerJob.privatePayload as RunnerJobVODWebVideoTranscodingPrivatePayload
    return !privatePayload.deleteInputFileId
  }

  return false
}

function canOverrideWithKeptOriginal (runnerJob: MRunnerJob): boolean {
  if (CONFIG.TRANSCODING.ORIGINAL_FILE.USE_AS_TRANSCODING_SOURCE !== true) return false
  if (!canUseKeptOriginal(runnerJob)) return false

  // Avoid serving the kept original twice if a queued split-audio job was created before the setting was enabled
  const payload = runnerJob.payload as RunnerJobVODHLSTranscodingPayload | RunnerJobVODWebVideoTranscodingPayload
  return !payload?.input?.separatedAudioFileUrl?.length
}

function getFreshWebVideoFileForHLS (runnerJob: MRunnerJob, video: MVideoFull): MVideoFileVideo | undefined {
  if (runnerJob.type !== 'vod-hls-transcoding') return undefined

  const payload = runnerJob.payload as RunnerJobVODHLSTranscodingPayload
  const privatePayload = runnerJob.privatePayload as RunnerJobVODHLSTranscodingPrivatePayload
  if (!privatePayload?.transcodingRequestAt || payload?.output?.resolution === undefined) return undefined

  const webVideoFile = video.getWebVideoFileResolution(payload.output.resolution)
  if (!webVideoFile) return undefined

  if (new Date(webVideoFile.createdAt).getTime() < new Date(privatePayload.transcodingRequestAt).getTime()) return undefined

  return webVideoFile
}

async function serveOriginalVideoFile (options: {
  videoSource: MVideoSource
  req: express.Request
  res: express.Response
}) {
  const { videoSource, req, res } = options

  if (videoSource.storage === FileStorage.OBJECT_STORAGE) {
    return proxifyOriginalVideoFile({
      req,
      res,
      keptOriginalFilename: videoSource.keptOriginalFilename
    })
  }

  return res.sendFile(videoSource.keptOriginalFilename, { root: DIRECTORIES.ORIGINAL_VIDEOS, dotfiles: 'allow' })
}

async function serveVideoFile (options: {
  video: MVideoFull
  file: MVideoFileVideo | MVideoFileStreamingPlaylistVideo
  req: express.Request
  res: express.Response
}) {
  const { video, file, req, res } = options

  if (file.storage === FileStorage.OBJECT_STORAGE) {
    if (file.isHLS()) {
      return proxifyHLS({
        req,
        res,
        filename: file.filename,
        reinjectVideoFileToken: false,
        video
      })
    }

    // Web video
    return proxifyWebVideoFile({
      req,
      res,
      filename: file.filename
    })
  }

  return VideoPathManager.Instance.makeAvailableVideoFile(file, videoPath => {
    return res.sendFile(videoPath, { dotfiles: 'allow' })
  })
}

// ---------------------------------------------------------------------------

async function getMaxQualityVideoThumbnail (req: express.Request, res: express.Response) {
  const runnerJob = res.locals.runnerJob
  const runner = runnerJob.Runner
  const video = res.locals.videoFull

  return logger.withContext([ runner.name, runnerJob.id, runnerJob.type ], async () => {
    logger.info('Get max quality preview file of video %s of job %s for runner %s', video.uuid, runnerJob.uuid, runner.name)

    const thumbnail = video.getBestThumbnail('16:9')

    if (thumbnail.storage === FileStorage.OBJECT_STORAGE) {
      const stream = await buildLocalCommonFileReadStream('thumbnails', thumbnail)

      res.type(extname(thumbnail.filename))

      return pipelineToResponse({ streams: [ stream ], res, logLabel: `runner download of thumbnail ${thumbnail.filename}` })
    }

    return res.sendFile(thumbnail.getFSPath(), { dotfiles: 'allow' })
  })
}

function getVideoStudioTaskFile (req: express.Request, res: express.Response) {
  const runnerJob = res.locals.runnerJob
  const runner = runnerJob.Runner
  const video = res.locals.videoFull
  const filename = req.params.filename

  return logger.withContext([ runner.name, runnerJob.id, runnerJob.type ], async () => {
    logger.info('Get video studio task file %s of video %s of job %s for runner %s', filename, video.uuid, runnerJob.uuid, runner.name)

    const privatePayload = runnerJob.privatePayload as RunnerJobVideoStudioTranscodingPrivatePayload
    if (!privatePayload.taskFilesStaged) return res.sendFile(getStudioTaskFilePath(filename), { dotfiles: 'allow' })

    const stagingKey = privatePayload.originalTasks
      .filter(t => hasVideoStudioTaskFile(t))
      .map(t => t.options.file)
      .find(key => basename(key) === filename)

    if (!stagingKey) {
      logger.error('Studio task file %s of job %s is not in its private payload', filename, runnerJob.uuid)

      return res.fail({
        status: HttpStatusCode.NOT_FOUND_404,
        message: 'Studio task file not found'
      })
    }

    res.type(extname(filename))

    return pipelineToResponse({
      streams: [ await getStagingObjectReadStream(stagingKey) ],
      res,
      logLabel: `runner download of studio task file ${filename}`
    })
  })
}
