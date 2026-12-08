import { ActivityPubActor, ActorImageType, ActorImageType_Type } from '@peertube/peertube-models'
import { isAccountActor, isChannelActor } from '@server/helpers/actors.js'
import { runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { AccountModel } from '@server/models/account/account.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { ServerModel } from '@server/models/server/server.js'
import { VideoChannelModel } from '@server/models/video/video-channel.js'
import { MAccount, MActor, MActorFull, MActorFullActor, MActorImages, MChannel, MServer } from '@server/types/models/index.js'
import { Transaction } from 'sequelize'
import { upsertAPPlayerSettings } from '../../player-settings.js'
import { isLocalUrl } from '../../url.js'
import { updateActorImages } from '../image.js'
import { runRemoteActorHook } from './hooks.js'
import { getActorAttributesFromObject, getActorDisplayNameFromObject, getImagesInfoFromObject } from './object-to-model-attributes.js'
import { fetchActorFollowsCount } from './url-to-object.js'

const logger = createLogger('ap', 'actor', 'create')

export class ActorTypeConflictError extends Error {
  constructor (message: string, readonly existingActorUrl: string) {
    super(message)

    this.name = 'ActorTypeConflictError'
  }
}

export class APActorCreator {
  constructor (
    private readonly actorObject: ActivityPubActor,
    private readonly ownerActor?: MActorFullActor
  ) {}

  // Wraps `runCreate` so every logger call it makes (including in inner/async functions) is tagged with this actor
  async create (): Promise<MActorFull> {
    return logger.withContext([ this.actorObject.id ], () => this.runCreate())
  }

  private async runCreate (): Promise<MActorFull> {
    logger.debug('Creating remote actor from object', { actorObject: this.actorObject })

    // A remote actor must never be registered with our own host
    if (isLocalUrl(this.actorObject.id)) {
      throw new Error(`Cannot create remote actor ${this.actorObject.id} with a local URL`)
    }

    const { followersCount, followingCount } = await fetchActorFollowsCount(this.actorObject)

    let created = false

    const actor = await runTransaction(async t => {
      created = false

      const actorInstance = new ActorModel(getActorAttributesFromObject(this.actorObject, followersCount, followingCount)) as MActorFull

      const server = await this.setServer(actorInstance, t)

      const existingActor = await ActorModel.loadByUniqueKeys({
        preferredUsername: actorInstance.preferredUsername,
        url: actorInstance.url,
        serverId: actorInstance.serverId,
        transaction: t
      })

      if (existingActor) {
        // Never rebind an account to a channel (or the opposite): the existing actor would not have the expected association
        if (isChannelActor(existingActor.type) !== isChannelActor(this.actorObject.type)) {
          throw new ActorTypeConflictError(
            `Cannot create remote actor ${this.actorObject.id} of type ${this.actorObject.type}: ` +
              `it conflicts with existing actor ${existingActor.url} of type ${existingActor.type}`,
            existingActor.url
          )
        }

        logger.debug(`Actor ${existingActor.id} already exists, updating existing one`)

        // Re-init unique keys
        existingActor.preferredUsername = actorInstance.preferredUsername
        existingActor.url = actorInstance.url
        existingActor.serverId = actorInstance.serverId

        await existingActor.save({ transaction: t })

        return ActorModel.loadFull(existingActor.id, t)
      }

      if (isAccountActor(this.actorObject.type)) {
        const account = await this.saveAccount(actorInstance, t)
        await actorInstance.save({ transaction: t })

        actorInstance.Account = Object.assign(account, { Actor: actorInstance })
      } else if (isChannelActor(this.actorObject.type)) {
        const channel = await this.saveVideoChannel(actorInstance, t)
        await actorInstance.save({ transaction: t })

        actorInstance.VideoChannel = Object.assign(channel, { Account: this.ownerActor.Account })
      }

      await this.setImageIfNeeded(actorInstance, ActorImageType.AVATAR, t)
      await this.setImageIfNeeded(actorInstance, ActorImageType.BANNER, t)

      actorInstance.Server = server
      created = true

      return actorInstance
    })

    if (created) {
      await runRemoteActorHook({ actor, actorObject: this.actorObject, event: 'created' })
    }

    if (isChannelActor(actor.type) && typeof this.actorObject.playerSettings === 'string') {
      const channel = Object.assign(actor.VideoChannel, { Actor: actor })

      await upsertAPPlayerSettings({
        settingsObject: this.actorObject.playerSettings,
        video: undefined,
        channel,
        contextUrl: actor.url
      })
    }

    return actor
  }

  private async setServer (actor: MActor, t: Transaction) {
    const actorHost = new URL(actor.url).host

    const serverOptions = {
      where: {
        host: actorHost
      },
      defaults: {
        host: actorHost
      },
      transaction: t
    }
    const [ server ] = await ServerModel.findOrCreate(serverOptions)

    // Save our new account in database
    actor.serverId = server.id

    return server as MServer
  }

  private async setImageIfNeeded (actor: MActor, type: ActorImageType_Type, t: Transaction) {
    const imagesInfo = getImagesInfoFromObject(this.actorObject, type)
    if (imagesInfo.length === 0) return

    return updateActorImages(actor as MActorImages, type, imagesInfo, t)
  }

  private async saveAccount (actor: MActor, t: Transaction) {
    const accountCreated = await AccountModel.create({
      name: getActorDisplayNameFromObject(this.actorObject),
      description: this.actorObject.summary
    }, { transaction: t })

    actor.accountId = accountCreated.id

    return accountCreated as MAccount
  }

  private async saveVideoChannel (actor: MActor, t: Transaction) {
    const videoChannelCreated = await VideoChannelModel.create({
      name: getActorDisplayNameFromObject(this.actorObject),
      description: this.actorObject.summary,
      support: this.actorObject.support,
      publicEmail: this.actorObject.email,
      accountId: this.ownerActor.Account.id
    }, { transaction: t })

    actor.videoChannelId = videoChannelCreated.id

    return videoChannelCreated as MChannel
  }
}
