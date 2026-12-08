import { AutomaticTagsModeration, VideoAutomaticTagsTrigger } from '@peertube/peertube-models'
import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { scheduleVideoFederation } from '@server/lib/activitypub/videos/federate.js'
import { autoBlacklistVideoByAutoTagPolicyIfNeeded, resolvePendingAutoTagBlacklist } from '@server/lib/video-blacklist.js'
import { UserModel } from '@server/models/user/user.js'
import { VideoModel } from '@server/models/video/video.js'
import { buildAndSaveVideoAutomaticTags } from './automatic-tags.js'

const logger = createLogger('automatic-tags')

// Run it under `runUnderObjectAutomaticTagsLock`
// Never run inside a transaction: plugin auto taggers can be slow
export async function buildVideoAutomaticTagsAndModerate (options: {
  videoId: number
  moderation: AutomaticTagsModeration
  trigger: VideoAutomaticTagsTrigger
  federate?: boolean // default false
}) {
  const { videoId, moderation, trigger, federate = false } = options

  // Auto taggers only need the id/name/description: plugins load/analyze anything else (files included) themselves
  const video = await VideoModel.load(videoId)
  if (!video) {
    logger.info('Do not build automatic tags of video %d that does not exist anymore.', videoId)
    return
  }

  const automaticTagsByAccount = await buildAndSaveVideoAutomaticTags({ video, trigger })

  if (moderation === 'none') {
    if (federate === true) scheduleVideoFederation({ video })
    return
  }

  await retryTransactionWrapper(() =>
    runTransaction(async t => {
      const videoReloaded = await VideoModel.loadWithRights(videoId, t)
      if (!videoReloaded) return

      if (moderation === 'apply') {
        const user = await UserModel.loadByAccountId(videoReloaded.VideoChannel.accountId, t)

        await autoBlacklistVideoByAutoTagPolicyIfNeeded({ video: videoReloaded, user, automaticTagsByAccount, transaction: t })
      } else {
        await resolvePendingAutoTagBlacklist({ video: videoReloaded, automaticTagsByAccount, transaction: t })
      }

      // The federation job won't federate the video if it has been blocked
      if (federate === true) scheduleVideoFederation({ video: videoReloaded, transaction: t })
    })
  )
}
