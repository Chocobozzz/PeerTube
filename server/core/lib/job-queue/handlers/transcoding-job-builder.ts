import { TranscodingJobBuilderPayload, VideoFileStream } from '@peertube/peertube-models'
import { createOptimizeOrMergeAudioJobs } from '@server/lib/transcoding/create-transcoding-job.js'
import { UserModel } from '@server/models/user/user.js'
import { VideoJobInfoModel } from '@server/models/video/video-job-info.js'
import { VideoModel } from '@server/models/video/video.js'
import { Job } from 'bullmq'
import { createLogger } from '../../../helpers/logger.js'
import { JobQueue } from '../job-queue.js'

const logger = createLogger()

/**
 * Create transcoding jobs.
 * They are not created directly so we can keep parent/children relationships using bullmq features
 * while having the ability to use remote runner jobs that are not part of bullmq
 */

async function processTranscodingJobBuilder (job: Job) {
  const payload = job.data as TranscodingJobBuilderPayload

  logger.info('Processing transcoding job builder in job %s.', job.id)

  try {
    await createJobs(payload)
  } finally {
    // After having counted the next jobs, so the video is always considered as being transcoded
    if (payload.releaseParentPendingTranscode === true) {
      await VideoJobInfoModel.decrease(payload.videoUUID, 'pendingTranscode')
    }
  }
}

// ---------------------------------------------------------------------------

export {
  processTranscodingJobBuilder
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function createJobs (payload: TranscodingJobBuilderPayload) {
  if (payload.optimizeJob) {
    const video = await VideoModel.loadFull(payload.videoUUID)
    const user = await UserModel.loadByVideoId(video.id)
    const videoFile = video.getMaxQualityFile(VideoFileStream.VIDEO) || video.getMaxQualityFile(VideoFileStream.AUDIO)

    await createOptimizeOrMergeAudioJobs({
      video,
      videoFile,
      user
    })
  }

  for (const job of (payload.jobs || [])) {
    await JobQueue.Instance.createJob(job)

    await VideoJobInfoModel.increaseOrCreate(payload.videoUUID, 'pendingTranscode')
  }

  for (const sequentialJobs of (payload.sequentialJobs || [])) {
    await JobQueue.Instance.createSequentialJobFlow(...sequentialJobs)

    await VideoJobInfoModel.increaseOrCreate(payload.videoUUID, 'pendingTranscode', sequentialJobs.filter(s => !!s).length)
  }
}
