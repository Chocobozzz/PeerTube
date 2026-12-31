import { VideoPlaylistType_Type } from '@peertube/peertube-models'
import { AbstractRunQuery, ModelBuilder } from '@server/models/shared/index.js'
import { getActorJoin, getAvatarsJSONJoin, getChannelJoin } from '@server/models/shared/sql/actor-helpers.js'
import { getThumbnailsJSONJoin } from '@server/models/shared/sql/thumbnail-helpers.js'
import { Model, Sequelize, Transaction } from 'sequelize'
import { VideoPlaylistTableAttributes } from './video-playlist-table-attributes.js'

export interface LoadVideoPlaylistOptions {
  id?: number | string
  uuid?: number | string
  url?: string

  ownerAccountId?: number
  videoChannelId?: number
  type?: VideoPlaylistType_Type

  fetchType: 'summary' | 'full'

  limit?: number

  transaction?: Transaction
}

/**
 * Load playlists with their thumbnails, videos length, owner account and channel
 */
export class VideoPlaylistLoadQueryBuilder extends AbstractRunQuery {
  private readonly tableAttributes = new VideoPlaylistTableAttributes()

  private readonly where: string[] = []

  constructor (protected readonly sequelize: Sequelize) {
    super(sequelize)
  }

  async queryOne<T extends Model> (options: Omit<LoadVideoPlaylistOptions, 'limit'>) {
    const rows = await this.queryAll<T>({ ...options, limit: 1 })

    return rows[0] ?? null
  }

  async queryAll<T extends Model> (options: LoadVideoPlaylistOptions) {
    this.buildQuery(options)

    const results = await this.runQuery({ nest: true, transaction: options.transaction })

    return new ModelBuilder<T>(this.sequelize).createModels(results, 'VideoPlaylist')
  }

  // ---------------------------------------------------------------------------

  private buildQuery (options: LoadVideoPlaylistOptions) {
    this.buildWhere(options)

    if (this.where.length === 0) throw new Error('Cannot load a video playlist without filter')

    this.query = `${this.buildSelect(this.getAttributes(options))} ` +
      `FROM "videoPlaylist" AS "VideoPlaylistModel" ` +
      `${this.getJoin()} ` +
      `WHERE ${this.where.join(' AND ')} ` +
      `ORDER BY "VideoPlaylistModel"."id" ASC`

    if (options.limit) {
      this.query += ` LIMIT :limit`
      this.replacements.limit = options.limit
    }
  }

  private getAttributes (options: LoadVideoPlaylistOptions) {
    const attributes = [
      this.tableAttributes.getVideoPlaylistAttributes(),
      this.tableAttributes.getVideosLengthAttribute(),
      this.tableAttributes.getThumbnailsAttributes(),
      this.tableAttributes.getAccountAvatarAttributes(),
      this.tableAttributes.getChannelAvatarAttributes()
    ]

    if (options.fetchType === 'full') {
      return [
        ...attributes,

        this.tableAttributes.getAccountFullAttributes(),
        this.tableAttributes.getAccountActorFullAttributes(),
        this.tableAttributes.getAccountServerFullAttributes(),

        this.tableAttributes.getChannelFullAttributes(),
        this.tableAttributes.getChannelActorFullAttributes(),
        this.tableAttributes.getChannelServerFullAttributes()
      ]
    }

    return [
      ...attributes,

      this.tableAttributes.getAccountAttributes(),
      this.tableAttributes.getAccountActorAttributes(),
      this.tableAttributes.getAccountServerAttributes(),

      this.tableAttributes.getChannelAttributes(),
      this.tableAttributes.getChannelActorAttributes(),
      this.tableAttributes.getChannelServerAttributes()
    ]
  }

  private getJoin () {
    return 'INNER JOIN "account" "OwnerAccount" ON "OwnerAccount"."id" = "VideoPlaylistModel"."ownerAccountId" ' +
      getActorJoin({ base: 'OwnerAccount->', on: '"OwnerAccount"."id"', type: 'account', required: true }) +
      getChannelJoin({
        on: '"VideoPlaylistModel"."videoChannelId"',
        includeAccount: false,
        includeActors: true,
        includeAvatars: false,
        required: false
      }) +
      getAvatarsJSONJoin({
        attributes: this.tableAttributes.getAvatarAttributesJSON(),
        base: 'OwnerAccount->Actor->',
        on: '"OwnerAccount->Actor"."id"'
      }) +
      getAvatarsJSONJoin({
        attributes: this.tableAttributes.getAvatarAttributesJSON(),
        base: 'VideoChannel->Actor->',
        on: '"VideoChannel->Actor"."id"'
      }) +
      getThumbnailsJSONJoin({
        attributes: this.tableAttributes.getThumbnailAttributesJSON(),
        on: '"VideoPlaylistModel"."id"',
        type: 'playlist'
      })
  }

  private buildWhere (options: LoadVideoPlaylistOptions) {
    for (const key of [ 'id', 'uuid', 'url', 'ownerAccountId', 'videoChannelId', 'type' ] as const) {
      // Don't ignore undefined values: they must throw instead of loading another playlist
      if (!(key in options)) continue

      this.where.push(`"VideoPlaylistModel"."${key}" = :${key}`)
      this.replacements[key] = options[key]
    }
  }
}
