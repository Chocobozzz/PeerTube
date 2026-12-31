import { VideoAudioTrackTranscodingPayload } from '@peertube/peertube-models'
import { onLocalAudioTrackTranscodingFailure, transcodeLocalAudioTrack } from '@server/lib/video-audio-tracks.js'
import { Job } from 'bullmq'
import { createLogger } from '../../../helpers/logger.js'
import { buildPromiseForAbortSignal } from './shared/job-helpers.js'

const logger = createLogger('transcoding', 'audio-track')

export async function processVideoAudioTrackTranscoding (job: Job, abortSignal: AbortSignal) {
  const abortPromise = buildPromiseForAbortSignal(abortSignal)

  const run = () => {
    const payload = job.data as VideoAudioTrackTranscodingPayload

    return logger.withContext([ payload.videoUUID ], async () => {
      logger.info('Processing audio track transcoding job %s.', job.id)

      await transcodeLocalAudioTrack({ payload, job, abortSignal })
    })
  }

  return Promise.race([ run(), abortPromise ])
}

export async function onVideoAudioTrackTranscodingFailure (job: Job) {
  await onLocalAudioTrackTranscodingFailure(job.data as VideoAudioTrackTranscodingPayload)
}
