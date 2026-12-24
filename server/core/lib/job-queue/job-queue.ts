import { pick } from '@peertube/peertube-core-utils'
import {
  ActivitypubFollowPayload,
  ActivitypubHttpBroadcastPayload,
  ActivitypubHttpFetcherPayload,
  ActivitypubHttpUnicastPayload,
  ActorKeysPayload,
  AfterVideoChannelImportPayload,
  BuildAutomaticTagsPayload,
  BuildObjectAutomaticTagsPayload,
  CreateUserExportPayload,
  EmailPayload,
  FederateVideoPayload,
  GenerateStoryboardPayload,
  ImportUserArchivePayload,
  JobState,
  JobType,
  ManageVideoTorrentPayload,
  MoveStoragePayload,
  NotifyPayload,
  ProcessRole,
  RefreshPayload,
  RegeneratePlaylistThumbnailsPayload,
  TranscodingJobBuilderPayload,
  VideoAudioTrackTranscodingPayload,
  VideoChannelImportPayload,
  VideoDuplicatePayload,
  VideoFileImportPayload,
  VideoFilesLifecyclePayload,
  VideoImportPayload,
  VideoLiveEndingPayload,
  VideoRedundancyPayload,
  VideoStudioEditionPayload,
  VideoTranscodingPayload,
  VideoTranscriptionPayload
} from '@peertube/peertube-models'
import { allJobStates } from '@server/helpers/custom-validators/jobs.js'
import { CONFIG, registerConfigChangedHandler } from '@server/initializers/config.js'
import { getProcessRole, isSecondaryProcess, PROCESS_ROLES } from '@server/initializers/process-role.js'
import { processVideoRedundancy } from '@server/lib/job-queue/handlers/video-redundancy.js'
import {
  FlowJob,
  FlowProducer,
  Job,
  JobsOptions,
  Queue,
  QueueEvents,
  QueueEventsOptions,
  QueueOptions,
  Worker,
  WorkerOptions
} from 'bullmq'
import { RedisOptions } from 'ioredis'
import { createLogger } from '../../helpers/logger.js'
import {
  JOB_ATTEMPTS,
  JOB_CONCURRENCY,
  JOB_REMOVAL_OPTIONS,
  JOB_STALLED_DETECTION,
  JOB_TTL,
  REPEAT_JOBS,
  WEBSERVER
} from '../../initializers/constants.js'
import { Hooks } from '../plugins/hooks.js'
import { currentProcessId, Redis, RedisChannels } from '../redis/index.js'
import { processActivityPubCleaner } from './handlers/activitypub-cleaner.js'
import { processActivityPubFollow } from './handlers/activitypub-follow.js'
import {
  processActivityPubHttpSequentialBroadcast,
  processActivityPubParallelHttpBroadcast
} from './handlers/activitypub-http-broadcast.js'
import { processActivityPubHttpFetcher } from './handlers/activitypub-http-fetcher.js'
import { processActivityPubHttpUnicast } from './handlers/activitypub-http-unicast.js'
import { refreshAPObject } from './handlers/activitypub-refresher.js'
import { processActorKeys } from './handlers/actor-keys.js'
import { processAfterVideoChannelImport } from './handlers/after-video-channel-import.js'
import { processBuildAutomaticTags } from './handlers/build-automatic-tags.js'
import { processRegeneratePlaylistThumbnails } from './handlers/regenerate-playlist-thumbnails.js'
import { processBuildObjectAutomaticTags } from './handlers/build-object-automatic-tags.js'
import { processCreateUserExport } from './handlers/create-user-export.js'
import { processEmail } from './handlers/email.js'
import { processFederateVideo } from './handlers/federate-video.js'
import { processGenerateStoryboard } from './handlers/generate-storyboard.js'
import { processImportUserArchive } from './handlers/import-user-archive.js'
import { processManageVideoTorrent } from './handlers/manage-video-torrent.js'
import { onMoveToFileSystemFailure, processMoveToFileSystem } from './handlers/move-to-file-system.js'
import { onMoveToObjectStorageFailure, processMoveToObjectStorage } from './handlers/move-to-object-storage.js'
import { processNotify } from './handlers/notify.js'
import { processTranscodingJobBuilder } from './handlers/transcoding-job-builder.js'
import { onVideoAudioTrackTranscodingFailure, processVideoAudioTrackTranscoding } from './handlers/video-audio-track-transcoding.js'
import { processVideoChannelImport } from './handlers/video-channel-import.js'
import { processVideoDuplicate } from './handlers/video-duplicate.js'
import { processVideoFileImport } from './handlers/video-file-import.js'
import { processVideoFilesLifecycle } from './handlers/video-files-lifecycle.js'
import { processVideoImport } from './handlers/video-import.js'
import { processVideoLiveEnding } from './handlers/video-live-ending.js'
import { processVideosStats } from './handlers/video-stats.js'
import { processVideoStudioEdition } from './handlers/video-studio-edition.js'
import { processVideoTranscoding } from './handlers/video-transcoding.js'
import { processVideoTranscription } from './handlers/video-transcription.js'

const logger = createLogger('job-queue')

export type CreateJobTypeAndPayload =
  | { type: 'build-automatic-tags', payload: BuildAutomaticTagsPayload }
  | { type: 'build-object-automatic-tags', payload: BuildObjectAutomaticTagsPayload }
  | { type: 'activitypub-http-broadcast', payload: ActivitypubHttpBroadcastPayload }
  | { type: 'activitypub-http-broadcast-parallel', payload: ActivitypubHttpBroadcastPayload }
  | { type: 'activitypub-http-unicast', payload: ActivitypubHttpUnicastPayload }
  | { type: 'activitypub-http-fetcher', payload: ActivitypubHttpFetcherPayload }
  | { type: 'activitypub-cleaner', payload: {} }
  | { type: 'activitypub-follow', payload: ActivitypubFollowPayload }
  | { type: 'video-file-import', payload: VideoFileImportPayload }
  | { type: 'video-files-lifecycle', payload: VideoFilesLifecyclePayload }
  | { type: 'video-transcoding', payload: VideoTranscodingPayload }
  | { type: 'email', payload: EmailPayload }
  | { type: 'transcoding-job-builder', payload: TranscodingJobBuilderPayload }
  | { type: 'video-import', payload: VideoImportPayload }
  | { type: 'activitypub-refresher', payload: RefreshPayload }
  | { type: 'videos-stats', payload: {} }
  | { type: 'video-live-ending', payload: VideoLiveEndingPayload }
  | { type: 'actor-keys', payload: ActorKeysPayload }
  | { type: 'video-redundancy', payload: VideoRedundancyPayload }
  | { type: 'video-studio-edition', payload: VideoStudioEditionPayload }
  | { type: 'video-duplicate', payload: VideoDuplicatePayload }
  | { type: 'manage-video-torrent', payload: ManageVideoTorrentPayload }
  | { type: 'move-to-object-storage', payload: MoveStoragePayload }
  | { type: 'move-to-file-system', payload: MoveStoragePayload }
  | { type: 'video-channel-import', payload: VideoChannelImportPayload }
  | { type: 'after-video-channel-import', payload: AfterVideoChannelImportPayload }
  | { type: 'notify', payload: NotifyPayload }
  | { type: 'regenerate-playlist-thumbnails', payload: RegeneratePlaylistThumbnailsPayload }
  | { type: 'federate-video', payload: FederateVideoPayload }
  | { type: 'create-user-export', payload: CreateUserExportPayload }
  | { type: 'generate-video-storyboard', payload: GenerateStoryboardPayload }
  | { type: 'import-user-archive', payload: ImportUserArchivePayload }
  | { type: 'video-transcription', payload: VideoTranscriptionPayload }
  | { type: 'video-audio-track-transcoding', payload: VideoAudioTrackTranscodingPayload }

export type CreateJobOptions = {
  delay?: number
  priority?: number
  failParentOnFailure?: boolean
  deduplicationId?: string

  // Instead of dropping the job added while another one with the same deduplication id is active,
  // store it and automatically create it when the active job has finished
  // It guarantees we don't miss a change that occurred during the processing of the active job
  deduplicationKeepLastIfActive?: boolean
}

const handlers: { [id in JobType]: (job: Job, signal?: AbortSignal) => Promise<any> } = {
  'build-automatic-tags': processBuildAutomaticTags,
  'build-object-automatic-tags': processBuildObjectAutomaticTags,
  'activitypub-cleaner': processActivityPubCleaner,
  'activitypub-follow': processActivityPubFollow,
  'activitypub-http-broadcast-parallel': processActivityPubParallelHttpBroadcast,
  'activitypub-http-broadcast': processActivityPubHttpSequentialBroadcast,
  'activitypub-http-fetcher': processActivityPubHttpFetcher,
  'activitypub-http-unicast': processActivityPubHttpUnicast,
  'activitypub-refresher': refreshAPObject,
  'actor-keys': processActorKeys,
  'after-video-channel-import': processAfterVideoChannelImport,
  'email': processEmail,
  'federate-video': processFederateVideo,
  'transcoding-job-builder': processTranscodingJobBuilder,
  'manage-video-torrent': processManageVideoTorrent,
  'move-to-object-storage': processMoveToObjectStorage,
  'move-to-file-system': processMoveToFileSystem,
  'notify': processNotify,
  'regenerate-playlist-thumbnails': processRegeneratePlaylistThumbnails,
  'video-audio-track-transcoding': processVideoAudioTrackTranscoding,
  'video-channel-import': processVideoChannelImport,
  'video-file-import': processVideoFileImport,
  'video-files-lifecycle': processVideoFilesLifecycle,
  'video-import': processVideoImport,
  'video-live-ending': processVideoLiveEnding,
  'video-redundancy': processVideoRedundancy,
  'video-studio-edition': processVideoStudioEdition,
  'video-duplicate': processVideoDuplicate,
  'video-transcoding': processVideoTranscoding,
  'videos-stats': processVideosStats,
  'generate-video-storyboard': processGenerateStoryboard,
  'create-user-export': processCreateUserExport,
  'import-user-archive': processImportUserArchive,
  'video-transcription': processVideoTranscription
}

const errorHandlers: { [id in JobType]?: (job: Job, err: any) => Promise<any> } = {
  'move-to-object-storage': onMoveToObjectStorageFailure,
  'move-to-file-system': onMoveToFileSystemFailure,
  'video-audio-track-transcoding': onVideoAudioTrackTranscodingFailure
}

const jobTypes: JobType[] = [
  'build-automatic-tags',
  'build-object-automatic-tags',
  'activitypub-cleaner',
  'activitypub-follow',
  'activitypub-http-broadcast-parallel',
  'activitypub-http-broadcast',
  'activitypub-http-fetcher',
  'activitypub-http-unicast',
  'activitypub-refresher',
  'actor-keys',
  'after-video-channel-import',
  'email',
  'federate-video',
  'generate-video-storyboard',
  'manage-video-torrent',
  'move-to-object-storage',
  'move-to-file-system',
  'notify',
  'regenerate-playlist-thumbnails',
  'transcoding-job-builder',
  'video-audio-track-transcoding',
  'video-channel-import',
  'video-file-import',
  'video-files-lifecycle',
  'video-import',
  'video-live-ending',
  'video-redundancy',
  'video-studio-edition',
  'video-duplicate',
  'video-transcription',
  'videos-stats',
  'create-user-export',
  'import-user-archive',
  'video-transcoding'
]

/**
 * Job types a secondary process may consume.
 *
 * They do not touch state owned by a single process (live sessions, transcoding files on local storage)
 */
const secondaryProcessJobTypes = new Set<JobType>([
  'activitypub-http-broadcast-parallel',
  'activitypub-http-broadcast',
  'activitypub-http-unicast',

  // The import reads the staged archive and creates videos, avatars, etc. in object storage
  'import-user-archive',

  // Redundancy files are in object storage
  'video-redundancy'
])

// Their concurrency applies to all the processes, not to each worker
const globalConcurrencyJobTypes = new Set<JobType>([
  'activitypub-http-broadcast' // Required for activities ordering. Can be improved in the future using multiple queues + a sharding system
])

const cancelableJobTypes: JobType[] = [
  'video-transcoding',
  'video-transcription',
  'video-studio-edition',
  'video-audio-track-transcoding',
  'generate-video-storyboard'
]

const silentFailure = new Set<JobType>([ 'activitypub-http-unicast' ])

// Recommended by BullMQ: let ioredis retry forever so blocking commands are not rejected during a transient
// socket drop, and skip the ready check that would otherwise stall the reconnection
const bullMQRedisOptions: RedisOptions = { maxRetriesPerRequest: null, enableReadyCheck: false }

class JobQueue {
  private static instance: JobQueue

  private workers: { [id in JobType]?: Worker } = {}
  private queues: { [id in JobType]?: Queue } = {}
  private queueEvents: { [id in JobType]?: QueueEvents } = {}

  private flowProducer: FlowProducer

  private initialized = false
  private started = false
  // Requested before the start of the workers
  private pausedBeforeStart = false

  private jobRedisPrefix: string

  private constructor () {
  }

  init () {
    // Already initialized
    if (this.initialized === true) return
    this.initialized = true

    this.jobRedisPrefix = 'bull-' + WEBSERVER.HOST

    // A secondary process still has to *enqueue* every job type so all the queues are built
    // Only the workers are restricted to the job types the process is allowed to consume.
    const consumedJobTypes = isSecondaryProcess()
      ? secondaryProcessJobTypes
      : new Set(Object.keys(handlers))

    if (isSecondaryProcess()) {
      logger.info('Job queue restricted to %d job types.', consumedJobTypes.size, { jobTypes: Array.from(consumedJobTypes) })
    }

    for (const handlerName of Object.keys(handlers)) {
      if (consumedJobTypes.has(handlerName)) this.buildWorker(handlerName)

      this.buildQueue(handlerName)
      this.buildQueueEvent(handlerName)
    }

    this.flowProducer = new FlowProducer({
      connection: Redis.getRedisClientOptions('FlowProducer', bullMQRedisOptions),
      prefix: this.jobRedisPrefix
    })
    this.flowProducer.on('error', err => {
      logger.error('Error in flow producer', { err })
    })

    // Only the primary enqueues repeatable jobs, so they are not duplicated by multiple processes
    if (!isSecondaryProcess()) this.addRepeatableJobs()

    registerConfigChangedHandler(() => {
      for (const handlerName of Object.keys(handlers)) {
        // Not every job type has a worker in this process
        if (!this.workers[handlerName]) continue

        this.workers[handlerName].concurrency = this.getJobConcurrency(handlerName)
      }
    })
  }

  private buildWorker (handlerName: JobType) {
    const workerOptions: WorkerOptions = {
      autorun: false,
      concurrency: this.getJobConcurrency(handlerName),
      prefix: this.jobRedisPrefix,
      connection: Redis.getRedisClientOptions('Worker', bullMQRedisOptions),
      maxStalledCount: 10,
      lockDuration: JOB_STALLED_DETECTION.LOCK_DURATION,
      stalledInterval: JOB_STALLED_DETECTION.STALLED_INTERVAL
    }

    const handler = function (options: { job: Job, signal: AbortSignal }) {
      const { job, signal } = options

      const timeout = JOB_TTL[handlerName]
      if (!timeout) return handlers[handlerName](job, signal)

      const timeoutId = setTimeout(() => {
        worker.cancelJob(job.id, 'Timeout exceeded')
      }, timeout)

      return handlers[handlerName](job, signal)
        .finally(() => clearTimeout(timeoutId))
    }

    const processor = (jobArg: Job, _, signal: AbortSignal) => {
      // So every logger call performed by the handler is tagged with the job, without having to inject tags manually
      return logger.withContext([ handlerName, jobArg.id ], async () => {
        const job = await Hooks.wrapObject(jobArg, 'filter:job-queue.process.params', { type: handlerName })

        return Hooks.wrapPromiseFun(handler, { job, signal }, 'filter:job-queue.process.result')
      })
    }

    const worker = new Worker(handlerName, processor, workerOptions)

    worker.on('failed', (job, err) => {
      const logLevel = silentFailure.has(handlerName)
        ? 'debug'
        : 'error'

      logger.log(logLevel, 'Cannot execute job %s in queue %s.', job.id, handlerName, { payload: job.data, err })

      // Don't check attempts made if it's cancelled (UnrecoverableError)
      const isFinalFailure = job.attemptsMade >= (job.opts.attempts ?? 1) || err?.name === 'UnrecoverableError'

      if (isFinalFailure && errorHandlers[handlerName]) {
        errorHandlers[handlerName](job, err)
          .catch(err => logger.error('Cannot run error handler for job failure %d in queue %s.', job.id, handlerName, { err }))
      }
    })

    worker.on('error', err => {
      logger.error('Error in job worker %s.', handlerName, { err })
    })

    this.workers[handlerName] = worker
  }

  private buildQueue (handlerName: JobType) {
    const queueOptions: QueueOptions = {
      connection: Redis.getRedisClientOptions('Queue', bullMQRedisOptions),
      prefix: this.jobRedisPrefix
    }

    const queue = new Queue(handlerName, queueOptions)
    queue.on('error', err => {
      logger.error('Error in job queue %s.', handlerName, { err })
    })

    this.queues[handlerName] = queue

    const globalConcurrencyPromise = globalConcurrencyJobTypes.has(handlerName)
      ? queue.setGlobalConcurrency(this.getJobConcurrency(handlerName))
      : queue.removeGlobalConcurrency()

    globalConcurrencyPromise.catch(err => logger.error('Cannot update global concurrency of job queue ' + handlerName, { err }))

    queue.removeDeprecatedPriorityKey()
      .catch(err => logger.error('Cannot remove bullmq deprecated priority keys of ' + handlerName, { err }))
  }

  private buildQueueEvent (handlerName: JobType) {
    const queueEventsOptions: QueueEventsOptions = {
      autorun: false,
      connection: Redis.getRedisClientOptions('QueueEvent', bullMQRedisOptions),
      prefix: this.jobRedisPrefix
    }

    const queueEvents = new QueueEvents(handlerName, queueEventsOptions)
    queueEvents.on('error', err => {
      logger.error('Error in job queue events %s.', handlerName, { err })
    })

    this.queueEvents[handlerName] = queueEvents
  }

  // ---------------------------------------------------------------------------

  // Stop processing jobs, but this process can still create jobs
  // Use force: true to not wait for active jobs to complete (they will be retried when detected as stalled)
  async closeWorkers (options: { force: boolean }) {
    await Promise.all(Object.values(this.workers).map(worker => worker.close(options.force)))
  }

  // Cannot create jobs anymore
  async closeQueues () {
    // Every job type has a queue and a queue event
    const promises = Object.keys(this.queues)
      .map(handlerName => {
        const queue: Queue = this.queues[handlerName]
        const queueEvent: QueueEvents = this.queueEvents[handlerName]

        return Promise.all([
          queue.close(),
          queueEvent.close()
        ])
      })

    await Promise.all(promises)

    await this.flowProducer?.close()
  }

  start () {
    const promises = Object.keys(this.queueEvents)
      .map(handlerName => {
        const worker: Worker = this.workers[handlerName]
        const queueEvent: QueueEvents = this.queueEvents[handlerName]

        return Promise.all([
          worker
            ? worker.run()
            : undefined,
          queueEvent.run()
        ])
      })

    this.started = true

    if (this.pausedBeforeStart) {
      this.pauseWorkers()
        .catch(err => logger.error('Cannot pause job queue.', { err }))
    }

    return Promise.all(promises)
  }

  // Other processes are notified asynchronously: they may still pick up a job just after this call
  async pause (options: { processRoles?: ProcessRole[] } = {}) {
    const { processRoles = PROCESS_ROLES } = options

    await RedisChannels.jobQueueState.publish({ action: 'pause', processRoles, senderId: currentProcessId })

    if (processRoles.includes(getProcessRole())) await this.pauseWorkers()
  }

  async resume (options: { processRoles?: ProcessRole[] } = {}) {
    const { processRoles = PROCESS_ROLES } = options

    await RedisChannels.jobQueueState.publish({ action: 'resume', processRoles, senderId: currentProcessId })

    if (processRoles.includes(getProcessRole())) await this.resumeWorkers()
  }

  // The job queue can be paused/resumed by any process of the platform
  async listenForStateChanges () {
    await RedisChannels.jobQueueState.subscribe(({ action, processRoles, senderId }) => {
      if (senderId === currentProcessId) return
      if (!processRoles.includes(getProcessRole())) return

      const promise = action === 'pause'
        ? this.pauseWorkers()
        : this.resumeWorkers()

      return promise
        .then(() => logger.info(`Job queue ${action === 'pause' ? 'paused' : 'resumed'} as requested by another process.`))
        .catch(err => logger.error(`Cannot ${action} job queue requested by another process.`, { err }))
    })
  }

  private async pauseWorkers () {
    if (!this.started) {
      this.pausedBeforeStart = true
      return
    }

    for (const handlerName of Object.keys(this.workers)) {
      const worker: Worker = this.workers[handlerName]

      await worker.pause()
    }
  }

  private async resumeWorkers () {
    // Resuming a worker that is not running would start it
    if (!this.started) {
      this.pausedBeforeStart = false
      return
    }

    for (const handlerName of Object.keys(this.workers)) {
      const worker: Worker = this.workers[handlerName]

      await worker.resume()
    }
  }

  // ---------------------------------------------------------------------------

  createJobAsync (options: CreateJobTypeAndPayload & CreateJobOptions): void {
    this.createJob(options)
      .catch(err => logger.error('Cannot create job.', { err, options }))
  }

  createJob (options: CreateJobTypeAndPayload & CreateJobOptions | undefined) {
    if (!options) return

    const queue: Queue = this.queues[options.type]
    if (queue === undefined) {
      logger.error('Unknown queue %s: cannot create job.', options.type)
      return
    }

    const jobOptions = this.buildJobOptions(
      options.type,
      pick(options, [ 'priority', 'delay', 'deduplicationId', 'deduplicationKeepLastIfActive' ])
    )

    return queue.add('job', options.payload, jobOptions)
  }

  createSequentialJobFlow (...jobs: ((CreateJobTypeAndPayload & CreateJobOptions) | undefined)[]) {
    let lastJob: FlowJob

    logger.debug('Creating jobs in local job queue', { jobs })

    for (const job of jobs) {
      if (!job) continue

      lastJob = {
        ...this.buildJobFlowOption(job),

        children: lastJob
          ? [ lastJob ]
          : []
      }
    }

    return this.flowProducer.add(lastJob)
  }

  createJobWithChildren (parent: CreateJobTypeAndPayload & CreateJobOptions, children: (CreateJobTypeAndPayload & CreateJobOptions)[]) {
    return this.flowProducer.add({
      ...this.buildJobFlowOption(parent),

      children: children.map(c => this.buildJobFlowOption(c))
    })
  }

  private buildJobFlowOption (job: CreateJobTypeAndPayload & CreateJobOptions): FlowJob {
    return {
      name: 'job',
      data: job.payload,
      queueName: job.type,
      opts: {
        failParentOnFailure: true,

        ...this.buildJobOptions(
          job.type,
          pick(job, [ 'priority', 'delay', 'failParentOnFailure', 'deduplicationId', 'deduplicationKeepLastIfActive' ])
        )
      }
    }
  }

  private buildJobOptions (type: JobType, options: CreateJobOptions = {}): JobsOptions {
    return {
      backoff: { delay: 60 * 1000, type: 'exponential' },
      attempts: JOB_ATTEMPTS[type],
      priority: options.priority,
      delay: options.delay,

      deduplication: options.deduplicationId
        ? {
          id: options.deduplicationId,
          keepLastIfActive: options.deduplicationKeepLastIfActive
        }
        : undefined,

      ...this.buildJobRemovalOptions(type)
    }
  }

  // ---------------------------------------------------------------------------

  async listForApi (options: {
    state?: JobState
    start: number
    count: number
    asc?: boolean
    jobType: JobType
  }): Promise<Job[]> {
    const { state, start, count, asc, jobType } = options

    const states = this.buildStateFilter(state)
    const filteredJobTypes = this.buildTypeFilter(jobType)

    let results: Job[] = []

    for (const jobType of filteredJobTypes) {
      const queue: Queue = this.queues[jobType]

      if (queue === undefined) {
        logger.error('Unknown queue %s to list jobs.', jobType)
        continue
      }

      const jobs = await queue.getJobs(states, 0, start + count, asc)

      results = results.concat(jobs)
    }

    results.sort((j1: any, j2: any) => {
      if (j1.timestamp < j2.timestamp) return -1
      else if (j1.timestamp === j2.timestamp) return 0

      return 1
    })

    if (asc === false) results.reverse()

    return results.slice(start, start + count)
  }

  async count (state: JobState, jobType?: JobType): Promise<number> {
    const states = this.buildStateFilter(state)
    const filteredJobTypes = this.buildTypeFilter(jobType)

    let total = 0

    for (const type of filteredJobTypes) {
      const queue = this.queues[type]
      if (queue === undefined) {
        logger.error('Unknown queue %s to count jobs.', type)
        continue
      }

      const counts = await queue.getJobCounts()

      for (const s of states) {
        total += counts[s] ?? 0
      }
    }

    return total
  }

  async getJob (jobType: JobType, jobId: string): Promise<Job> {
    const queue = this.queues[jobType]
    if (!queue) throw new Error(`Unknown queue ${jobType}`)

    return queue.getJob(jobId)
  }

  // Wait for the job pending with this deduplication id, if any
  // Rejects if the job fails or doesn't finish before the timeout
  async waitForDeduplicatedJob (options: {
    type: JobType
    deduplicationId: string
    timeoutMs: number
  }) {
    const { type, deduplicationId, timeoutMs } = options

    // The deduplication key is removed when its job finishes
    const jobId = await this.queues[type].getDeduplicationJobId(deduplicationId)
    if (!jobId) return

    const job = await this.getJob(type, jobId)
    if (!job) return

    await job.waitUntilFinished(this.queueEvents[type], timeoutMs)
  }

  async canCancelJob (jobType: JobType, job: Job) {
    if (!cancelableJobTypes.includes(jobType)) return false

    const isActive = await job.isActive()

    return isActive
  }

  // The job may be processed by another process: ask every process to cancel it
  async cancelJob (jobType: JobType, job: Job) {
    logger.info('Cancelling job %s in queue %s.', job.id, job.queueName)

    // First, so the job is cancelled if this process runs it, even if Redis fails
    this.cancelLocalJob(jobType, job.id)

    await RedisChannels.jobCancel.publish({ jobType, jobId: job.id, senderId: currentProcessId })
  }

  // Cancel the matching jobs that are running, and remove the ones that are not started yet
  // The error handler is not called for the removed jobs, that are returned by this function
  async removeOrCancelJobs (jobType: JobType, filter: (job: Job) => boolean) {
    const jobs: Job[] = await this.queues[jobType].getJobs([ 'active', 'waiting', 'prioritized', 'delayed' ])
    const removedJobs: Job[] = []

    for (const job of jobs) {
      // Could have been removed from Redis since we listed it
      if (!job || !filter(job)) continue

      try {
        await job.remove()
        removedJobs.push(job)
      } catch (err) {
        logger.debug('Cannot remove job %s of queue %s, cancel it.', job.id, jobType, { err })

        await this.cancelJob(jobType, job)
      }
    }

    return removedJobs
  }

  async listenForJobCancels () {
    await RedisChannels.jobCancel.subscribe(({ jobType, jobId, senderId }) => {
      if (senderId === currentProcessId) return

      this.cancelLocalJob(jobType, jobId)
    })
  }

  private cancelLocalJob (jobType: JobType, jobId: string) {
    // This process does not run this kind of job
    const worker = this.workers[jobType]
    if (!worker) return

    if (worker.cancelJob(jobId, 'Job cancelled by admin')) {
      logger.info('Job %s in queue %s cancelled.', jobId, jobType)
    }
  }

  private buildStateFilter (state?: JobState) {
    if (!state) return Array.from(allJobStates)

    const states = [ state ]

    // Include parent and prioritized if filtering on waiting
    if (state === 'waiting') {
      states.push('waiting-children')
      states.push('prioritized')
    }

    return states
  }

  private buildTypeFilter (jobType?: JobType) {
    if (!jobType) return jobTypes

    return jobTypes.filter(t => t === jobType)
  }

  async getStats () {
    const promises = jobTypes.map(async t => ({ jobType: t, counts: await this.queues[t].getJobCounts() }))

    return Promise.all(promises)
  }

  // ---------------------------------------------------------------------------

  private addRepeatableJobs () {
    this.pruneRepeatableJobs(this.queues['videos-stats'], 'videos-stats')
      .then(() =>
        this.queues['videos-stats'].upsertJobScheduler(
          'videos-stats',
          REPEAT_JOBS['videos-stats'],
          { opts: this.buildJobRemovalOptions('videos-stats') }
        )
      ).catch(err => logger.error('Cannot add repeatable job.', { err }))

    if (CONFIG.FEDERATION.VIDEOS.CLEANUP_REMOTE_INTERACTIONS) {
      this.pruneRepeatableJobs(this.queues['activitypub-cleaner'], 'activitypub-cleaner')
        .then(() =>
          this.queues['activitypub-cleaner'].upsertJobScheduler(
            'activitypub-cleaner',
            REPEAT_JOBS['activitypub-cleaner'],
            { opts: this.buildJobRemovalOptions('activitypub-cleaner') }
          )
        ).catch(err => logger.error('Cannot add repeatable job.', { err }))
    } else {
      // Remove everything: it may have been added by a previous run where the config flag was enabled,
      // either as a job scheduler or (before this fix) as a legacy repeatable job
      this.pruneRepeatableJobs(this.queues['activitypub-cleaner'])
        .catch(err => logger.error('Cannot remove repeatable job.', { err }))
    }
  }

  // Removes repeatable jobs (job schedulers and legacy repeatable jobs added by older PeerTube versions)
  private async pruneRepeatableJobs (queue: Queue, keepSchedulerId?: string) {
    const jobSchedulers = await queue.getJobSchedulers()

    for (const jobScheduler of jobSchedulers) {
      if (jobScheduler.key === keepSchedulerId) continue

      await queue.removeJobScheduler(jobScheduler.key)
        .catch(err => logger.error('Cannot remove stale repeatable job.', { err, key: jobScheduler.key }))
    }
  }

  private getJobConcurrency (jobType: JobType) {
    if (jobType === 'video-transcoding') return CONFIG.TRANSCODING.CONCURRENCY
    if (jobType === 'video-import') return CONFIG.IMPORT.VIDEOS.CONCURRENCY

    return JOB_CONCURRENCY[jobType]
  }

  private buildJobRemovalOptions (queueName: string) {
    return {
      removeOnComplete: {
        // Wants seconds
        age: (JOB_REMOVAL_OPTIONS.SUCCESS[queueName] || JOB_REMOVAL_OPTIONS.SUCCESS.DEFAULT) / 1000,

        count: JOB_REMOVAL_OPTIONS.COUNT
      },
      removeOnFail: {
        // Wants seconds
        age: (JOB_REMOVAL_OPTIONS.FAILURE[queueName] || JOB_REMOVAL_OPTIONS.FAILURE.DEFAULT) / 1000,

        count: JOB_REMOVAL_OPTIONS.COUNT
      }
    }
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}

// ---------------------------------------------------------------------------

export {
  JobQueue,
  jobTypes
}
