import { pick } from '@peertube/peertube-core-utils'
import {
  FFmpegEdition,
  FFmpegImage,
  FFmpegLive,
  FFmpegVOD,
  getDefaultAvailableEncoders,
  getDefaultEncodersToTry
} from '@peertube/peertube-ffmpeg'
import { RunnerJob, RunnerJobPayload } from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import { PeerTubeServer } from '@peertube/peertube-server-commands'
import { remove } from 'fs-extra/esm'
import { join } from 'path'
import { ConfigManager, logger } from '../../../shared/index.js'
import { downloadSourceFile } from './source-cache.js'
import { getWinstonLogger } from './winston-logger.js'

export type JobWithToken<T extends RunnerJobPayload = RunnerJobPayload> = RunnerJob<T> & { jobToken: string }

export type ProcessOptions<T extends RunnerJobPayload = RunnerJobPayload> = {
  server: PeerTubeServer
  job: JobWithToken<T>
  runnerToken: string
}

// The server rejects longer error messages: the report would fail and the job would stay processing
const JOB_ERROR_MESSAGE_MAX_LENGTH = 5000
const GENERIC_JOB_ERROR_MESSAGE = 'The runner failed to process this job, check the runner logs'

export async function sendJobError (options: {
  server: PeerTubeServer
  job: JobWithToken
  runnerToken: string
  message: string
}) {
  const { server, job, runnerToken } = options

  const send = (message: string) => server.runnerJobs.error({
    jobToken: job.jobToken,
    jobUUID: job.uuid,
    runnerToken,
    message
  })

  try {
    await send(String(options.message).slice(0, JOB_ERROR_MESSAGE_MAX_LENGTH))
  } catch (err) {
    // Without a report the job is reset to pending by the server watchdog and fails the same way again
    logger.error({ err }, 'Cannot send job error, retrying with a generic message')

    await send(GENERIC_JOB_ERROR_MESSAGE)
  }
}

export async function downloadInputFile (options: {
  server: PeerTubeServer
  url: string
  job: JobWithToken
  runnerToken: string
}) {
  const { server, url, job, runnerToken } = options
  const destination = join(ConfigManager.Instance.getTranscodingDirectory(), buildUUID())

  try {
    await downloadSourceFile({
      url: buildSafeJobFileUrl({ server, url, job }),
      destination,
      jobToken: job.jobToken,
      runnerToken
    })
  } catch (err) {
    remove(destination)
      .catch(err => logger.error({ err }, `Cannot remove ${destination}`))

    throw err
  }

  return destination
}

export async function downloadSeparatedAudioFileIfNeeded (options: {
  server: PeerTubeServer
  urls: string[]
  job: JobWithToken
  runnerToken: string
}) {
  const { urls } = options

  if (!urls || urls.length === 0) return undefined

  return downloadInputFile({ url: urls[0], ...pick(options, [ 'server', 'job', 'runnerToken' ]) })
}

function buildSafeJobFileUrl (options: {
  server: PeerTubeServer
  url: string
  job: JobWithToken
}) {
  const { server, url, job } = options

  const { pathname } = new URL(url)
  const expectedPrefix = '/api/v1/runners/jobs/' + job.uuid + '/files/'

  if (!pathname.startsWith(expectedPrefix) || pathname.includes('/../') || pathname.includes('/./')) {
    throw new Error(`Refusing to download ${url} that is not a file of job ${job.uuid}`)
  }

  return new URL(pathname, server.url).toString()
}

export function scheduleTranscodingProgress (options: {
  server: PeerTubeServer
  runnerToken: string
  job: JobWithToken
  progressGetter: () => number
}) {
  const { job, server, progressGetter, runnerToken } = options

  const updateInterval = ConfigManager.Instance.isTestInstance()
    ? 500
    : 60000

  const update = () => {
    job.progress = progressGetter() || 0

    server.runnerJobs.update({
      jobToken: job.jobToken,
      jobUUID: job.uuid,
      runnerToken,
      progress: job.progress
    }).catch(err => logger.error({ err }, 'Cannot send job progress'))
  }

  const interval = setInterval(() => {
    update()
  }, updateInterval)

  update()

  return interval
}

// ---------------------------------------------------------------------------

export function buildFFmpegVOD (options: {
  onJobProgress: (progress: number) => void
}) {
  const { onJobProgress } = options

  return new FFmpegVOD({
    ...getCommonFFmpegOptions(),

    updateJobProgress: arg => {
      const progress = arg < 0 || arg > 100
        ? undefined
        : arg

      onJobProgress(progress)
    }
  })
}

export function buildFFmpegLive () {
  return new FFmpegLive(getCommonFFmpegOptions())
}

export function buildFFmpegEdition () {
  return new FFmpegEdition(getCommonFFmpegOptions())
}

export function buildFFmpegImage () {
  return new FFmpegImage(getCommonFFmpegOptions())
}

function getCommonFFmpegOptions () {
  const config = ConfigManager.Instance.getConfig()

  return {
    niceness: config.ffmpeg.nice,
    threads: config.ffmpeg.threads,
    tmpDirectory: ConfigManager.Instance.getTranscodingDirectory(),
    profile: 'default',
    availableEncoders: {
      available: getDefaultAvailableEncoders(),
      encodersToTry: getDefaultEncodersToTry()
    },
    logger: getWinstonLogger()
  }
}
