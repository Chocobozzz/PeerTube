import {
  HttpStatusCode,
  VideoChannelActivityAction,
  VideoCreateResult,
  VideoState,
  VideoStudioCreateEdition,
  VideoStudioEditionPayload,
  VideoStudioTask,
  VideoStudioTaskCut,
  VideoStudioTaskIntro,
  VideoStudioTaskOutro,
  VideoStudioTaskPayload,
  VideoStudioTaskRemoveSegments,
  VideoStudioTaskWatermark
} from '@peertube/peertube-models'
import { uuidToShort } from '@peertube/peertube-node-utils'
import { createAnyReqFiles } from '@server/helpers/express-utils.js'
import { guessLanguageFromReq } from '@server/helpers/i18n.js'
import { CONFIG } from '@server/initializers/config.js'
import { CONSTRAINTS_FIELDS, MIMETYPES, VIDEO_FILTERS } from '@server/initializers/constants.js'
import { auditLog, buildVideoStudioEditionAuditEntity, getAuditActorFromRes } from '@server/lib/audit-log/index.js'
import { createVideoDuplicate } from '@server/lib/video-duplicate/index.js'
import {
  buildStudioNewVideoName,
  buildTaskFileFieldname,
  createVideoStudioJob,
  getTaskFileFromReq,
  handleStudioTaskFile,
  onVideoStudioFailed,
  safeCleanupStudioTMPFiles
} from '@server/lib/video-studio.js'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import express from 'express'
import { asyncMiddleware, authenticate, videoStudioAddEditionValidator } from '../../../middlewares/index.js'

const studioRouter = express.Router()

const acceptedTaskFiles = new WeakMap<express.Request, Set<string>>()

const tasksFiles = createAnyReqFiles(
  MIMETYPES.VIDEO.MIMETYPE_EXT,
  (req: express.Request, file: Express.Multer.File, cb: (err: Error, result?: boolean) => void) => {
    const body = req.body as VideoStudioCreateEdition

    // Fetch array element
    const matches = file.fieldname.match(/tasks\[(\d+)\]/)
    if (!matches) return cb(buildBadRequestError('Cannot find array element indice for ' + file.fieldname))

    const indice = parseInt(matches[1])
    const task = Array.isArray(body?.tasks)
      ? body.tasks[indice]
      : undefined

    if (!task || typeof task !== 'object') {
      return cb(buildBadRequestError('Cannot find array element of indice ' + indice + ' for ' + file.fieldname))
    }

    if (
      [ 'add-intro', 'add-outro', 'add-watermark' ].includes(task.name) &&
      file.fieldname === buildTaskFileFieldname(indice)
    ) {
      let accepted = acceptedTaskFiles.get(req)
      if (!accepted) {
        accepted = new Set()
        acceptedTaskFiles.set(req, accepted)
      }

      if (accepted.has(file.fieldname)) return cb(buildBadRequestError('Duplicate file for ' + file.fieldname))

      accepted.add(file.fieldname)
      return cb(null, true)
    }

    return cb(null, false)
  },
  { files: CONSTRAINTS_FIELDS.VIDEO_STUDIO.TASKS.max }
)

studioRouter.post(
  '/:videoId/studio/edit',
  authenticate,
  tasksFiles,
  asyncMiddleware(videoStudioAddEditionValidator),
  asyncMiddleware(createEditionTasks)
)

// ---------------------------------------------------------------------------

export {
  studioRouter
}

// ---------------------------------------------------------------------------

async function createEditionTasks (req: express.Request, res: express.Response) {
  const files = req.files as Express.Multer.File[]
  const body = req.body as VideoStudioCreateEdition
  const video = res.locals.videoFull

  const taskFilesStaged = CONFIG.OBJECT_STORAGE.ENABLED

  // Before changing the video state: storing task files in object storage can fail, and no job would reset the state
  const tasks = await buildTaskPayloads({ tasks: body.tasks, files, taskFilesStaged })

  if (body.saveAsNewVideo === true) return createEditionTasksInNewVideo({ req, res, tasks, taskFilesStaged })

  const payload: VideoStudioEditionPayload = {
    videoUUID: video.uuid,
    tasks,
    taskFilesStaged
  }

  video.state = VideoState.TO_EDIT
  await video.save()

  const user = res.locals.oauth.token.User

  try {
    await createVideoStudioJob({
      video,
      user,
      payload
    })
  } catch (err) {
    await safeCleanupStudioTMPFiles(payload)
    await onVideoStudioFailed({ videoUUID: video.uuid, isDuplicate: false })

    throw err
  }

  auditLog.create(getAuditActorFromRes(res), () => buildVideoStudioEditionAuditEntity({ video, tasks: body.tasks }))

  await VideoChannelActivityModel.addVideoActivity({
    action: VideoChannelActivityAction.CREATE_STUDIO_TASKS,
    user,
    channel: video.VideoChannel,
    video,
    transaction: null
  })

  return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
}

async function createEditionTasksInNewVideo (options: {
  req: express.Request
  res: express.Response
  tasks: VideoStudioTaskPayload[]
  taskFilesStaged: boolean
}) {
  const { req, res, tasks, taskFilesStaged } = options
  const body = req.body as VideoStudioCreateEdition
  const sourceVideo = res.locals.videoFull
  const user = res.locals.oauth.token.User

  // It auto removes the task files on failure
  const video = await createVideoDuplicate({
    sourceVideo,
    user,
    name: buildStudioNewVideoName(sourceVideo.name, guessLanguageFromReq(req, res)),
    studio: { tasks, taskFilesStaged },
    req,
    res
  })

  auditLog.create(getAuditActorFromRes(res), () => buildVideoStudioEditionAuditEntity({ video, tasks: body.tasks }))

  await VideoChannelActivityModel.addVideoActivity({
    action: VideoChannelActivityAction.CREATE_STUDIO_TASKS,
    user,
    channel: video.VideoChannel,
    video,
    transaction: null
  })

  return res.json({
    video: {
      id: video.id,
      uuid: video.uuid,
      shortUUID: uuidToShort(video.uuid)
    } satisfies VideoCreateResult
  })
}

type TaskPayloadBuilderOptions<T extends VideoStudioTask = VideoStudioTask> = {
  task: T
  indice: number
  files: Express.Multer.File[]
  taskFilesStaged: boolean
}

const taskPayloadBuilders: {
  [id in VideoStudioTask['name']]: (options: TaskPayloadBuilderOptions) => Promise<VideoStudioTaskPayload>
} = {
  'add-intro': buildIntroOutroTask,
  'add-outro': buildIntroOutroTask,
  'cut': buildCutTask,
  'add-watermark': buildWatermarkTask,
  'remove-segments': buildRemoveSegmentsTask
}

async function buildTaskPayloads (options: {
  tasks: VideoStudioTask[]
  files: Express.Multer.File[]
  taskFilesStaged: boolean
}) {
  const { tasks, files, taskFilesStaged } = options
  const payloads: VideoStudioTaskPayload[] = []

  try {
    for (let indice = 0; indice < tasks.length; indice++) {
      payloads.push(await buildTaskPayload({ task: tasks[indice], indice, files, taskFilesStaged }))
    }

    return payloads
  } catch (err) {
    await safeCleanupStudioTMPFiles({ tasks: payloads, taskFilesStaged })

    throw err
  }
}

function buildTaskPayload (options: TaskPayloadBuilderOptions): Promise<VideoStudioTaskPayload> {
  return taskPayloadBuilders[options.task.name](options)
}

async function buildIntroOutroTask (options: TaskPayloadBuilderOptions<VideoStudioTaskIntro | VideoStudioTaskOutro>) {
  const { task } = options

  return {
    name: task.name,
    options: {
      file: await handleTaskFile(options)
    }
  }
}

function buildCutTask ({ task }: TaskPayloadBuilderOptions<VideoStudioTaskCut>) {
  return Promise.resolve({
    name: task.name,
    options: {
      start: task.options.start,
      end: task.options.end
    }
  })
}

async function buildWatermarkTask (options: TaskPayloadBuilderOptions<VideoStudioTaskWatermark>) {
  const { task } = options

  return {
    name: task.name,
    options: {
      file: await handleTaskFile(options),
      watermarkSizeRatio: VIDEO_FILTERS.WATERMARK.SIZE_RATIO,
      horizontalMarginRatio: VIDEO_FILTERS.WATERMARK.HORIZONTAL_MARGIN_RATIO,
      verticalMarginRatio: VIDEO_FILTERS.WATERMARK.VERTICAL_MARGIN_RATIO
    }
  }
}

function buildRemoveSegmentsTask ({ task }: TaskPayloadBuilderOptions<VideoStudioTaskRemoveSegments>) {
  return Promise.resolve({
    name: task.name,
    options: {
      segments: task.options.segments
    }
  })
}

function handleTaskFile (options: TaskPayloadBuilderOptions) {
  return handleStudioTaskFile({ file: getTaskFileFromReq(options.files, options.indice), staged: options.taskFilesStaged })
}

// ---------------------------------------------------------------------------

function buildBadRequestError (message: string) {
  return Object.assign(new Error(message), { status: HttpStatusCode.BAD_REQUEST_400 })
}
