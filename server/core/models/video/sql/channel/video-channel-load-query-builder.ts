import { AbstractRunQuery, ModelBuilder } from '@server/models/shared/index.js'
import { getAccountJoin, getActorJoin, getAvatarsJSONJoin, getBannersJSONJoin } from '@server/models/shared/sql/actor-helpers.js'
import { Sequelize, Transaction } from 'sequelize'
import type { VideoChannelModel } from '../../video-channel.js'
import { VideoChannelTableAttributes } from './video-channel-table-attributes.js'

export interface LoadVideoChannelOptions {
  id?: number
  url?: string
  accountId?: number

  // Case insensitive. host === null for a local channel
  nameAndHost?: { name: string, host: string | null }

  includeBanners: boolean

  // Load the owner account (with its actor, server and avatars)
  includeAccount: boolean

  limit?: number

  transaction?: Transaction
}

export class VideoChannelLoadQueryBuilder extends AbstractRunQuery {
  private readonly tableAttributes = new VideoChannelTableAttributes()

  private readonly attributes: string[] = []
  private join = ''
  private readonly where: string[] = []

  constructor (protected readonly sequelize: Sequelize) {
    super(sequelize)
  }

  async queryOne (options: Omit<LoadVideoChannelOptions, 'limit'>) {
    const rows = await this.queryAll({ ...options, limit: 1 })

    return rows[0] ?? null
  }

  async queryAll (options: LoadVideoChannelOptions) {
    this.buildQuery(options)

    const results = await this.runQuery({ nest: true, transaction: options.transaction })

    return new ModelBuilder<VideoChannelModel>(this.sequelize).createModels(results, 'VideoChannel')
  }

  // ---------------------------------------------------------------------------

  private buildQuery (options: LoadVideoChannelOptions) {
    this.buildChannel(options)

    if (options.includeAccount) this.buildAccount()

    this.buildWhere(options)

    if (this.where.length === 0) throw new Error('Cannot load a video channel without filter')

    this.query = `${this.buildSelect(this.attributes)} ` +
      `FROM "videoChannel" AS "VideoChannelModel" ` +
      `${this.join} ` +
      `WHERE ${this.where.join(' AND ')} ` +
      `ORDER BY "VideoChannelModel"."id" ASC`

    if (options.limit) {
      this.query += ` LIMIT :limit`
      this.replacements.limit = options.limit
    }
  }

  private buildChannel (options: LoadVideoChannelOptions) {
    this.attributes.push(
      this.tableAttributes.getVideoChannelAttributes(),
      this.tableAttributes.getChannelActorFullAttributes(),
      this.tableAttributes.getChannelServerFullAttributes(),
      this.tableAttributes.getChannelAvatarAttributes()
    )

    this.join += getActorJoin({ on: '"VideoChannelModel"."id"', type: 'channel', required: true }) +
      getAvatarsJSONJoin({
        attributes: this.tableAttributes.getActorImageAttributesJSON(),
        base: 'Actor->',
        on: '"Actor"."id"'
      })

    if (options.includeBanners) {
      this.attributes.push(this.tableAttributes.getChannelBannerAttributes())

      this.join += getBannersJSONJoin({
        attributes: this.tableAttributes.getActorImageAttributesJSON(),
        base: 'Actor->',
        on: '"Actor"."id"'
      })
    }
  }

  private buildAccount () {
    this.attributes.push(
      this.tableAttributes.getAccountFullAttributes(),
      this.tableAttributes.getAccountActorFullAttributes(),
      this.tableAttributes.getAccountServerFullAttributes(),
      this.tableAttributes.getAccountAvatarAttributes()
    )

    this.join += getAccountJoin({ on: '"VideoChannelModel"."accountId"', includeActor: true, includeAvatars: false, required: true }) +
      getAvatarsJSONJoin({
        attributes: this.tableAttributes.getActorImageAttributesJSON(),
        base: 'Account->Actor->',
        on: '"Account->Actor"."id"'
      })
  }

  private buildWhere (options: LoadVideoChannelOptions) {
    if ('id' in options) {
      this.where.push('"VideoChannelModel"."id" = :id')
      // Same behaviour as findByPk: an undefined id doesn't match any row
      this.replacements.id = options.id ?? null
    }

    if (options.url !== undefined) {
      this.where.push('"Actor"."url" = :url')
      this.replacements.url = options.url
    }

    if (options.accountId !== undefined) {
      this.where.push('"VideoChannelModel"."accountId" = :accountId')
      this.replacements.accountId = options.accountId
    }

    if (options.nameAndHost) {
      const { name, host } = options.nameAndHost

      this.where.push('lower("Actor"."preferredUsername") = :preferredUsername')
      this.replacements.preferredUsername = name.toLowerCase()

      if (host) {
        this.where.push('"Actor->Server"."host" = :host')
        this.replacements.host = host
      } else {
        this.where.push('"Actor"."serverId" IS NULL')
      }
    }
  }
}
