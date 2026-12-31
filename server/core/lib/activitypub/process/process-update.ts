import { arrayify } from '@peertube/peertube-core-utils'
import {
  ActivityPubActor,
  ActivityUpdate,
  ActivityUpdateObject,
  CacheFileObject,
  PlayerSettingsObject,
  PlaylistObject,
  VideoObject
} from '@peertube/peertube-models'
import { isActorTypeValid } from '@server/helpers/custom-validators/activitypub/actor.js'
import { loadVideoByUrl } from '@server/lib/model-loaders/index.js'
import { isRedundancyAccepted } from '@server/lib/redundancy.js'
import { isCacheFileObjectValid } from '../../../helpers/custom-validators/activitypub/cache-file.js'
import { isVideoStatisticsObjectValid } from '../../../helpers/custom-validators/activitypub/video-statistics.js'
import { sanitizeAndCheckVideoTorrentObject } from '../../../helpers/custom-validators/activitypub/videos.js'
import { retryTransactionWrapper, runTransaction } from '../../../helpers/database-utils.js'
import { createLogger } from '../../../helpers/logger.js'
import { ActorModel } from '../../../models/actor/actor.js'
import { APProcessorOptions } from '../../../types/activitypub-processor.model.js'
import { MActorFull, MActorSignature } from '../../../types/models/index.js'
import { fetchAPObjectIfNeeded, getAPId } from '../activity.js'
import { getOrCreateAPActor } from '../actors/get.js'
import { APActorUpdater } from '../actors/updater.js'
import { runWithAPObjectLock } from '../ap-object-lock.js'
import { createOrUpdateCacheFile } from '../cache-file.js'
import { upsertAPPlayerSettings } from '../player-settings.js'
import { createOrUpdateVideoPlaylist } from '../playlists/index.js'
import { forwardVideoRelatedActivity } from '../send/shared/send-utils.js'
import { checkUrlsSameHost, isLocalUrl } from '../url.js'
import { APVideoUpdater, canVideoBeFederated, getOrCreateAPVideo, maybeGetOrCreateAPVideo } from '../videos/index.js'
import { processUpdateVideoStatistics } from './process-update-video-statistics.js'

const logger = createLogger()

async function processUpdateActivity (options: APProcessorOptions<ActivityUpdate<ActivityUpdateObject>>) {
  const { activity, byActor } = options

  const object = await fetchAPObjectIfNeeded(activity.object)

  if (isVideoStatisticsObjectValid(object)) {
    return processUpdateVideoStatistics({ activityId: activity.id, object, byActor })
  }

  const objectType = object.type

  if (objectType === 'Video') {
    return retryTransactionWrapper(() => processUpdateVideo(byActor, activity as ActivityUpdate<VideoObject | string>))
  }

  if (isActorTypeValid(objectType)) {
    // An actor can only update itself: the object id must be the actor that signed the activity
    const actorObjectId = getAPId(object as ActivityPubActor)
    if (actorObjectId !== byActor.url) {
      logger.error(`Actor ${byActor.url} cannot update the actor ${actorObjectId}.`, { actorObjectId, byActor: byActor.url })
      return undefined
    }

    return runWithAPObjectLock(byActor.url, async () => {
      // We need more attributes, loaded in the lock to update the latest state
      const byActorFull = await ActorModel.loadByUrlAndPopulateAccountAndChannel(byActor.url)
      return retryTransactionWrapper(() => processUpdateActor(byActorFull, object as ActivityPubActor))
    })
  }

  if (objectType === 'CacheFile') {
    // We need more attributes
    const byActorFull = await ActorModel.loadByUrlAndPopulateAccountAndChannel(byActor.url)

    return runWithAPObjectLock(getAPId(object), () => {
      return retryTransactionWrapper(() =>
        processUpdateCacheFile(byActorFull, activity as ActivityUpdate<CacheFileObject | string>, object)
      )
    })
  }

  if (objectType === 'Playlist') {
    return retryTransactionWrapper(() => processUpdatePlaylist(byActor, activity as ActivityUpdate<PlaylistObject | string>, object))
  }

  if (objectType === 'PlayerSettings') {
    return retryTransactionWrapper(() => processUpdatePlayerSettings(byActor, object))
  }

  return undefined
}

// ---------------------------------------------------------------------------

export {
  processUpdateActivity
}

// ---------------------------------------------------------------------------

async function processUpdateVideo (byActor: MActorSignature, activity: ActivityUpdate<VideoObject | string>) {
  const videoObject = activity.object as VideoObject

  // Federation must never update a video we own
  if (isLocalUrl(videoObject.id)) {
    logger.warn('Video sent by update is a local video.', { videoObject, byActor })
    return undefined
  }

  if (!checkUrlsSameHost(byActor.url, videoObject.id)) {
    logger.warn('Video sent by update is not from the same host as the actor.', { videoObject, byActor })
    return undefined
  }

  if (sanitizeAndCheckVideoTorrentObject(videoObject) === false) {
    logger.debug('Video sent by update is not valid.', { videoObject })
    return undefined
  }

  // Only check the video exists: the full video is loaded in the lock
  const { created } = await getOrCreateAPVideo({
    videoObject: videoObject.id,
    allowRefresh: false,
    fetchType: 'unsafe-immutable-only'
  })
  // We did not have this video, it has been created so no need to update
  if (created) return

  return runWithAPObjectLock(videoObject.id, async () => {
    // Reload the video in the lock, so we compare with and update its latest state
    const video = await loadVideoByUrl(videoObject.id, 'full')
    if (!video) return undefined

    const updater = new APVideoUpdater(videoObject, video, byActor.url)
    return updater.update({ overrideTo: arrayify(activity.to) })
  })
}

async function processUpdateCacheFile (
  byActor: MActorSignature,
  activity: ActivityUpdate<CacheFileObject | string>,
  cacheFileObject: CacheFileObject
) {
  if (await isRedundancyAccepted(activity, byActor) !== true) return

  if (!isCacheFileObjectValid(cacheFileObject)) {
    logger.debug('Cache file object sent by update is not valid.', { cacheFileObject })
    return undefined
  }

  const { video } = await getOrCreateAPVideo({ videoObject: cacheFileObject.object })

  if (video.isLocal() && !canVideoBeFederated(video)) {
    logger.warn(`Do not process update cache file on video ${activity.object} that cannot be federated`)
    return
  }

  const redundancy = await runTransaction(t => {
    return createOrUpdateCacheFile(cacheFileObject, video, byActor, t)
  })

  if (redundancy && video.isLocal()) {
    // Don't resend the activity to the sender
    const exceptions = [ byActor ]

    await forwardVideoRelatedActivity({ activity, transaction: undefined, followersException: exceptions, video, parallelizable: false })
  }
}

async function processUpdateActor (actor: MActorFull, actorObject: ActivityPubActor) {
  logger.debug(`Updating remote account "${actorObject.id}".`)

  const updater = new APActorUpdater(actorObject, actor)
  return updater.update()
}

async function processUpdatePlaylist (
  byActor: MActorSignature,
  activity: ActivityUpdate<PlaylistObject | string>,
  playlistObject: PlaylistObject
) {
  const byAccount = byActor.Account
  if (!byAccount) throw new Error('Cannot update video playlist with the non account actor ' + byActor.url)

  await createOrUpdateVideoPlaylist({ playlistObject, contextUrl: byActor.url, to: arrayify(activity.to) })
}

async function processUpdatePlayerSettings (
  byActor: MActorSignature,
  settingsObject: PlayerSettingsObject
) {
  let actor: MActorFull

  const { video } = await maybeGetOrCreateAPVideo({ videoObject: settingsObject.object })

  if (!video) {
    try {
      actor = await getOrCreateAPActor(settingsObject.object, 'all')
    } catch {
      actor = undefined
    }
  }

  if (!video && !actor?.VideoChannel) {
    logger.warn(`Do not process update player settings on unknown video/channel`)
    return
  }

  await upsertAPPlayerSettings({
    settingsObject,
    contextUrl: byActor.url,
    video,
    channel: actor
      ? Object.assign(actor.VideoChannel, { Actor: actor })
      : undefined
  })
}
