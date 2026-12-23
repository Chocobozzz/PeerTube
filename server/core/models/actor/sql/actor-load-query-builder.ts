import { AbstractRunQuery, ModelBuilder } from '@server/models/shared/index.js'
import { getAvatarsJSONJoin, getBannersJSONJoin } from '@server/models/shared/sql/actor-helpers.js'
import { Sequelize, Transaction } from 'sequelize'
import type { ActorModel } from '../actor.js'
import { ActorTableAttributes } from './actor-table-attributes.js'

export interface LoadActorOptions {
  id?: number
  url?: string
  followersUrls?: string[]

  // Actor of the account that owns this video
  ownerOfVideoId?: number

  // Case insensitive. host === null for a local actor
  nameAndHost?: { name: string, host: string | null }

  // full: actor with its server, avatars and banners, its account, and its channel with the channel account (+ actor, server and avatars)
  // inbox-urls: only the actor id, URL and inbox URLs
  type: 'full' | 'association-ids' | 'inbox-urls'

  limit?: number

  transaction?: Transaction
}

export class ActorLoadQueryBuilder extends AbstractRunQuery {
  private readonly tableAttributes = new ActorTableAttributes()

  private readonly attributes: string[] = []
  private join = ''
  private readonly where: string[] = []

  constructor (protected readonly sequelize: Sequelize) {
    super(sequelize)
  }

  async queryOne (options: Omit<LoadActorOptions, 'limit'>) {
    const rows = await this.queryAll({ ...options, limit: 1 })

    return rows[0] ?? null
  }

  async queryAll (options: LoadActorOptions) {
    this.buildQuery(options)

    const results = await this.runQuery({ nest: true, transaction: options.transaction })

    return new ModelBuilder<ActorModel>(this.sequelize).createModels(results, 'Actor')
  }

  // ---------------------------------------------------------------------------

  private buildQuery (options: LoadActorOptions) {
    if (options.type === 'full') this.buildFull()
    else if (options.type === 'association-ids') this.buildAssociationIds()
    else this.attributes.push(this.tableAttributes.getActorInboxUrlsAttributes())

    this.buildWhere(options)

    if (this.where.length === 0) throw new Error('Cannot load an actor without filter')

    this.query = `${this.buildSelect(this.attributes)} ` +
      `FROM "actor" AS "ActorModel" ` +
      `${this.join} ` +
      `WHERE ${this.where.join(' AND ')}`

    if (options.limit) {
      this.query += ` LIMIT :limit`
      this.replacements.limit = options.limit
    }
  }

  private buildFull () {
    this.attributes.push(
      this.tableAttributes.getActorAttributes(),
      this.tableAttributes.getServerAttributes(),
      this.tableAttributes.getAvatarAttributes(),
      this.tableAttributes.getBannerAttributes(),
      this.tableAttributes.getAccountAttributes(),
      this.tableAttributes.getChannelAttributes(),
      this.tableAttributes.getChannelAccountAttributes(),
      this.tableAttributes.getChannelAccountActorAttributes(),
      this.tableAttributes.getChannelAccountActorServerAttributes(),
      this.tableAttributes.getChannelAccountActorAvatarAttributes()
    )

    this.join += this.buildServerJoin() +
      getAvatarsJSONJoin({
        attributes: this.tableAttributes.getActorImageAttributesJSON(),
        base: '',
        on: '"ActorModel"."id"'
      }) +
      getBannersJSONJoin({
        attributes: this.tableAttributes.getActorImageAttributesJSON(),
        base: '',
        on: '"ActorModel"."id"'
      }) +
      'LEFT JOIN "account" AS "Account" ON "Account"."id" = "ActorModel"."accountId" ' +
      'LEFT JOIN (' +
      '  "videoChannel" AS "VideoChannel" ' +
      '  INNER JOIN "account" AS "VideoChannel->Account" ON "VideoChannel->Account"."id" = "VideoChannel"."accountId" ' +
      '  INNER JOIN "actor" AS "VideoChannel->Account->Actor" ON "VideoChannel->Account->Actor"."accountId" = "VideoChannel->Account"."id" ' +
      ') ON "VideoChannel"."id" = "ActorModel"."videoChannelId" ' +
      'LEFT JOIN "server" AS "VideoChannel->Account->Actor->Server" ' +
      'ON "VideoChannel->Account->Actor->Server"."id" = "VideoChannel->Account->Actor"."serverId" ' +
      getAvatarsJSONJoin({
        attributes: this.tableAttributes.getActorImageAttributesJSON(),
        base: 'VideoChannel->Account->Actor->',
        on: '"VideoChannel->Account->Actor"."id"'
      })
  }

  private buildAssociationIds () {
    this.attributes.push(
      this.tableAttributes.getActorAttributes(),
      this.tableAttributes.getAccountIdAttributes(),
      this.tableAttributes.getChannelIdAttributes()
    )

    this.join += 'LEFT JOIN "account" AS "Account" ON "Account"."id" = "ActorModel"."accountId" ' +
      'LEFT JOIN "videoChannel" AS "VideoChannel" ON "VideoChannel"."id" = "ActorModel"."videoChannelId" '
  }

  private buildServerJoin () {
    return 'LEFT JOIN "server" AS "Server" ON "Server"."id" = "ActorModel"."serverId" '
  }

  private buildWhere (options: LoadActorOptions) {
    if ('id' in options) {
      this.where.push('"ActorModel"."id" = :id')
      // Same behaviour as findByPk: an undefined id doesn't match any row
      this.replacements.id = options.id ?? null
    }

    if (options.url !== undefined) {
      this.where.push('"ActorModel"."url" = :url')
      this.replacements.url = options.url
    }

    if (options.followersUrls !== undefined) {
      if (options.followersUrls.length === 0) {
        this.where.push('FALSE')
      } else {
        this.where.push('"ActorModel"."followersUrl" IN (:followersUrls)')
        this.replacements.followersUrls = options.followersUrls
      }
    }

    if (options.ownerOfVideoId !== undefined) {
      this.where.push(
        '"ActorModel"."accountId" = (' +
          'SELECT "videoChannel"."accountId" FROM "video" ' +
          'INNER JOIN "videoChannel" ON "videoChannel"."id" = "video"."channelId" ' +
          'WHERE "video"."id" = :ownerOfVideoId' +
          ')'
      )
      this.replacements.ownerOfVideoId = options.ownerOfVideoId
    }

    if (options.nameAndHost) {
      const { name, host } = options.nameAndHost

      this.where.push('lower("ActorModel"."preferredUsername") = :preferredUsername')
      this.replacements.preferredUsername = name.toLowerCase()

      if (host) {
        if (options.type !== 'full') this.join += this.buildServerJoin()

        this.where.push('"Server"."host" = :host')
        this.replacements.host = host
      } else {
        this.where.push('"ActorModel"."serverId" IS NULL')
      }
    }
  }
}
