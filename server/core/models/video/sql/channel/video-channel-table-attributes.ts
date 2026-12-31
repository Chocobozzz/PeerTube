import { Memoize } from '@server/helpers/memoize.js'
import { AccountModel } from '@server/models/account/account.js'
import { ActorImageModel } from '@server/models/actor/actor-image.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { ServerModel } from '@server/models/server/server.js'
import { getAvatarsJSONAttributes, getBannersJSONAttributes } from '@server/models/shared/sql/actor-helpers.js'
import { VideoChannelModel } from '../../video-channel.js'

export class VideoChannelTableAttributes {
  @Memoize()
  getVideoChannelAttributes () {
    return VideoChannelModel.getSQLAttributes('VideoChannelModel').join(', ')
  }

  @Memoize()
  getActorImageAttributesJSON () {
    return ActorImageModel.getSQLAttributesJSON().join(', ')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getChannelActorAttributes () {
    return ActorModel.getSQLAPIAttributes('Actor', `Actor.`).join(', ')
  }

  @Memoize()
  getChannelActorFullAttributes () {
    return ActorModel.getSQLAttributes('Actor', `Actor.`).join(', ')
  }

  @Memoize()
  getChannelServerAttributes () {
    return ServerModel.getSQLSummaryAttributes('Actor->Server', `Actor.Server.`).join(', ')
  }

  @Memoize()
  getChannelServerFullAttributes () {
    return ServerModel.getSQLAttributes('Actor->Server', `Actor.Server.`).join(', ')
  }

  @Memoize()
  getChannelAvatarAttributes () {
    return getAvatarsJSONAttributes('Actor->')
  }

  @Memoize()
  getChannelBannerAttributes () {
    return getBannersJSONAttributes('Actor->')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getAccountAttributes () {
    return AccountModel.getSQLSummaryAttributes('Account', 'Account.').join(', ')
  }

  @Memoize()
  getAccountFullAttributes () {
    return AccountModel.getSQLAttributes('Account', 'Account.').join(', ')
  }

  @Memoize()
  getAccountActorAttributes () {
    return ActorModel.getSQLSummaryAttributes('Account->Actor', `Account.Actor.`).join(', ')
  }

  @Memoize()
  getAccountActorFullAttributes () {
    return ActorModel.getSQLAttributes('Account->Actor', `Account.Actor.`).join(', ')
  }

  @Memoize()
  getAccountServerAttributes () {
    return ServerModel.getSQLSummaryAttributes('Account->Actor->Server', `Account.Actor.Server.`).join(', ')
  }

  @Memoize()
  getAccountServerFullAttributes () {
    return ServerModel.getSQLAttributes('Account->Actor->Server', `Account.Actor.Server.`).join(', ')
  }

  @Memoize()
  getAccountAvatarAttributes () {
    return getAvatarsJSONAttributes('Account->Actor->')
  }
}
