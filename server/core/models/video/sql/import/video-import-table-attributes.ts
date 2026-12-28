import { Memoize } from '@server/helpers/memoize.js'
import { AccountModel } from '@server/models/account/account.js'
import { ActorImageModel } from '@server/models/actor/actor-image.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { ServerModel } from '@server/models/server/server.js'
import { getAvatarsJSONAttributes } from '@server/models/shared/sql/actor-helpers.js'
import { getThumbnailsJSONAttributes } from '@server/models/shared/sql/thumbnail-helpers.js'
import { TagModel } from '../../tag.js'
import { ThumbnailModel } from '../../thumbnail.js'
import { VideoChannelModel } from '../../video-channel.js'
import { VideoImportModel } from '../../video-import.js'
import { VideoModel } from '../../video.js'
import { VideoChannelSyncModel } from '../../video-channel-sync.js'

export class VideoImportTableAttributes {
  @Memoize()
  getVideoImportAttributes () {
    return VideoImportModel.getSQLAttributes('VideoImportModel').join(', ')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getVideoAttributes () {
    return VideoModel.getSQLAttributes('Video', 'Video.').join(', ')
  }

  @Memoize()
  getVideoTagAttributes () {
    return '"Video->TagsJSON"."Tags" AS "Video.Tags"'
  }

  @Memoize()
  getVideoTagAttributesJSON () {
    return TagModel.getSQLAttributesJSON().join(', ')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getChannelAttributes () {
    return VideoChannelModel.getSQLAttributes('Video->VideoChannel', 'Video.VideoChannel.').join(', ')
  }

  @Memoize()
  getChannelActorAttributes () {
    return ActorModel.getSQLSummaryAttributes('Video->VideoChannel->Actor', `Video.VideoChannel.Actor.`).join(', ')
  }

  @Memoize()
  getChannelServerAttributes () {
    return ServerModel.getSQLSummaryAttributes('Video->VideoChannel->Actor->Server', `Video.VideoChannel.Actor.Server.`).join(', ')
  }

  @Memoize()
  getChannelAvatarAttributes () {
    return getAvatarsJSONAttributes('Video->VideoChannel->Actor->')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getAccountAttributes () {
    return AccountModel.getSQLSummaryAttributes('Video->VideoChannel->Account', 'Video.VideoChannel.Account.').join(', ')
  }

  @Memoize()
  getAccountActorAttributes () {
    return ActorModel.getSQLSummaryAttributes('Video->VideoChannel->Account->Actor', `Video.VideoChannel.Account.Actor.`).join(', ')
  }

  @Memoize()
  getAccountServerAttributes () {
    return ServerModel.getSQLSummaryAttributes('Video->VideoChannel->Account->Actor->Server', `Video.VideoChannel.Account.Actor.Server.`)
      .join(', ')
  }

  @Memoize()
  getAccountAvatarAttributes () {
    return getAvatarsJSONAttributes('Video->VideoChannel->Account->Actor->')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getAvatarAttributesJSON () {
    return ActorImageModel.getSQLAttributesJSON().join(', ')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getThumbnailAttributes () {
    return getThumbnailsJSONAttributes('Video->')
  }

  @Memoize()
  getThumbnailAttributesJSON () {
    return ThumbnailModel.getSQLAttributesJSON().join(', ')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getChannelSyncAttributes () {
    return VideoChannelSyncModel.getSQLAttributes('VideoChannelSync', 'VideoChannelSync.').join(', ')
  }
}
