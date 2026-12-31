import { exists } from '@peertube/peertube-core-utils'
import { VideoChannelCollaboratorState, VideoImportStateType } from '@peertube/peertube-models'
import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildLikeSearch } from '@server/models/shared/query.js'
import { getAvatarsJSONJoin, getChannelJoin } from '@server/models/shared/sql/actor-helpers.js'
import { buildJSONAssociation } from '@server/models/shared/sql/json-query-helpers.js'
import { getThumbnailsJSONJoin } from '@server/models/shared/sql/thumbnail-helpers.js'
import { UserModel } from '@server/models/user/user.js'
import { Sequelize } from 'sequelize'
import { VideoImportTableAttributes } from './video-import-table-attributes.js'

export interface ListVideoImportsOptions extends AbstractListQueryOptions {
  id?: number
  videoId?: number

  // Imports of this user or in their channels
  userId?: number
  search?: string
  targetUrl?: string
  videoChannelSyncId?: number
  stateOneOf?: VideoImportStateType[]

  collaborationAccountId?: number

  includeUser?: boolean // default false
}

export class VideoImportListQueryBuilder extends AbstractListQuery {
  private readonly tableAttributes = new VideoImportTableAttributes()

  private builtVideoJoin = false
  private builtTagJoin = false
  private builtChannelCollaboratorsJoin = false
  private builtThumbnailJoin = false
  private builtAccountAvatarJoin = false
  private builtChannelAvatarJoin = false
  private builtChannelSyncJoin = false

  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListVideoImportsOptions
  ) {
    super(sequelize, { modelName: 'VideoImportModel', tableName: 'videoImport' }, options)
  }

  // ---------------------------------------------------------------------------

  protected buildSubQueryWhere () {
    const where: string[] = []

    this.buildVideoJoin()

    if (this.options.collaborationAccountId) {
      this.buildChannelCollaboratorsJoin()

      where.push(
        '(' +
          '"VideoImportModel"."userId" = :userId OR ' +
          '"Video->VideoChannel->VideoChannelCollaborators"."accountId" = :collaborationAccountId OR ' +
          '"Video->VideoChannel->Account"."userId" = :userId' +
          ')'
      )

      this.replacements.collaborationAccountId = this.options.collaborationAccountId
      this.replacements.userId = this.options.userId
    } else if (exists(this.options.userId)) {
      where.push(
        '(' +
          '"VideoImportModel"."userId" = :userId OR ' +
          '"Video->VideoChannel->Account"."userId" = :userId' +
          ')'
      )

      this.replacements.userId = this.options.userId
    }

    if (this.options.id !== undefined) {
      where.push('"VideoImportModel"."id" = :id')

      this.replacements.id = this.options.id
    }

    if (this.options.videoId !== undefined) {
      where.push('"VideoImportModel"."videoId" = :videoId')

      this.replacements.videoId = this.options.videoId
    }

    if (this.options.targetUrl) {
      where.push('"VideoImportModel"."targetUrl" = :targetUrl')

      this.replacements.targetUrl = this.options.targetUrl
    }

    if (this.options.videoChannelSyncId !== undefined) {
      where.push('"VideoImportModel"."videoChannelSyncId" = :videoChannelSyncId')

      this.replacements.videoChannelSyncId = this.options.videoChannelSyncId
    }

    if (this.options.stateOneOf?.length) {
      where.push('"VideoImportModel"."state" IN (:stateOneOf)')

      this.replacements.stateOneOf = this.options.stateOneOf
    }

    if (this.options.search) {
      const escapedLikeSearch = this.sequelize.escape(buildLikeSearch(this.options.search))

      where.push(
        `(` +
          `lower(immutable_unaccent("Video"."name")) LIKE lower(immutable_unaccent(${escapedLikeSearch})) OR ` +
          `lower(immutable_unaccent("VideoImportModel"."targetUrl")) LIKE lower(immutable_unaccent(${escapedLikeSearch})) OR ` +
          `lower(immutable_unaccent("VideoImportModel"."torrentName")) LIKE lower(immutable_unaccent(${escapedLikeSearch})) OR ` +
          `lower(immutable_unaccent("VideoImportModel"."magnetUri")) LIKE lower(immutable_unaccent(${escapedLikeSearch}))` +
          `)`
      )
    }

    if (where.length !== 0) {
      this.subQueryWhere = `WHERE ${where.join(' AND ')}`
    }
  }

  private buildVideoJoin () {
    if (this.builtVideoJoin) return

    this.subQueryJoin += ` LEFT JOIN "video" "Video" ON "Video"."id" = "VideoImportModel"."videoId" ` +
      getChannelJoin({
        base: 'Video->',
        on: '"Video"."channelId"',
        includeAccount: true,
        includeActors: true,
        includeAvatars: false,
        required: false
      })

    this.builtVideoJoin = true
  }

  private buildChannelCollaboratorsJoin () {
    if (this.builtChannelCollaboratorsJoin) return

    this.buildVideoJoin()

    this.subQueryJoin += ' LEFT JOIN "videoChannelCollaborator" "Video->VideoChannel->VideoChannelCollaborators" ' +
      'ON "Video->VideoChannel->VideoChannelCollaborators"."channelId" = "Video->VideoChannel"."id" ' +
      'AND "Video->VideoChannel->VideoChannelCollaborators"."state" = :channelCollaboratorState ' +
      // Ensure we join with max 1 collaborator to not duplicate rows
      'AND "Video->VideoChannel->VideoChannelCollaborators"."accountId" = :collaborationAccountId '

    this.replacements.channelCollaboratorState = VideoChannelCollaboratorState.ACCEPTED
    this.replacements.collaborationAccountId = this.options.collaborationAccountId

    this.builtChannelCollaboratorsJoin = true
  }

  // ---------------------------------------------------------------------------

  private buildThumbnailJoin () {
    if (this.builtThumbnailJoin) return

    this.join += getThumbnailsJSONJoin({
      attributes: this.tableAttributes.getThumbnailAttributesJSON(),
      base: 'Video->',
      on: '"VideoImportModel"."Video.id"',
      type: 'video'
    })

    this.builtThumbnailJoin = true
  }

  private buildTagJoin () {
    if (this.builtTagJoin) return

    this.join += 'LEFT JOIN LATERAL (' +
      `SELECT COALESCE(json_agg(jsonb_build_object(${this.tableAttributes.getVideoTagAttributesJSON()})), '[]'::json) AS "Tags" ` +
      'FROM "tag" WHERE "id" IN (SELECT "tagId" FROM "videoTag" WHERE "videoId" = "VideoImportModel"."Video.id")' +
      ') AS "Video->TagsJSON" ON TRUE '

    this.builtTagJoin = true
  }

  private buildAccountAvatarsJoin () {
    if (this.builtAccountAvatarJoin) return

    this.join += getAvatarsJSONJoin({
      attributes: this.tableAttributes.getAvatarAttributesJSON(),
      base: 'Video->VideoChannel->Account->Actor->',
      on: '"VideoImportModel"."Video.VideoChannel.Account.Actor.id"'
    })

    this.builtAccountAvatarJoin = true
  }

  private buildChannelAvatarsJoin () {
    if (this.builtChannelAvatarJoin) return

    this.join += getAvatarsJSONJoin({
      attributes: this.tableAttributes.getAvatarAttributesJSON(),
      base: 'Video->VideoChannel->Actor->',
      on: '"VideoImportModel"."Video.VideoChannel.Actor.id"'
    })

    this.builtChannelAvatarJoin = true
  }

  private buildChannelSyncJoin () {
    if (this.builtChannelSyncJoin) return

    this.join += ' LEFT JOIN "videoChannelSync" "VideoChannelSync" ON "VideoChannelSync"."id" = "VideoImportModel"."videoChannelSyncId" '

    this.builtChannelSyncJoin = true
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
    this.buildChannelAvatarsJoin()
    this.buildAccountAvatarsJoin()
    this.buildTagJoin()
    this.buildThumbnailJoin()
    this.buildChannelSyncJoin()
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      this.tableAttributes.getVideoTagAttributes(),
      this.tableAttributes.getAccountAvatarAttributes(),
      this.tableAttributes.getChannelAvatarAttributes(),
      this.tableAttributes.getThumbnailAttributes(),
      this.tableAttributes.getChannelSyncAttributes()
    ]

    if (this.options.includeUser) {
      this.attributes.push(
        buildJSONAssociation('User', {
          table: 'user',
          attributes: Object.keys(UserModel.getAttributes()),
          where: '"user"."id" = "VideoImportModel"."userId"'
        })
      )
    }
  }

  protected buildSubQueryJoin () {
    this.buildVideoJoin()
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [
      ...this.subQueryAttributes,

      this.tableAttributes.getVideoImportAttributes(),
      this.tableAttributes.getVideoAttributes(),

      this.tableAttributes.getChannelAttributes(),
      this.tableAttributes.getChannelActorAttributes(),
      this.tableAttributes.getChannelServerAttributes(),

      this.tableAttributes.getAccountAttributes(),
      this.tableAttributes.getAccountActorAttributes(),
      this.tableAttributes.getAccountServerAttributes()
    ]
  }
}
