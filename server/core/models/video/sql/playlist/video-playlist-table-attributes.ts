import { Memoize } from '@server/helpers/memoize.js'
import { AccountModel } from '@server/models/account/account.js'
import { ActorImageModel } from '@server/models/actor/actor-image.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { ServerModel } from '@server/models/server/server.js'
import { getAvatarsJSONAttributes } from '@server/models/shared/sql/actor-helpers.js'
import { getThumbnailsJSONAttributes } from '@server/models/shared/sql/thumbnail-helpers.js'
import { VideoChannelModel } from '../../video-channel.js'
import { VideoPlaylistModel } from '../../video-playlist.js'
import { ThumbnailModel } from '../../thumbnail.js'

export class VideoPlaylistTableAttributes {
  @Memoize()
  getVideoPlaylistAttributes () {
    return VideoPlaylistModel.getSQLAttributes('VideoPlaylistModel').join(', ')
  }

  getVideosLengthAttribute () {
    return '(SELECT COUNT("id") FROM "videoPlaylistElement" WHERE "videoPlaylistId" = "VideoPlaylistModel"."id") AS "videosLength"'
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getChannelAttributes () {
    return VideoChannelModel.getSQLSummaryAttributes('VideoChannel', 'VideoChannel.').join(', ')
  }

  @Memoize()
  getChannelActorAttributes () {
    return ActorModel.getSQLSummaryAttributes('VideoChannel->Actor', `VideoChannel.Actor.`).join(', ')
  }

  @Memoize()
  getChannelServerAttributes () {
    return ServerModel.getSQLSummaryAttributes('VideoChannel->Actor->Server', `VideoChannel.Actor.Server.`).join(', ')
  }

  @Memoize()
  getChannelFullAttributes () {
    return VideoChannelModel.getSQLAttributes('VideoChannel', 'VideoChannel.').join(', ')
  }

  @Memoize()
  getChannelActorFullAttributes () {
    return ActorModel.getSQLAttributes('VideoChannel->Actor', 'VideoChannel.Actor.').join(', ')
  }

  @Memoize()
  getChannelServerFullAttributes () {
    return ServerModel.getSQLAttributes('VideoChannel->Actor->Server', 'VideoChannel.Actor.Server.').join(', ')
  }

  @Memoize()
  getChannelAvatarAttributes () {
    return getAvatarsJSONAttributes('VideoChannel->Actor->')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getAccountAttributes () {
    return AccountModel.getSQLSummaryAttributes('OwnerAccount', 'OwnerAccount.').join(', ')
  }

  @Memoize()
  getAccountActorAttributes () {
    return ActorModel.getSQLSummaryAttributes('OwnerAccount->Actor', `OwnerAccount.Actor.`).join(', ')
  }

  @Memoize()
  getAccountServerAttributes () {
    return ServerModel.getSQLSummaryAttributes('OwnerAccount->Actor->Server', `OwnerAccount.Actor.Server.`).join(', ')
  }

  @Memoize()
  getAccountFullAttributes () {
    return AccountModel.getSQLAttributes('OwnerAccount', 'OwnerAccount.').join(', ')
  }

  @Memoize()
  getAccountActorFullAttributes () {
    return ActorModel.getSQLAttributes('OwnerAccount->Actor', 'OwnerAccount.Actor.').join(', ')
  }

  @Memoize()
  getAccountServerFullAttributes () {
    return ServerModel.getSQLAttributes('OwnerAccount->Actor->Server', 'OwnerAccount.Actor.Server.').join(', ')
  }

  @Memoize()
  getAccountAvatarAttributes () {
    return getAvatarsJSONAttributes('OwnerAccount->Actor->')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getAvatarAttributesJSON () {
    return ActorImageModel.getSQLAttributesJSON().join(', ')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getThumbnailsAttributes () {
    return getThumbnailsJSONAttributes()
  }

  @Memoize()
  getThumbnailAttributesJSON () {
    return ThumbnailModel.getSQLAttributesJSON().join(', ')
  }
}
