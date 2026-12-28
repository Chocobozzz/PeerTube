import { pick } from '@peertube/peertube-core-utils'
import { ActorFollow, type FollowState } from '@peertube/peertube-models'
import { isTestInstance } from '@peertube/peertube-node-utils'
import { isActivityPubUrlValid } from '@server/helpers/custom-validators/activitypub/misc.js'
import { afterCommitIfTransaction, runQueryTasks } from '@server/helpers/database-utils.js'
import { getServerActor } from '@server/models/application/application.js'
import {
  MActor,
  MActorFollowActors,
  MActorFollowActorsDefault,
  MActorFollowActorsDefaultSubscription,
  MActorFollowFormattable,
  MActorFollowSubscriptions
} from '@server/types/models/index.js'
import difference from 'lodash-es/difference.js'
import { Op, QueryTypes, Transaction } from 'sequelize'
import {
  AfterCreate,
  AfterDestroy,
  AfterUpdate,
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  Is,
  IsInt,
  Max,
  Table,
  UpdatedAt
} from 'sequelize-typescript'
import { createLogger } from '../../helpers/logger.js'
import {
  ACTOR_FOLLOW_SCORE,
  CONSTRAINTS_FIELDS,
  FOLLOW_STATES,
  SERVER_ACTOR_NAME,
  USER_EXPORT_MAX_ITEMS,
  WEBSERVER
} from '../../initializers/constants.js'
import { SequelizeModel, buildSQLAttributes, createSafeIn, throwIfNotValid } from '../shared/index.js'
import { doesExist } from '../shared/query.js'
import { ActorFollowerInboxesCache } from './actor-follower-inboxes-cache.js'
import { ActorModel } from './actor.js'
import { ActorFollowLoadQueryBuilder } from './sql/actor-follow-load-query-builder.js'
import { InstanceListFollowersQueryBuilder, ListFollowersOptions } from './sql/instance-list-followers-query-builder.js'
import { InstanceListFollowingQueryBuilder, ListFollowingOptions } from './sql/instance-list-following-query-builder.js'
import { ListSubscriptionsOptions, SubscriptionListQueryBuilder } from './sql/subscription-list-query-builder.js'

const logger = createLogger()

@Table({
  tableName: 'actorFollow',
  indexes: [
    {
      fields: [ 'actorId' ]
    },
    {
      fields: [ 'targetActorId' ]
    },
    {
      fields: [ 'actorId', 'targetActorId' ],
      unique: true
    },
    // Used to count followers/following of local actors
    {
      name: 'actor_follow_actor_id_accepted',
      fields: [ 'actorId' ],
      where: {
        state: 'accepted'
      }
    },
    {
      name: 'actor_follow_target_actor_id_accepted',
      fields: [ 'targetActorId' ],
      where: {
        state: 'accepted'
      }
    },
    {
      fields: [ 'score' ]
    },
    {
      fields: [ 'url' ],
      unique: true
    }
  ]
})
export class ActorFollowModel extends SequelizeModel<ActorFollowModel> {
  @AllowNull(false)
  @Column(DataType.ENUM(...Object.values(FOLLOW_STATES)))
  declare state: FollowState

  @AllowNull(false)
  @Default(ACTOR_FOLLOW_SCORE.BASE)
  @IsInt
  @Max(ACTOR_FOLLOW_SCORE.MAX)
  @Column
  declare score: number

  // Allow null because we added this column in PeerTube v3, and don't want to generate fake URLs of remote follows
  @AllowNull(true)
  @Is('ActorFollowUrl', value => throwIfNotValid(value, isActivityPubUrlValid, 'url'))
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.COMMONS.URL.max))
  declare url: string

  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @ForeignKey(() => ActorModel)
  @Column
  declare actorId: number

  @BelongsTo(() => ActorModel, {
    foreignKey: {
      name: 'actorId',
      allowNull: false
    },
    as: 'ActorFollower',
    onDelete: 'CASCADE'
  })
  declare ActorFollower: Awaited<ActorModel>

  @ForeignKey(() => ActorModel)
  @Column
  declare targetActorId: number

  @BelongsTo(() => ActorModel, {
    foreignKey: {
      name: 'targetActorId',
      allowNull: false
    },
    as: 'ActorFollowing',
    onDelete: 'CASCADE'
  })
  declare ActorFollowing: Awaited<ActorModel>

  @AfterCreate
  static incrementFollowerAndFollowingCount (instance: ActorFollowModel, options: any) {
    let by = 0

    if (instance.state === 'accepted') by = 1

    return updateFollowsCount(instance, by, options.transaction)
  }

  @AfterUpdate
  static incrementOrDecrementFollowerAndFollowingCount (instance: ActorFollowModel, options: any) {
    let by = 0

    if (instance.previous('state') !== 'accepted' && instance.state === 'accepted') by = 1
    else if (instance.previous('state') === 'accepted' && instance.state !== 'accepted') by = -1

    return updateFollowsCount(instance, by, options.transaction)
  }

  @AfterDestroy
  static decrementFollowerAndFollowingCount (instance: ActorFollowModel, options: any) {
    let by = 0

    if (instance.state === 'accepted') by = -1

    return updateFollowsCount(instance, by, options.transaction)
  }

  // ---------------------------------------------------------------------------

  static getSQLAttributes (tableName: string, aliasPrefix = '') {
    return buildSQLAttributes({
      model: this,
      tableName,
      aliasPrefix
    })
  }

  // ---------------------------------------------------------------------------

  /*
   * @deprecated Use `findOrCreateCustom` instead
   */
  static findOrCreate (): any {
    throw new Error('Must not be called')
  }

  // findOrCreate has issues with actor follow hooks
  static async findOrCreateCustom (options: {
    byActor: MActor
    targetActor: MActor
    activityId: string
    state: FollowState
    transaction: Transaction
  }): Promise<[MActorFollowActors, boolean]> {
    const { byActor, targetActor, activityId, state, transaction } = options

    let created = false
    let actorFollow: MActorFollowActors = await ActorFollowModel.loadByActorAndTarget(byActor.id, targetActor.id, transaction)

    if (!actorFollow) {
      created = true

      actorFollow = await ActorFollowModel.create({
        actorId: byActor.id,
        targetActorId: targetActor.id,
        url: activityId,

        state
      }, { transaction })

      actorFollow.ActorFollowing = targetActor
      actorFollow.ActorFollower = byActor
    }

    return [ actorFollow, created ]
  }

  // Remove actor follows with a score of 0 (too many requests where they were unreachable)
  static async removeBadActorFollows () {
    const actorFollows = await ActorFollowModel.listBadActorFollows()

    const actorFollowsRemovePromises = actorFollows.map(actorFollow => actorFollow.destroy())
    await Promise.all(actorFollowsRemovePromises)

    const numberOfActorFollowsRemoved = actorFollows.length

    if (numberOfActorFollowsRemoved) logger.info('Removed bad %d actor follows.', numberOfActorFollowsRemoved)
  }

  static isFollowedBy (actorId: number, followerActorId: number) {
    const query = `SELECT 1 FROM "actorFollow" ` +
      `WHERE "actorId" = $followerActorId AND "targetActorId" = $actorId AND "state" = 'accepted' ` +
      `LIMIT 1`

    return doesExist({ sequelize: this.sequelize, query, bind: { actorId, followerActorId } })
  }

  static isFollowedByLocalActor (actorId: number) {
    const query = `SELECT 1 FROM "actorFollow" ` +
      `INNER JOIN "actor" "follower" ON "follower"."id" = "actorFollow"."actorId" AND "follower"."serverId" IS NULL ` +
      `WHERE "actorFollow"."targetActorId" = $actorId AND "actorFollow"."state" = 'accepted' ` +
      `LIMIT 1`

    return doesExist({ sequelize: this.sequelize, query, bind: { actorId } })
  }

  static isHostFollowedByLocalActor (host: string) {
    const query = `SELECT 1 FROM "actorFollow" ` +
      `INNER JOIN "actor" "follower" ON "follower"."id" = "actorFollow"."actorId" AND "follower"."serverId" IS NULL ` +
      `INNER JOIN "actor" "following" ON "following"."id" = "actorFollow"."targetActorId" ` +
      `INNER JOIN "server" ON "server"."id" = "following"."serverId" ` +
      `WHERE "server"."host" = $host AND "actorFollow"."state" = 'accepted' ` +
      `LIMIT 1`

    return doesExist({ sequelize: this.sequelize, query, bind: { host } })
  }

  static loadByActorAndTarget (actorId: number, targetActorId: number, transaction?: Transaction): Promise<MActorFollowActorsDefault> {
    return new ActorFollowLoadQueryBuilder(this.sequelize).queryOne({ actorId, targetActorId, transaction })
  }

  static loadByUrl (url: string, transaction?: Transaction): Promise<MActorFollowActorsDefault> {
    return new ActorFollowLoadQueryBuilder(this.sequelize).queryOne({ url, transaction })
  }

  static loadByActorAndTargetNameAndHostForAPI (options: {
    actorId: number
    targetName: string
    targetHost: string
    state?: FollowState
    transaction?: Transaction
  }): Promise<MActorFollowActorsDefaultSubscription> {
    const { targetName, targetHost } = options

    return new ActorFollowLoadQueryBuilder(this.sequelize).queryOne({
      ...pick(options, [ 'actorId', 'state', 'transaction' ]),

      targetNameAndHost: { name: targetName, host: targetHost }
    })
  }

  // Returned host is null for local actors
  static listSubscriptionsOf (
    actorId: number,
    targets: { name: string, host?: string }[]
  ): Promise<{ name: string, host: string | null }[]> {
    if (targets.length === 0) return Promise.resolve([])

    const query = 'SELECT "following"."preferredUsername" AS "name", "server"."host" ' +
      'FROM "actorFollow" ' +
      'INNER JOIN "actor" "following" ON "following"."id" = "actorFollow"."targetActorId" ' +
      'LEFT JOIN "server" ON "server"."id" = "following"."serverId" ' +
      `WHERE "actorFollow"."actorId" = :actorId AND "actorFollow"."state" = 'accepted' ` +
      // Local actors don't have a host
      'AND (lower("following"."preferredUsername"), COALESCE("server"."host", \'\')) IN (:targets)'

    return this.sequelize.query(query, {
      replacements: { actorId, targets: targets.map(t => [ t.name.toLowerCase(), t.host || '' ]) },
      type: QueryTypes.SELECT
    })
  }

  static listInstanceFollowingForApi (options: ListFollowingOptions) {
    return Promise.all([
      new InstanceListFollowingQueryBuilder(this.sequelize, options).count(),
      new InstanceListFollowingQueryBuilder(this.sequelize, options).list<MActorFollowFormattable>()
    ]).then(([ total, data ]) => ({ total, data }))
  }

  static listFollowersForApi (options: ListFollowersOptions) {
    return Promise.all([
      new InstanceListFollowersQueryBuilder(this.sequelize, options).count(),
      new InstanceListFollowersQueryBuilder(this.sequelize, options).list<MActorFollowFormattable>()
    ]).then(([ total, data ]) => ({ total, data }))
  }

  static listSubscriptionsForApi (options: ListSubscriptionsOptions) {
    return Promise.all([
      new SubscriptionListQueryBuilder(this.sequelize, options).count(),
      new SubscriptionListQueryBuilder(this.sequelize, options).list<ActorFollowModel>() as Promise<MActorFollowSubscriptions[]>
    ]).then(([ total, rows ]) => ({
      total,
      data: rows.map(r => r.ActorFollowing.VideoChannel)
    }))
  }

  static async keepUnfollowedInstance (hosts: string[]) {
    if (hosts.length === 0) return []

    const query = 'SELECT "server"."host" FROM "actorFollow" ' +
      'INNER JOIN "actor" "following" ON "following"."id" = "actorFollow"."targetActorId" ' +
      'INNER JOIN "server" ON "server"."id" = "following"."serverId" ' +
      'WHERE "actorFollow"."actorId" = :followerId AND "following"."preferredUsername" = :serverActorName AND "server"."host" IN (:hosts)'

    const rows = await this.sequelize.query<{ host: string }>(query, {
      replacements: { followerId: (await getServerActor()).id, serverActorName: SERVER_ACTOR_NAME, hosts },
      type: QueryTypes.SELECT
    })

    return difference(hosts, rows.map(r => r.host))
  }

  static listOutgoingStaleForResend (options: {
    olderThan: Date
    limit: number
  }) {
    const { olderThan, limit } = options

    return ActorFollowModel.findAll<MActorFollowActors>({
      logging: !isTestInstance(),
      where: {
        state: {
          [Op.in]: [ 'pending', 'accepted' ]
        },
        updatedAt: {
          [Op.lt]: olderThan
        }
      },
      include: [
        {
          model: ActorModel.unscoped(),
          required: true,
          as: 'ActorFollower',
          where: {
            serverId: null
          }
        },
        {
          model: ActorModel.unscoped(),
          required: true,
          as: 'ActorFollowing',
          where: {
            serverId: {
              [Op.ne]: null
            }
          }
        }
      ],
      order: [ [ 'updatedAt', 'ASC' ] ],
      limit
    })
  }

  // ---------------------------------------------------------------------------

  static listAcceptedFollowerUrlsForAP (actorIds: number[], t: Transaction, start?: number, count?: number) {
    return ActorFollowModel.createListAcceptedFollowForApiQuery({ type: 'followers', actorIds, t, start, count })
      .then(({ data, total }) => ({ total, data: data.map(d => d.selectionUrl) }))
  }

  static listAcceptedFollowerSharedInboxUrls (actorIds: number[], t?: Transaction) {
    return ActorFollowerInboxesCache.Instance.list(actorIds, (missingActorIds, transaction) => {
      // Some remote actors (for example GoToSocial) don't expose a shared inbox, so fall back to their individual inbox
      const inboxUrlExpr = 'COALESCE("follower"."sharedInboxUrl", "follower"."inboxUrl")'

      const query = `SELECT DISTINCT "actorFollow"."targetActorId" AS "actorId", ${inboxUrlExpr} AS "inboxUrl" ` +
        `FROM "actorFollow" ` +
        `INNER JOIN "actor" "follower" ON "follower"."id" = "actorFollow"."actorId" ` +
        `WHERE "actorFollow"."targetActorId" = ANY ($actorIds) AND "actorFollow"."state" = 'accepted' AND ${inboxUrlExpr} IS NOT NULL`

      return ActorFollowModel.sequelize.query<{ actorId: number, inboxUrl: string }>(query, {
        bind: { actorIds: missingActorIds },
        type: QueryTypes.SELECT,
        transaction
      })
    }, t)
  }

  static invalidateFollowerInboxesCache (followedActorIds: number[]) {
    for (const actorId of followedActorIds) {
      ActorFollowerInboxesCache.Instance.invalidate(actorId)
    }
  }

  static async listAcceptedFollowedActorIds (followerActorId: number, transaction?: Transaction) {
    const query = 'SELECT "targetActorId" FROM "actorFollow" ' +
      `WHERE "actorId" = $followerActorId AND "state" = 'accepted'`

    const rows = await this.sequelize.query<{ targetActorId: number }>(query, {
      bind: { followerActorId },
      type: QueryTypes.SELECT,
      transaction
    })

    return rows.map(r => r.targetActorId)
  }

  static async listAcceptedFollowersForExport (targetActorId: number) {
    const rows = await this.listAcceptedForExport({ actorId: targetActorId, type: 'followers' })

    return rows.map(r => ({ createdAt: r.createdAt, followerHandle: r.handle, followerUrl: r.url }))
  }

  // ---------------------------------------------------------------------------

  static listAcceptedFollowingUrlsForApi (actorIds: number[], t: Transaction, start?: number, count?: number) {
    return ActorFollowModel.createListAcceptedFollowForApiQuery({ type: 'following', actorIds, t, start, count })
      .then(({ data, total }) => ({ total, data: data.map(d => d.selectionUrl) }))
  }

  static async listAcceptedFollowingForExport (actorId: number) {
    const rows = await this.listAcceptedForExport({ actorId, type: 'following' })

    return rows.map(r => ({ createdAt: r.createdAt, followingHandle: r.handle, followingUrl: r.url }))
  }

  private static listAcceptedForExport (options: {
    actorId: number
    type: 'followers' | 'following'
  }) {
    const { actorId, type } = options

    const [ actorColumn, listedActorColumn ] = type === 'followers'
      ? [ 'targetActorId', 'actorId' ]
      : [ 'actorId', 'targetActorId' ]

    const query = 'SELECT "actorFollow"."createdAt", "actor"."url", ' +
      `"actor"."preferredUsername" || '@' || COALESCE("server"."host", :localHost) AS "handle" ` +
      'FROM "actorFollow" ' +
      `INNER JOIN "actor" ON "actor"."id" = "actorFollow"."${listedActorColumn}" ` +
      'LEFT JOIN "server" ON "server"."id" = "actor"."serverId" ' +
      `WHERE "actorFollow"."${actorColumn}" = :actorId AND "actorFollow"."state" = 'accepted' ` +
      'LIMIT :limit'

    return this.sequelize.query<{ createdAt: Date, handle: string, url: string }>(query, {
      replacements: { actorId, localHost: WEBSERVER.HOST, limit: USER_EXPORT_MAX_ITEMS },
      type: QueryTypes.SELECT
    })
  }

  // ---------------------------------------------------------------------------

  static async getStats () {
    const serverActor = await getServerActor()

    const totalInstanceFollowing = await ActorFollowModel.count({
      where: {
        actorId: serverActor.id,
        state: 'accepted'
      }
    })

    const totalInstanceFollowers = await ActorFollowModel.count({
      where: {
        targetActorId: serverActor.id,
        state: 'accepted'
      }
    })

    return {
      totalInstanceFollowing,
      totalInstanceFollowers
    }
  }

  static async updateScoreByFollowerInboxes (inboxUrls: string[], scoreValue: number, t?: Transaction) {
    if (inboxUrls.length === 0) return

    const query = 'UPDATE "actorFollow" SET "score" = LEAST("score" + :scoreValue, :maxScore) ' +
      'WHERE "actorId" IN (' +
      'SELECT "id" FROM "actor" WHERE "inboxUrl" IN (:inboxUrls) OR "sharedInboxUrl" IN (:inboxUrls)' +
      ')'

    const options = {
      replacements: { inboxUrls, scoreValue, maxScore: ACTOR_FOLLOW_SCORE.MAX },
      type: QueryTypes.BULKUPDATE,
      transaction: t
    }

    return ActorFollowModel.sequelize.query(query, options)
  }

  static async updateScoreByFollowingServers (serverIds: number[], scoreValue: number, t?: Transaction) {
    if (serverIds.length === 0) return

    const me = await getServerActor()
    const serverIdsString = createSafeIn(ActorFollowModel.sequelize, serverIds)

    const query = `UPDATE "actorFollow" SET "score" = LEAST("score" + :scoreValue, ${ACTOR_FOLLOW_SCORE.MAX}) ` +
      'WHERE id IN (' +
      'SELECT "actorFollow"."id" FROM "actorFollow" ' +
      'INNER JOIN "actor" ON "actor"."id" = "actorFollow"."targetActorId" ' +
      `WHERE "actorFollow"."actorId" = :followerActorId ` + // I'm the follower
      `AND "actor"."serverId" IN (${serverIdsString})` + // Criteria on followings
      ')'

    const options = {
      type: QueryTypes.BULKUPDATE,
      transaction: t,
      replacements: { scoreValue, followerActorId: me.Account.Actor.id }
    }

    return ActorFollowModel.sequelize.query(query, options)
  }

  private static async createListAcceptedFollowForApiQuery (options: {
    type: 'followers' | 'following'
    actorIds: number[]
    t: Transaction

    start?: number
    count?: number
  }) {
    const { type, actorIds, t, start, count } = options

    let firstJoin: string
    let secondJoin: string

    if (type === 'followers') {
      firstJoin = 'targetActorId'
      secondJoin = 'actorId'
    } else {
      firstJoin = 'actorId'
      secondJoin = 'targetActorId'
    }

    const tasks: (() => Promise<any>)[] = []

    for (const [ index, selection ] of [ '"Follows"."url" AS "selectionUrl"', 'COUNT(*) AS "total"' ].entries()) {
      let query = 'SELECT ' + selection + ' FROM "actor" ' +
        'INNER JOIN "actorFollow" ON "actorFollow"."' + firstJoin + '" = "actor"."id" ' +
        'INNER JOIN "actor" AS "Follows" ON "actorFollow"."' + secondJoin + '" = "Follows"."id" ' +
        `WHERE "actor"."id" = ANY ($actorIds) AND "actorFollow"."state" = 'accepted' AND "Follows"."url" IS NOT NULL `

      // Do not paginate count query
      if (index === 0) {
        if (count !== undefined) query += 'LIMIT ' + count
        if (start !== undefined) query += ' OFFSET ' + start
      }

      const options = {
        bind: { actorIds },
        type: QueryTypes.SELECT,
        transaction: t
      }
      tasks.push(() => ActorFollowModel.sequelize.query(query, options))
    }

    const [ followers, resDataTotal ] = await runQueryTasks(t, tasks)

    return {
      data: followers.map(f => ({ selectionUrl: f.selectionUrl })) as { selectionUrl: string }[],
      total: parseInt(resDataTotal?.[0]?.total || 0, 10)
    }
  }

  private static listBadActorFollows () {
    const query = {
      where: {
        score: {
          [Op.lte]: 0
        }
      },
      logging: false
    }

    return ActorFollowModel.findAll(query)
  }

  toFormattedJSON (this: MActorFollowFormattable): ActorFollow {
    const follower = this.ActorFollower.toFormattedJSON()
    const following = this.ActorFollowing.toFormattedJSON()

    return {
      id: this.id,
      follower,
      following,
      score: this.score,
      state: this.state,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt
    }
  }
}

// ---------------------------------------------------------------------------

function updateFollowsCount (instance: ActorFollowModel, by: number, transaction: Transaction) {
  return afterCommitIfTransaction(transaction, () => {
    if (by !== 0) ActorFollowerInboxesCache.Instance.invalidate(instance.targetActorId)

    return Promise.all([
      ActorModel.recalculateFollowsCount({ ofId: instance.actorId, type: 'following', by }),
      ActorModel.recalculateFollowsCount({ ofId: instance.targetActorId, type: 'followers', by })
    ])
  })
}
