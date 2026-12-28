import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildLikeSearch } from '@server/models/shared/query.js'
import { buildJSONAssociation, getFullAccountJSONQuery, getFullActorJSONQuery } from '@server/models/shared/sql/json-query-helpers.js'
import { VideoChannelModel } from '@server/models/video/video-channel.js'
import { Sequelize } from 'sequelize'

export interface ListSubscriptionsOptions extends AbstractListQueryOptions {
  actorId: number
  search?: string
}

/**
 * List channels followed by an actor
 */

export class SubscriptionListQueryBuilder extends AbstractListQuery {
  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListSubscriptionsOptions
  ) {
    super(sequelize, { modelName: 'ActorFollowModel', tableName: 'actorFollow' }, options)
  }

  // ---------------------------------------------------------------------------

  protected buildSubQueryWhere () {
    this.subQueryJoin = 'INNER JOIN "actor" ON "actor"."id" = "ActorFollowModel"."targetActorId" ' +
      'INNER JOIN "videoChannel" ON "videoChannel"."id" = "actor"."videoChannelId" '

    this.subQueryWhere = `WHERE "ActorFollowModel"."actorId" = :actorId AND "ActorFollowModel"."state" = 'accepted' `
    this.replacements.actorId = this.options.actorId

    if (this.options.search) {
      this.subQueryWhere += 'AND ("actor"."preferredUsername" ILIKE :search OR "videoChannel"."name" ILIKE :search) '
      this.replacements.search = buildLikeSearch(this.options.search)
    }
  }

  protected buildSubQueryJoin () {
    // Also needed by the count query: see buildSubQueryWhere()
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [
      '"ActorFollowModel"."id"',
      '"ActorFollowModel"."createdAt"',
      '"ActorFollowModel"."targetActorId"',
      '"videoChannel"."updatedAt" AS "channelUpdatedAt"'
    ]
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
    // Associations are built in JSON
  }

  protected buildQueryAttributes () {
    this.attributes.push(
      buildJSONAssociation('ActorFollowing', {
        table: 'actor',
        attributes: [ 'id' ],
        where: '"actor"."id" = "ActorFollowModel"."targetActorId"',
        required: {
          VideoChannel: {
            table: 'videoChannel',
            attributes: Object.keys(VideoChannelModel.getAttributes()),
            where: '"videoChannel"."id" = "actor"."videoChannelId"',
            required: {
              Actor: getFullActorJSONQuery('"actor"."videoChannelId" = "videoChannel"."id"'),
              Account: getFullAccountJSONQuery('"videoChannel"."accountId"')
            }
          }
        }
      })
    )
  }

  // ---------------------------------------------------------------------------

  protected getCalculatedAttributes () {
    return [ 'channelUpdatedAt' ]
  }
}
