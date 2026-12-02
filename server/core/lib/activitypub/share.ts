import { promiseMap } from '@peertube/peertube-core-utils'
import { HttpStatusCode } from '@peertube/peertube-models'
import { getServerActor } from '@server/models/application/application.js'
import { Transaction } from 'sequelize'
import { createLogger } from '../../helpers/logger.js'
import { CRAWL_REQUEST_CONCURRENCY } from '../../initializers/constants.js'
import { ActorFollowModel } from '../../models/actor/actor-follow.js'
import { ActorModel } from '../../models/actor/actor.js'
import { VideoShareModel } from '../../models/video/video-share.js'
import { MChannelActorLight, MVideo, MVideoAccountLight, MVideoIdUrl } from '../../types/models/video/index.js'
import { fetchAP, getAPId } from './activity.js'
import { sendUndoAnnounce, sendVideoAnnounce } from './send/index.js'
import { checkUrlsSameHost, getLocalVideoAnnounceActivityPubUrl } from './url.js'

const logger = createLogger('share')

export async function changeVideoChannelShare (
  video: MVideoAccountLight,
  oldVideoChannel: MChannelActorLight,
  t: Transaction
) {
  logger.info('Updating video channel of video %s: %s -> %s.', video.uuid, oldVideoChannel.name, video.VideoChannel.name)

  await undoShareByVideoChannel(video, oldVideoChannel, t)

  await shareByVideoChannelIfNeeded({ video, skipFederation: false, transaction: t })
}

export async function addVideoShares (shareUrls: string[], video: MVideoIdUrl) {
  // Most shares of a video come from a few hosts
  const followedHosts = new Map<string, Promise<boolean>>()

  await promiseMap(shareUrls, async shareUrl => {
    try {
      await addVideoShare({ shareUrl, video, followedHosts })
    } catch (err) {
      if (err.statusCode === HttpStatusCode.NOT_FOUND_404 || err.statusCode === HttpStatusCode.GONE_410) {
        logger.debug(`Cannot add share ${shareUrl} that does not exist anymore`, { err })
        return
      }

      logger.info(`Cannot add share ${shareUrl}`, { err })
    }
  }, { concurrency: CRAWL_REQUEST_CONCURRENCY })
}

export async function isSharedByServer (options: {
  video: MVideo
  transaction: Transaction
}) {
  const { video, transaction } = options

  const serverActor = await getServerActor()

  const serverShareUrl = getLocalVideoAnnounceActivityPubUrl(serverActor, video)

  const share = await VideoShareModel.loadByUrl(serverShareUrl, transaction)

  return !!share
}

export async function shareByServerIfNeeded (options: {
  video: MVideo
  skipFederation: boolean
  transaction: Transaction
}) {
  const { video, skipFederation, transaction } = options

  const serverActor = await getServerActor()

  const serverShareUrl = getLocalVideoAnnounceActivityPubUrl(serverActor, video)

  let share = await VideoShareModel.loadByUrl(serverShareUrl, transaction)
  if (share) return

  share = await VideoShareModel.create({
    actorId: serverActor.id,
    videoId: video.id,
    url: serverShareUrl
  }, { transaction: transaction })

  if (skipFederation !== true) {
    await sendVideoAnnounce({ byActor: serverActor, videoShare: share, video, transaction: transaction })
  }
}

export async function shareByVideoChannelIfNeeded (options: {
  video: MVideoAccountLight
  skipFederation: boolean
  transaction: Transaction
}) {
  const { video, skipFederation, transaction } = options

  const videoChannelShareUrl = getLocalVideoAnnounceActivityPubUrl(video.VideoChannel.Actor, video)

  let share = await VideoShareModel.loadByUrl(videoChannelShareUrl, transaction)
  if (share) return

  share = await VideoShareModel.create({
    actorId: video.VideoChannel.Actor.id,
    videoId: video.id,
    url: videoChannelShareUrl
  }, { transaction: transaction })

  if (skipFederation !== true) {
    await sendVideoAnnounce({ byActor: video.VideoChannel.Actor, videoShare: share, video, transaction: transaction })
  }
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

// Shares are only used to list videos shared by actors followed by local actors
// So don't fetch or create unknown actors: they can't be followed by a local actor
async function addVideoShare (options: {
  shareUrl: string
  video: MVideoIdUrl
  followedHosts: Map<string, Promise<boolean>>
}) {
  const { shareUrl, video, followedHosts } = options

  if (await VideoShareModel.touchOfVideo({ url: shareUrl, videoId: video.id })) return

  // The share URL must be on the actor host
  const host = new URL(shareUrl).host
  if (!followedHosts.has(host)) followedHosts.set(host, ActorFollowModel.isHostFollowedByLocalActor(host))

  if (await followedHosts.get(host) !== true) {
    logger.debug(`Skip share ${shareUrl} of a host not followed by local actors`)
    return
  }

  const { body } = await fetchAP<any>(shareUrl)
  if (!body?.actor || !body.object) throw new Error('Body, body actor or body object is invalid')

  const objectUrl = getAPId(body.object)
  if (objectUrl !== video.url) {
    throw new Error(`Object ${objectUrl} of share ${shareUrl} is not the video ${video.url}`)
  }

  const actorUrl = getAPId(body.actor)
  if (checkUrlsSameHost(shareUrl, actorUrl) !== true) {
    throw new Error(`Actor url ${actorUrl} has not the same host than the share url ${shareUrl}`)
  }

  const actor = await ActorModel.loadByUrl(actorUrl)
  if (!actor || await ActorFollowModel.isFollowedByLocalActor(actor.id) !== true) {
    logger.debug(`Skip share ${shareUrl} of actor ${actorUrl} not followed by local actors`)
    return
  }

  const [ share, created ] = await VideoShareModel.findOrCreate({
    where: { url: shareUrl },
    defaults: {
      actorId: actor.id,
      videoId: video.id,
      url: shareUrl
    }
  })
  if (created) return

  if (share.videoId !== video.id || share.actorId !== actor.id) {
    throw new Error(`Share ${shareUrl} already exists for another video or actor`)
  }
}

async function undoShareByVideoChannel (video: MVideo, oldVideoChannel: MChannelActorLight, t: Transaction) {
  // Load old share
  const oldShare = await VideoShareModel.load(oldVideoChannel.Actor.id, video.id, t)
  if (!oldShare) return new Error(`Cannot find old video channel share ${oldVideoChannel.Actor.id} for video ${video.id}`)

  await sendUndoAnnounce(oldVideoChannel.Actor, oldShare, video, t)
  await oldShare.destroy({ transaction: t })
}
