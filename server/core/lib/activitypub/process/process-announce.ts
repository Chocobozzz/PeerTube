import { ActivityAnnounce } from '@peertube/peertube-models'
import { getAPId } from '@server/lib/activitypub/activity.js'
import { retryTransactionWrapper, runTransaction } from '../../../helpers/database-utils.js'
import { createLogger } from '../../../helpers/logger.js'
import { VideoShareModel } from '../../../models/video/video-share.js'
import { APProcessorOptions } from '../../../types/activitypub-processor.model.js'
import { MActorSignature } from '../../../types/models/index.js'
import { Notifier } from '../../notifier/index.js'
import { runWithAPObjectLock } from '../ap-object-lock.js'
import { forwardVideoRelatedActivity } from '../send/shared/send-utils.js'
import { checkUrlsSameHost } from '../url.js'
import { canVideoBeFederated, maybeGetOrCreateAPVideo } from '../videos/index.js'

const logger = createLogger()

async function processAnnounceActivity (options: APProcessorOptions<ActivityAnnounce>) {
  const { activity, byActor: actorAnnouncer } = options
  // Only notify if it is not from a fetcher job
  const notify = options.fromFetch !== true

  // Announces by accounts are not supported
  if (actorAnnouncer.type !== 'Application' && actorAnnouncer.type !== 'Group') return

  return processVideoShare(actorAnnouncer, activity, notify)
}

// ---------------------------------------------------------------------------

export {
  processAnnounceActivity
}

// ---------------------------------------------------------------------------

async function processVideoShare (actorAnnouncer: MActorSignature, activity: ActivityAnnounce, notify: boolean) {
  const objectUri = getAPId(activity.object)

  // The share is identified by the announce URL, so don't let an actor use (and so squat) the announce URL of another host
  if (checkUrlsSameHost(activity.id, actorAnnouncer.url) !== true) {
    logger.warn('Ignoring announce %s that has not the same host than actor %s.', activity.id, actorAnnouncer.url)
    return
  }

  const { video, created: videoCreated } = await maybeGetOrCreateAPVideo({ videoObject: objectUri })
  if (!video) return

  // Private, unlisted (if not federated) or blacklisted local videos are not known by remote instances
  if (video.isLocal() && !canVideoBeFederated(video)) {
    logger.debug('Ignoring announce %s of local video %s that cannot be federated.', activity.id, video.url)
    return
  }

  await runWithAPObjectLock('share-' + actorAnnouncer.url + '-' + video.url, () => {
    return retryTransactionWrapper(() => {
      return runTransaction(async t => {
        const existingShare = await VideoShareModel.load(actorAnnouncer.id, video.id, t)
        if (existingShare && existingShare.url !== activity.id) {
          logger.debug('Ignoring announce %s: actor %s already shared video %s.', activity.id, actorAnnouncer.url, video.url)
          return
        }

        // Add share entry

        const share = {
          actorId: actorAnnouncer.id,
          videoId: video.id,
          url: activity.id
        }

        const [ , created ] = await VideoShareModel.findOrCreate({
          where: {
            url: activity.id
          },
          defaults: share,
          transaction: t
        })

        if (video.isLocal() && created === true) {
          // Don't resend the activity to the sender
          const exceptions = [ actorAnnouncer ]

          await forwardVideoRelatedActivity({ activity, transaction: t, followersException: exceptions, video, parallelizable: false })
        }
      })
    })
  })

  if (videoCreated && notify) Notifier.Instance.notifyOnNewVideoOrLiveIfNeeded(video)
}
