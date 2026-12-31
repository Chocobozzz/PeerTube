import { Memoize } from '@server/helpers/memoize.js'
import { AccountModel } from '@server/models/account/account.js'
import { ServerModel } from '@server/models/server/server.js'
import { getAvatarsJSONAttributes, getBannersJSONAttributes } from '@server/models/shared/sql/actor-helpers.js'
import { buildSQLAttributes } from '@server/models/shared/table.js'
import { VideoChannelModel } from '@server/models/video/video-channel.js'
import { ActorImageModel } from '../actor-image.js'
import { ActorModel } from '../actor.js'

export class ActorTableAttributes {
  @Memoize()
  getActorAttributes () {
    return ActorModel.getSQLAttributes('ActorModel').join(', ')
  }

  @Memoize()
  getActorInboxUrlsAttributes () {
    return buildSQLAttributes({
      model: ActorModel,
      tableName: 'ActorModel',
      includeAttributes: [ 'id', 'url', 'inboxUrl', 'sharedInboxUrl' ]
    }).join(', ')
  }

  @Memoize()
  getServerAttributes () {
    return ServerModel.getSQLAttributes('Server', 'Server.').join(', ')
  }

  @Memoize()
  getActorImageAttributesJSON () {
    return ActorImageModel.getSQLAttributesJSON().join(', ')
  }

  @Memoize()
  getAvatarAttributes () {
    return getAvatarsJSONAttributes('')
  }

  @Memoize()
  getBannerAttributes () {
    return getBannersJSONAttributes('')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getAccountAttributes () {
    return AccountModel.getSQLAttributes('Account', 'Account.').join(', ')
  }

  @Memoize()
  getAccountIdAttributes () {
    return buildSQLAttributes({
      model: AccountModel,
      tableName: 'Account',
      aliasPrefix: 'Account.',
      includeAttributes: [ 'id' ]
    }).join(', ')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getChannelAttributes () {
    return VideoChannelModel.getSQLAttributes('VideoChannel', 'VideoChannel.').join(', ')
  }

  @Memoize()
  getChannelIdAttributes () {
    return buildSQLAttributes({
      model: VideoChannelModel,
      tableName: 'VideoChannel',
      aliasPrefix: 'VideoChannel.',
      includeAttributes: [ 'id' ]
    }).join(', ')
  }

  @Memoize()
  getChannelAccountAttributes () {
    return AccountModel.getSQLAttributes('VideoChannel->Account', 'VideoChannel.Account.').join(', ')
  }

  @Memoize()
  getChannelAccountActorAttributes () {
    return ActorModel.getSQLAttributes('VideoChannel->Account->Actor', 'VideoChannel.Account.Actor.').join(', ')
  }

  @Memoize()
  getChannelAccountActorServerAttributes () {
    return ServerModel.getSQLAttributes('VideoChannel->Account->Actor->Server', 'VideoChannel.Account.Actor.Server.').join(', ')
  }

  @Memoize()
  getChannelAccountActorAvatarAttributes () {
    return getAvatarsJSONAttributes('VideoChannel->Account->Actor->')
  }
}
