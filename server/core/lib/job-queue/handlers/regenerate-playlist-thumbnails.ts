import { RegeneratePlaylistThumbnailsPayload } from '@peertube/peertube-models'
import { createLogger } from '@server/helpers/logger.js'
import { regeneratePlaylistThumbnailsOfVideo } from '@server/lib/video-playlist.js'
import { Job } from 'bullmq'

const logger = createLogger('job-queue')

// A video became visible or hidden: update the automatic thumbnail of the local playlists that depend on it
export async function processRegeneratePlaylistThumbnails (job: Job): Promise<void> {
  const payload = job.data as RegeneratePlaylistThumbnailsPayload

  logger.info('Processing regenerate playlist thumbnails in job %s.', job.id, { payload })

  await regeneratePlaylistThumbnailsOfVideo({ id: payload.videoId })
}
