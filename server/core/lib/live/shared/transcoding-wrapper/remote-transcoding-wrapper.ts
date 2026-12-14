import { createLogger } from '@server/helpers/logger.js'
import { VIDEO_LIVE } from '@server/initializers/constants.js'
import { LiveRTMPHLSTranscodingJobHandler, runnerJobCanBeCancelled } from '@server/lib/runners/index.js'
import { RunnerJobModel } from '@server/models/runner/runner-job.js'
import { MRunnerJob } from '@server/types/models/runners/index.js'
import { AbstractTranscodingWrapper } from './abstract-transcoding-wrapper.js'

const logger = createLogger('live', 'transcoding', 'runner')

export class RemoteTranscodingWrapper extends AbstractTranscodingWrapper {
  private aborted = false

  private runnerJob: MRunnerJob

  private flushTimeout: NodeJS.Timeout

  async run () {
    this.runnerJob = await new LiveRTMPHLSTranscodingJobHandler().create({
      rtmpUrl: this.inputPublicUrl,
      sessionId: this.sessionId,
      toTranscode: this.toTranscode,
      video: this.videoLive.Video,
      outputDirectory: this.outDirectory,
      playlist: this.streamingPlaylist,
      segmentListSize: this.segmentListSize,
      segmentDuration: this.segmentDuration
    })

    // abort() may have been called while we were creating the job
    if (this.aborted) {
      logger.debug('Cancelling remote live transcoding job of %s aborted before a runner processed it.', this.videoUUID)

      await this.cancelRunnerJob()
    }
  }

  abort () {
    if (this.aborted) return
    this.aborted = true

    logger.debug('Waiting for the remote runner of %s to flush its last chunks.', this.videoUUID)

    // The runner uploads its chunks with HTTP requests that the API writes in our output directory, independently of this wrapper
    // Add a delay to flush its last chunks before listeners consider the directory is not written anymore
    this.flushTimeout = setTimeout(() => {
      // Emit first: listeners end the live session, so cancelling the runner job doesn't stop it a second time with an error
      this.emit('end')

      // The next session of a permanent live uses the same directory: the runner of this session must not write in it anymore
      // A cancelled job can't send updates, and the runner stops processing it
      // It also prevents a runner from processing a job that is still pending
      this.cancelRunnerJob()
        .catch(err => logger.error('Cannot cancel remote live transcoding job of %s.', this.videoUUID, { err }))
    }, VIDEO_LIVE.REMOTE_RUNNER_FLUSH_DELAY)
  }

  destroy () {
    clearTimeout(this.flushTimeout)
  }

  private async cancelRunnerJob () {
    if (!this.runnerJob) return

    try {
      // Reload it: the runner may have ended it, or an admin cancelled it
      const runnerJob = await RunnerJobModel.loadWithRunner(this.runnerJob.uuid)
      if (!runnerJob || runnerJobCanBeCancelled(runnerJob) !== true) return

      logger.info('Cancelling remote live transcoding job %s of ended live %s.', runnerJob.uuid, this.videoUUID)

      await new LiveRTMPHLSTranscodingJobHandler().cancel({ runnerJob })
    } catch (err) {
      logger.error('Cannot cancel remote live transcoding job of %s.', this.videoUUID, { err })
    }
  }
}
