import { ActivityAudience, ActivityDelete } from '@peertube/peertube-models'
import { afterCommitIfTransaction } from '@server/helpers/database-utils.js'
import { AccountModel } from '@server/models/account/account.js'
import { getServerActor } from '@server/models/application/application.js'
import { VideoModel } from '@server/models/video/video.js'
import { Transaction } from 'sequelize'
import { createLogger } from '../../../helpers/logger.js'
import { ActorModel } from '../../../models/actor/actor.js'
import { VideoCommentModel } from '../../../models/video/video-comment.js'
import { VideoShareModel } from '../../../models/video/video-share.js'
import { MActorUrl } from '../../../types/models/index.js'
import { MCommentOwnerVideo, MVideoAccountLight, MVideoPlaylistFullSummary } from '../../../types/models/video/index.js'
import { audiencify, getCommentAudience } from '../audience.js'
import { getDeleteActivityPubUrl } from '../url.js'
import { canVideoBeFederated } from '../videos/federate.js'
import {
  broadcastToActors,
  broadcastToFollowers,
  getActorsInvolvedInVideo,
  sendVideoRelatedActivity,
  unicastTo
} from './shared/send-utils.js'

const logger = createLogger()

async function sendDeleteVideo (options: {
  video: MVideoAccountLight
  transaction: Transaction
  deleteForPrivacyChange?: boolean // default false
}) {
  const { video, transaction, deleteForPrivacyChange = false } = options

  logger.info('Creating job to broadcast delete of video %s.', video.url)

  const byActor = video.VideoChannel.Account.Actor

  const activityBuilder = (audience: ActivityAudience) => {
    const url = getDeleteActivityPubUrl(video.url)

    return buildDeleteActivity(url, video.url, byActor, audience)
  }

  return sendVideoRelatedActivity(activityBuilder, {
    byActor,
    video,
    contextType: 'Delete',
    transaction,
    skipPrivacyCheck: deleteForPrivacyChange
  })
}

async function sendDeleteActor (byActor: ActorModel, transaction: Transaction) {
  logger.info('Creating job to broadcast delete of actor %s.', byActor.url)

  const url = getDeleteActivityPubUrl(byActor.url)
  const activity = buildDeleteActivity(url, byActor.url, byActor)

  const actorsInvolved = await VideoShareModel.listActorIdsWhoSharedVideosOf({ actorOwnerId: byActor.id, transaction })

  // In case the actor did not have any videos
  const serverActor = await getServerActor()
  actorsInvolved.push(serverActor)

  actorsInvolved.push(byActor)

  return broadcastToFollowers({
    data: activity,
    byActor,
    toFollowersOf: actorsInvolved,
    contextType: 'Delete',
    transaction
  })
}

async function sendDeleteVideoCommentIfNeeded (comment: MCommentOwnerVideo, transaction: Transaction) {
  const isVideoOrigin = comment.Video.isLocal()

  if (isVideoOrigin) {
    const videoWithBlacklist = await VideoModel.loadWithBlacklist(comment.Video.id, transaction)

    if (!canVideoBeFederated(videoWithBlacklist)) {
      logger.debug(`Do not send delete of comment ${comment.url} on a video that cannot be federated`)
      return undefined
    }

    if (comment.isLocal() && comment.heldForReview) {
      logger.debug(`Do not send delete of comment ${comment.url} that has not been approved`)
      return undefined
    }
  }

  logger.info('Creating job to send delete of comment %s.', comment.url)

  const url = getDeleteActivityPubUrl(comment.url)

  const videoAccount = await AccountModel.load(comment.Video.VideoChannel.Account.id, transaction)

  const byActor = comment.isLocal()
    ? comment.Account.Actor
    : videoAccount.Actor

  const threadParentComments = await VideoCommentModel.listThreadParentComments({ comment, transaction })
  const threadParentCommentsFiltered = threadParentComments.filter(c => !c.isDeleted() && !c.heldForReview)

  const video = await VideoModel.loadByUrlAndPopulateAccount(comment.Video.url, transaction)
  const audience = getCommentAudience({ video, comment, threadParentComments: threadParentCommentsFiltered })
  const activity = buildDeleteActivity(url, comment.url, byActor, audience)

  // This was a reply, send it to the parent actors
  const actorsException = [ byActor ]
  await broadcastToActors({
    data: activity,
    byActor,
    toActors: threadParentCommentsFiltered.map(c => c.Account.Actor),
    transaction,
    contextType: 'Delete',
    actorsException
  })

  // Broadcast to our followers
  await broadcastToFollowers({
    data: activity,
    byActor,
    toFollowersOf: [ byActor ],
    contextType: 'Delete',
    transaction
  })

  // Send to actors involved in the comment
  if (isVideoOrigin) {
    const actorsInvolvedInComment = await getActorsInvolvedInVideo(comment.Video, transaction)
    actorsInvolvedInComment.push(byActor) // Add the actor that commented the video

    return broadcastToFollowers({
      data: activity,
      byActor,
      toFollowersOf: actorsInvolvedInComment,
      transaction,
      contextType: 'Delete',
      actorsException
    })
  }

  // Send to origin
  return afterCommitIfTransaction(transaction, () => {
    return unicastTo({
      data: activity,
      byActor,
      toActorUrl: videoAccount.Actor.getSharedInbox(),
      contextType: 'Delete'
    })
  })
}

async function sendDeleteVideoPlaylist (videoPlaylist: MVideoPlaylistFullSummary, transaction: Transaction) {
  logger.info('Creating job to send delete of playlist %s.', videoPlaylist.url)

  const byActor = videoPlaylist.OwnerAccount.Actor

  const url = getDeleteActivityPubUrl(videoPlaylist.url)
  const activity = buildDeleteActivity(url, videoPlaylist.url, byActor)

  const serverActor = await getServerActor()
  const toFollowersOf = [ byActor, serverActor ]

  if (videoPlaylist.VideoChannel) toFollowersOf.push(videoPlaylist.VideoChannel.Actor)

  return broadcastToFollowers({
    data: activity,
    byActor,
    toFollowersOf,
    contextType: 'Delete',
    transaction
  })
}

// ---------------------------------------------------------------------------

export {
  sendDeleteActor,
  sendDeleteVideo,
  sendDeleteVideoCommentIfNeeded,
  sendDeleteVideoPlaylist
}

// ---------------------------------------------------------------------------

function buildDeleteActivity (url: string, object: string, byActor: MActorUrl, audience?: ActivityAudience): ActivityDelete {
  const activity = {
    type: 'Delete' as 'Delete',
    id: url,
    actor: byActor.url,
    object
  }

  if (audience) return audiencify(activity, audience)

  return activity
}
