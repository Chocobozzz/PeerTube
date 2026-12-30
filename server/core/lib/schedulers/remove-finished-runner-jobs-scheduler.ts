import { createLogger } from '../../helpers/logger.js'
import { CONFIG } from '../../initializers/config.js'
import { SCHEDULER_INTERVALS_MS } from '../../initializers/constants.js'
import { RunnerJobModel } from '../../models/runner/runner-job.js'
import { AbstractScheduler } from './abstract-scheduler.js'

const logger = createLogger('schedulers')

export class RemoveFinishedRunnerJobsScheduler extends AbstractScheduler {
  private static instance: AbstractScheduler

  protected schedulerIntervalMs = SCHEDULER_INTERVALS_MS.REMOVE_FINISHED_RUNNER_JOBS

  private constructor () {
    super({ randomRunOnEnable: true })
  }

  protected internalExecute () {
    if (CONFIG.REMOTE_RUNNERS.FINISHED_JOBS.MAX_AGE === -1) return

    logger.info('Removing old finished runner jobs.')

    const now = new Date()
    const beforeDate = new Date(now.getTime() - CONFIG.REMOTE_RUNNERS.FINISHED_JOBS.MAX_AGE).toISOString()

    return RunnerJobModel.removeFinishedJobs(beforeDate)
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}
