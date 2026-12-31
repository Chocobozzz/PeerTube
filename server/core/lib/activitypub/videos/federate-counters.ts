import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { ACTIVITY_PUB } from '@server/initializers/constants.js'
import { VideoModel } from '@server/models/video/video.js'
import { buildUpdateVideoCounters } from '../send/send-update.js'
import { ActivityBatch } from '../send/shared/activity-batch.js'
import { broadcastBatch } from '../send/shared/broadcast.js'
import { VideoStatisticsSender } from '../send/video-statistics-sender.js'
import { isSharedByServer } from '../share.js'
import { canVideoBeFederated, scheduleVideoFederation } from './federate.js'

const logger = createLogger()

export async function federateVideosCounters (videoUUIDs: string[]) {
  if (ACTIVITY_PUB.SEND_VIDEO_STATISTICS) return sendVideosTotals(videoUUIDs)

  // Quickly send updates after building them: instances < 9.0 don't ignore an outdated update of a video that has just been edited
  const size = ACTIVITY_PUB.BATCH.VIDEO_UPDATES

  for (let i = 0; i < videoUUIDs.length; i += size) {
    const batch = new ActivityBatch()

    for (const videoUUID of videoUUIDs.slice(i, i + size)) {
      try {
        await logger.withContext([ videoUUID ], async () => {
          const update = await retryTransactionWrapper(() => buildUpdate(videoUUID))

          if (update) batch.add(update)
        })
      } catch (err) {
        logger.error('Cannot federate counters of video %s.', videoUUID, { err })
      }
    }

    // Not parallelizable, to keep the order with the other updates of the videos
    await broadcastBatch({ batch })
  }
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function sendVideosTotals (videoUUIDs: string[]) {
  for (const videoUUID of videoUUIDs) {
    try {
      const video = await VideoModel.loadWithBlacklist(videoUUID)
      if (!video?.isLocal() || !canVideoBeFederated(video)) continue

      if (await isSharedByServer({ video, transaction: undefined })) {
        VideoStatisticsSender.Instance.addTotals(video)
      } else {
        // Remote instances don't know this video yet
        scheduleVideoFederation({ video })
      }
    } catch (err) {
      logger.error('Cannot federate counters of video %s.', videoUUID, { err })
    }
  }

  await VideoStatisticsSender.Instance.flush()
}

function buildUpdate (videoUUID: string) {
  return runTransaction(async t => {
    const video = await VideoModel.loadAP(videoUUID, t)
    if (!video?.isLocal() || !canVideoBeFederated(video)) return undefined

    // Remote instances don't know this video yet
    if (!await isSharedByServer({ video, transaction: t })) {
      scheduleVideoFederation({ video, transaction: t })

      return undefined
    }

    return buildUpdateVideoCounters(video, t)
  })
}
