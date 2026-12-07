import {
  ActivityIconObject,
  ActivityPubActor,
  ActorImageType,
  ActorImageType_Type,
  VIDEO_CHANNEL_DEFAULT_VIDEO_SORT_DEFAULT,
  VideoChannelDefaultVideoSort
} from '@peertube/peertube-models'
import { isActivityPubUrlValid } from '@server/helpers/custom-validators/activitypub/misc.js'
import { isVideoChannelDefaultVideoSortValid } from '@server/helpers/custom-validators/video-channels.js'
import { MIMETYPES } from '@server/initializers/constants.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { FilteredModelAttributes } from '@server/types/index.js'
import { buildUUID, getLowercaseExtension } from '@peertube/peertube-node-utils'

function getActorAttributesFromObject (
  actorObject: ActivityPubActor,
  followersCount: number,
  followingCount: number
): FilteredModelAttributes<ActorModel> {
  return {
    type: actorObject.type,
    preferredUsername: actorObject.preferredUsername,
    url: actorObject.id,
    publicKey: actorObject.publicKey.publicKeyPem,
    privateKey: null,
    followersCount,
    followingCount,
    inboxUrl: actorObject.inbox,
    outboxUrl: actorObject.outbox,
    followersUrl: actorObject.followers,
    followingUrl: actorObject.following,

    sharedInboxUrl: actorObject.endpoints?.sharedInbox
      ? actorObject.endpoints.sharedInbox
      : null
  }
}

function getImagesInfoFromObject (actorObject: ActivityPubActor, type: ActorImageType_Type) {
  const iconsOrImages = type === ActorImageType.AVATAR
    ? actorObject.icon
    : actorObject.image

  return normalizeIconOrImage(iconsOrImages)
    .map(iconOrImage => {
      const mimetypes = MIMETYPES.IMAGE

      if (iconOrImage.type !== 'Image' || !isActivityPubUrlValid(iconOrImage.url)) return undefined

      let extension: string

      if (iconOrImage.mediaType) {
        extension = mimetypes.MIMETYPE_EXT[iconOrImage.mediaType]
      } else {
        const tmp = getLowercaseExtension(iconOrImage.url)

        if (mimetypes.EXT_MIMETYPE[tmp] !== undefined) extension = tmp
      }

      if (!extension) return undefined

      return {
        name: buildUUID() + extension,
        fileUrl: iconOrImage.url,
        height: iconOrImage.height,
        width: iconOrImage.width,
        type
      }
    })
    .filter(i => !!i)
}

function getActorDisplayNameFromObject (actorObject: ActivityPubActor) {
  return actorObject.name || actorObject.preferredUsername
}

// Remote instances may not support the default video sort, or may send a sort we don't support
function getChannelDefaultVideoSortFromObject (actorObject: ActivityPubActor): VideoChannelDefaultVideoSort {
  if (isVideoChannelDefaultVideoSortValid(actorObject.defaultVideoSort)) {
    return actorObject.defaultVideoSort as VideoChannelDefaultVideoSort
  }

  return VIDEO_CHANNEL_DEFAULT_VIDEO_SORT_DEFAULT
}

export {
  getActorAttributesFromObject,
  getChannelDefaultVideoSortFromObject,
  getImagesInfoFromObject,
  getActorDisplayNameFromObject
}

// ---------------------------------------------------------------------------

function normalizeIconOrImage (icon: ActivityIconObject | ActivityIconObject[]): ActivityIconObject[] {
  if (Array.isArray(icon)) return icon
  if (icon) return [ icon ]

  return []
}
