import { AbstractRunQuery, ModelBuilder } from '@server/models/shared/index.js'
import { getActorJoin, getAvatarsJSONJoin } from '@server/models/shared/sql/actor-helpers.js'
import { Sequelize, Transaction } from 'sequelize'
import type { VideoCommentModel } from '../../video-comment.js'
import { VideoCommentTableAttributes } from './video-comment-table-attributes.js'

export interface LoadVideoCommentOptions {
  id?: number
  url?: string

  // Load the parents of this comment, from the oldest to the newest
  parentsOfCommentId?: number

  // With its actor, server and avatars
  includeAccount?: boolean // default false

  // With the ids and URLs of its channel and its owner account
  includeVideo?: boolean // default false

  includeInReplyTo?: boolean // default false

  transaction?: Transaction
}

export class VideoCommentLoadQueryBuilder extends AbstractRunQuery {
  private readonly tableAttributes = new VideoCommentTableAttributes()

  private readonly attributes: string[] = []
  private join = ''
  private readonly where: string[] = []

  constructor (protected readonly sequelize: Sequelize) {
    super(sequelize)
  }

  async queryOne (options: LoadVideoCommentOptions) {
    const rows = await this.queryAll(options)

    return rows[0] ?? null
  }

  async queryAll (options: LoadVideoCommentOptions) {
    this.buildQuery(options)

    const results = await this.runQuery({ nest: true, transaction: options.transaction })

    return new ModelBuilder<VideoCommentModel>(this.sequelize).createModels(results, 'VideoComment')
  }

  // ---------------------------------------------------------------------------

  private buildQuery (options: LoadVideoCommentOptions) {
    this.attributes.push(this.tableAttributes.getVideoCommentAttributes())

    if (options.includeAccount) this.buildAccount()
    if (options.includeVideo) this.buildVideo()
    if (options.includeInReplyTo) this.buildInReplyTo()

    this.buildWhere(options)

    if (this.where.length === 0) throw new Error('Cannot load a video comment without filter')

    this.query = `${this.buildSelect(this.attributes)} ` +
      `FROM "videoComment" AS "VideoCommentModel" ` +
      `${this.join} ` +
      `WHERE ${this.where.join(' AND ')} ` +
      `ORDER BY "VideoCommentModel"."createdAt" ASC, "VideoCommentModel"."id" ASC`
  }

  private buildAccount () {
    this.attributes.push(
      this.tableAttributes.getAccountAttributes(),
      this.tableAttributes.getAccountActorFullAttributes(),
      this.tableAttributes.getAccountServerAttributes(),
      this.tableAttributes.getAccountAvatarAttributes()
    )

    // Deleted comments don't have an account
    this.join += 'LEFT JOIN (' +
      '"account" AS "Account" ' +
      getActorJoin({ base: 'Account->', on: '"Account"."id"', type: 'account', required: true }) +
      ') ON "Account"."id" = "VideoCommentModel"."accountId" ' +
      getAvatarsJSONJoin({
        attributes: this.tableAttributes.getAvatarAttributesJSON(),
        base: 'Account->Actor->',
        on: '"Account->Actor"."id"'
      })
  }

  private buildVideo () {
    this.attributes.push(this.tableAttributes.getVideoAccountIdUrlAttributes())

    this.join += 'INNER JOIN "video" AS "Video" ON "Video"."id" = "VideoCommentModel"."videoId" ' +
      'INNER JOIN "videoChannel" AS "Video->VideoChannel" ON "Video->VideoChannel"."id" = "Video"."channelId" ' +
      'INNER JOIN "actor" AS "Video->VideoChannel->Actor" ' +
      '  ON "Video->VideoChannel->Actor"."videoChannelId" = "Video->VideoChannel"."id" ' +
      'INNER JOIN "account" AS "Video->VideoChannel->Account" ' +
      '  ON "Video->VideoChannel->Account"."id" = "Video->VideoChannel"."accountId" ' +
      'INNER JOIN "actor" AS "Video->VideoChannel->Account->Actor" ' +
      '  ON "Video->VideoChannel->Account->Actor"."accountId" = "Video->VideoChannel->Account"."id" '
  }

  private buildInReplyTo () {
    this.attributes.push(this.tableAttributes.getInReplyToAttributes())

    this.join += 'LEFT JOIN "videoComment" AS "InReplyToVideoComment" ' +
      'ON "InReplyToVideoComment"."id" = "VideoCommentModel"."inReplyToCommentId" '
  }

  private buildWhere (options: LoadVideoCommentOptions) {
    if ('id' in options) {
      this.where.push('"VideoCommentModel"."id" = :id')
      // Same behaviour as findByPk: an undefined id doesn't match any row
      this.replacements.id = options.id ?? null
    }

    if (options.url !== undefined) {
      this.where.push('"VideoCommentModel"."url" = :url')
      this.replacements.url = options.url
    }

    if (options.parentsOfCommentId !== undefined) {
      this.where.push(
        '"VideoCommentModel"."id" IN (' +
          'WITH RECURSIVE "parents" ("id", "inReplyToCommentId") AS (' +
          '  SELECT "id", "inReplyToCommentId" FROM "videoComment" WHERE "id" = :parentsOfCommentId ' +
          '  UNION ' +
          '  SELECT "parent"."id", "parent"."inReplyToCommentId" FROM "videoComment" "parent" ' +
          '  INNER JOIN "parents" ON "parents"."inReplyToCommentId" = "parent"."id"' +
          '  ) SELECT "id" FROM "parents"' +
          ')',
        '"VideoCommentModel"."id" != :parentsOfCommentId'
      )
      this.replacements.parentsOfCommentId = options.parentsOfCommentId
    }
  }
}
