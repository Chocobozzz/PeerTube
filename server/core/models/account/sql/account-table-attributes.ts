import { Memoize } from '@server/helpers/memoize.js'
import { ActorImageModel } from '@server/models/actor/actor-image.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { ServerModel } from '@server/models/server/server.js'
import { getAvatarsJSONAttributes } from '@server/models/shared/sql/actor-helpers.js'
import { AccountModel } from '../account.js'

export class AccountTableAttributes {
  @Memoize()
  getAccountAttributes () {
    return AccountModel.getSQLAttributes('AccountModel').join(', ')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getActorAttributes () {
    return ActorModel.getSQLAPIAttributes('Actor', 'Actor.').join(', ')
  }

  @Memoize()
  getActorFullAttributes () {
    return ActorModel.getSQLAttributes('Actor', 'Actor.').join(', ')
  }

  @Memoize()
  getServerAttributes () {
    return ServerModel.getSQLAttributes('Actor->Server', 'Actor.Server.').join(', ')
  }

  // ---------------------------------------------------------------------------

  @Memoize()
  getActorImageAttributesJSON () {
    return ActorImageModel.getSQLAttributesJSON().join(', ')
  }

  @Memoize()
  getAvatarAttributes () {
    return getAvatarsJSONAttributes('Actor->')
  }
}
