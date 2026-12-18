import { RunnerJobState } from '@peertube/peertube-models'
import { CONFIG } from '@server/initializers/config.js'
import { RunnerJobModel } from '@server/models/runner/runner-job.js'
import { createLogger } from '../../helpers/logger.js'
import { RUNNER_JOBS, SCHEDULER_INTERVALS_MS } from '../../initializers/constants.js'
import { getRunnerJobHandlerClass } from '../runners/index.js'
import { AbstractScheduler } from './abstract-scheduler.js'

const logger = createLogger('schedulers', 'runner')

export class RunnerJobWatchDogScheduler extends AbstractScheduler {
  private static instance: AbstractScheduler

  protected schedulerIntervalMs = SCHEDULER_INTERVALS_MS.RUNNER_JOB_WATCH_DOG

  private constructor () {
    super({ randomRunOnEnable: false })
  }

  protected async internalExecute () {
    const vodStalledJobs = await RunnerJobModel.listStalledJobs({
      staleTimeMS: CONFIG.REMOTE_RUNNERS.STALLED_JOBS.VOD,
      types: [ 'vod-audio-merge-transcoding', 'vod-hls-transcoding', 'vod-web-video-transcoding' ]
    })

    const liveStalledJobs = await RunnerJobModel.listStalledJobs({
      staleTimeMS: CONFIG.REMOTE_RUNNERS.STALLED_JOBS.LIVE,
      types: [ 'live-rtmp-hls-transcoding' ]
    })

    const transcriptionStalledJobs = await RunnerJobModel.listStalledJobs({
      staleTimeMS: CONFIG.REMOTE_RUNNERS.STALLED_JOBS.TRANSCRIPTION,
      types: [ 'video-transcription' ]
    })

    const studioStalledJobs = await RunnerJobModel.listStalledJobs({
      staleTimeMS: CONFIG.REMOTE_RUNNERS.STALLED_JOBS.STUDIO,
      types: [ 'video-studio-transcoding' ]
    })

    for (const stalled of [ ...vodStalledJobs, ...liveStalledJobs, ...transcriptionStalledJobs, ...studioStalledJobs ]) {
      await logger.withContext([ stalled.uuid, stalled.type ], async () => {
        const Handler = getRunnerJobHandlerClass(stalled)

        // A stall counts as a failure: resetting without counting lets a job that always stalls be requeued forever
        stalled.failures += 1

        if (stalled.failures >= RUNNER_JOBS.MAX_FAILURES) {
          logger.warn('Error stalled runner job %s (%s) after %d failures', stalled.uuid, stalled.type, stalled.failures)

          await new Handler().error({ runnerJob: stalled, message: 'Stalled runner job' })
        } else {
          logger.info('Abort stalled runner job %s (%s)', stalled.uuid, stalled.type)

          await new Handler().abort({
            runnerJob: stalled,
            abortNotSupportedErrorMessage: 'Stalled runner job'
          })
        }
      })
    }

    const stalledCompletingJobs = await RunnerJobModel.listStalledJobs({
      staleTimeMS: RUNNER_JOBS.STALLED_COMPLETING_JOB_MS,
      state: RunnerJobState.COMPLETING
    })

    for (const stalled of stalledCompletingJobs) {
      await logger.withContext([ stalled.uuid, stalled.type ], async () => {
        logger.warn('Error runner job %s (%s) stalled in completing state', stalled.uuid, stalled.type)

        const Handler = getRunnerJobHandlerClass(stalled)

        stalled.failures += 1
        await new Handler().error({ runnerJob: stalled, message: 'Job completion was lost' })
      })
    }
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}
