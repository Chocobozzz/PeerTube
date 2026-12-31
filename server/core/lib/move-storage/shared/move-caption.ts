import { FileStorageType } from '@peertube/peertube-models'
import { createLogger } from '@server/helpers/logger.js'
import { scheduleVideoFederation } from '@server/lib/activitypub/videos/federate.js'
import { VideoPathManager } from '@server/lib/video-path-manager.js'
import { VideoCaptionModel } from '@server/models/video/video-caption.js'
import { VideoModel } from '@server/models/video/video.js'
import { VideoStreamingPlaylistModel } from '@server/models/video/video-streaming-playlist.js'
import { moveCaptionFiles } from './move-video.js'

const logger = createLogger()

export async function moveCaptionToStorage (options: {
  captionId: number

  targetStorage: FileStorageType
}) {
  const { captionId, targetStorage } = options

  const caption = await VideoCaptionModel.load(captionId)
  const video = caption
    ? await VideoModel.load(caption.videoId)
    : undefined

  if (!video) {
    logger.info(`Can't process caption ${captionId}, caption does not exist anymore.`)
    return
  }

  await logger.withContext([ video.uuid ], async () => {
    const fileMutexReleaser = await VideoPathManager.Instance.lockFiles(video.uuid)

    const hls = await VideoStreamingPlaylistModel.loadHLSByVideoWithVideo(caption.videoId)

    try {
      await moveCaptionFiles([ caption ], hls, targetStorage)

      scheduleVideoFederation({ video })
    } finally {
      fileMutexReleaser()
    }
  })
}
