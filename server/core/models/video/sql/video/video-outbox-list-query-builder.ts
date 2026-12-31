import { VideoPrivacyType, VideoStateType } from '@peertube/peertube-models'
import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildJSONAssociation, JSONQuery } from '@server/models/shared/sql/json-query-helpers.js'
import { Sequelize } from 'sequelize'

export interface ListOutboxVideosOptions extends AbstractListQueryOptions {
  actorId: number
  privacyOneOf: VideoPrivacyType[]
  stateOneOf: VideoStateType[]
}

/**
 * List videos published by an account or shared by an actor
 * The outbox is public: videos that must not be federated are excluded from the items but also from the total
 */

export class VideoOutboxListQueryBuilder extends AbstractListQuery {
  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListOutboxVideosOptions
  ) {
    super(sequelize, { modelName: 'VideoModel', tableName: 'video' }, options)
  }

  // ---------------------------------------------------------------------------

  protected buildSubQueryWhere () {
    this.subQueryWhere = 'WHERE "VideoModel"."privacy" IN (:privacyOneOf) ' +
      'AND "VideoModel"."state" IN (:stateOneOf) ' +
      'AND NOT EXISTS (SELECT 1 FROM "videoBlacklist" WHERE "videoBlacklist"."videoId" = "VideoModel"."id") ' +
      'AND "VideoModel"."id" IN (' +
      'SELECT "video"."id" FROM "actor" ' +
      'INNER JOIN "videoChannel" ON "videoChannel"."accountId" = "actor"."accountId" ' +
      'INNER JOIN "video" ON "video"."channelId" = "videoChannel"."id" ' +
      'WHERE "actor"."id" = :actorId ' +
      'UNION ' +
      'SELECT "videoShare"."videoId" FROM "videoShare" WHERE "videoShare"."actorId" = :actorId' +
      ')'

    this.replacements.privacyOneOf = this.options.privacyOneOf
    this.replacements.stateOneOf = this.options.stateOneOf
    this.replacements.actorId = this.options.actorId
  }

  protected buildSubQueryJoin () {
    // empty
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ 'id', 'url', 'privacy', 'createdAt', 'channelId' ].map(a => `"VideoModel"."${a}"`)
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
    // Associations are built in JSON
  }

  protected buildQueryAttributes () {
    this.attributes.push(
      buildJSONAssociation('VideoChannel', {
        table: 'videoChannel',
        attributes: [ 'id', 'name' ],
        where: '"videoChannel"."id" = "VideoModel"."channelId"',
        required: {
          Actor: this.getActorJSONQuery('"actor"."videoChannelId" = "videoChannel"."id"'),
          Account: {
            table: 'account',
            attributes: [ 'id', 'name' ],
            where: '"account"."id" = "videoChannel"."accountId"',
            required: { Actor: this.getActorJSONQuery('"actor"."accountId" = "account"."id"') }
          }
        }
      }),
      // Only the share of this actor
      buildJSONAssociation('VideoShares', {
        table: 'videoShare',
        attributes: [ 'id', 'url' ],
        where: '"videoShare"."videoId" = "VideoModel"."id" AND "videoShare"."actorId" = :actorId',
        multiple: true
      })
    )
  }

  private getActorJSONQuery (where: string): JSONQuery {
    return { table: 'actor', attributes: [ 'id', 'url', 'followersUrl' ], where }
  }
}
