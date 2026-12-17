import { FileStorageType } from '@peertube/peertube-models'
import { createLogger } from '@server/helpers/logger.js'
import { scheduleVideoFederation } from '@server/lib/activitypub/videos/federate.js'
import { VideoPathManager } from '@server/lib/video-path-manager.js'
import { ThumbnailModel } from '@server/models/video/thumbnail.js'
import { VideoModel } from '@server/models/video/video.js'
import { moveCommonFile } from './move-common-file.js'

const logger = createLogger()

// Moves only the local thumbnails of a video: the video files, captions, torrents and storyboard stay where they are
export async function moveVideoThumbnailsToStorage (options: {
  videoId: number
  targetStorage: FileStorageType
}) {
  const { videoId, targetStorage } = options

  const video = await VideoModel.load(videoId)

  if (!video) {
    logger.info(`Can't process thumbnails of video ${videoId}, video does not exist anymore.`)
    return
  }

  if (video.remote) {
    logger.info(`Can't process thumbnails of video ${video.uuid}, video is remote.`)
    return
  }

  // Same lock as the full video move, so both cannot move the same thumbnail at once
  const fileMutexReleaser = await VideoPathManager.Instance.lockFiles(video.uuid)

  try {
    const thumbnails = await ThumbnailModel.listOf({ videoId: video.id })

    let moved = false

    for (const thumbnail of thumbnails) {
      if (!thumbnail.isLocal() || thumbnail.storage === targetStorage) continue

      if (await moveCommonFile({ type: 'thumbnails', filename: thumbnail.filename, fsPath: thumbnail.getFSPath(), targetStorage })) {
        moved = true
      }
    }

    if (!moved) return

    // The thumbnail URLs changed, so the video must be federated again
    scheduleVideoFederation({ video })
  } finally {
    fileMutexReleaser()
  }
}
