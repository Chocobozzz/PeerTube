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
  MActorFollowFollowingHost,
  MActorFollowFormattable,
  MActorFollowSubscriptions
} from '@server/types/models/index.js'
import difference from 'lodash-es/difference.js'
import { Attributes, FindOptions, IncludeOptions, Includeable, Op, QueryTypes, Transaction, WhereAttributeHash } from 'sequelize'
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
  SORTABLE_COLUMNS,
  USER_EXPORT_MAX_ITEMS
} from '../../initializers/constants.js'
import { AccountModel } from '../account/account.js'
import { ServerModel } from '../server/server.js'
import { SequelizeModel, buildSQLAttributes, createSafeIn, getSubscriptionSort, searchAttribute, throwIfNotValid } from '../shared/index.js'
import { doesExist } from '../shared/query.js'
import { VideoChannelModel } from '../video/video-channel.js'
import { ActorFollowerInboxesCache } from './actor-follower-inboxes-cache.js'
import { ActorModel, unusedActorAttributesForAPI } from './actor.js'
import { InstanceListFollowersQueryBuilder, ListFollowersOptions } from './sql/instance-list-followers-query-builder.js'
import { InstanceListFollowingQueryBuilder, ListFollowingOptions } from './sql/instance-list-following-query-builder.js'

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

    return afterCommitIfTransaction(options.transaction, () => {
      if (by !== 0) ActorFollowerInboxesCache.Instance.invalidate(instance.targetActorId)

      return Promise.all([
        ActorModel.recalculateFollowsCount({ ofId: instance.actorId, type: 'following', by }),
        ActorModel.recalculateFollowsCount({ ofId: instance.targetActorId, type: 'followers', by })
      ])
    })
  }

  @AfterUpdate
  static incrementOrDecrementFollowerAndFollowingCount (instance: ActorFollowModel, options: any) {
    let by = 0

    if (instance.previous('state') !== 'accepted' && instance.state === 'accepted') by = 1
    else if (instance.previous('state') === 'accepted' && instance.state !== 'accepted') by = -1

    return afterCommitIfTransaction(options.transaction, () => {
      if (by !== 0) ActorFollowerInboxesCache.Instance.invalidate(instance.targetActorId)

      return Promise.all([
        ActorModel.recalculateFollowsCount({ ofId: instance.actorId, type: 'following', by }),
        ActorModel.recalculateFollowsCount({ ofId: instance.targetActorId, type: 'followers', by })
      ])
    })
  }

  @AfterDestroy
  static decrementFollowerAndFollowingCount (instance: ActorFollowModel, options: any) {
    let by = 0

    if (instance.state === 'accepted') by = -1

    return afterCommitIfTransaction(options.transaction, () => {
      if (by !== 0) ActorFollowerInboxesCache.Instance.invalidate(instance.targetActorId)

      return Promise.all([
        ActorModel.recalculateFollowsCount({ ofId: instance.actorId, type: 'following', by }),
        ActorModel.recalculateFollowsCount({ ofId: instance.targetActorId, type: 'followers', by })
      ])
    })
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

  static loadByActorAndTarget (actorId: number, targetActorId: number, t?: Transaction): Promise<MActorFollowActorsDefault> {
    const query = {
      where: {
        actorId,
        targetActorId
      },
      include: [
        {
          model: ActorModel,
          required: true,
          as: 'ActorFollower'
        },
        {
          model: ActorModel,
          required: true,
          as: 'ActorFollowing'
        }
      ],
      transaction: t
    }

    return ActorFollowModel.findOne(query)
  }

  static loadByUrl (url: string, t?: Transaction): Promise<MActorFollowActorsDefault> {
    const query = {
      where: {
        url
      },
      include: [
        {
          model: ActorModel,
          required: true,
          as: 'ActorFollower'
        },
        {
          model: ActorModel,
          required: true,
          as: 'ActorFollowing'
        }
      ],
      transaction: t
    }

    return ActorFollowModel.findOne(query)
  }

  static loadByActorAndTargetNameAndHostForAPI (options: {
    actorId: number
    targetName: string
    targetHost: string
    state?: FollowState
    transaction?: Transaction
  }): Promise<MActorFollowActorsDefaultSubscription> {
    const { actorId, targetHost, targetName, state, transaction } = options

    const actorFollowingPartInclude: IncludeOptions = {
      model: ActorModel,
      required: true,
      as: 'ActorFollowing',
      where: ActorModel.wherePreferredUsername(targetName),
      include: [
        {
          model: VideoChannelModel.unscoped(),
          required: false
        }
      ]
    }

    if (targetHost === null) {
      actorFollowingPartInclude.where['serverId'] = null
    } else {
      actorFollowingPartInclude.include.push({
        model: ServerModel,
        required: true,
        where: {
          host: targetHost
        }
      })
    }

    const where: WhereAttributeHash<Attributes<ActorFollowModel>> = { actorId }
    if (state) where.state = state

    const query: FindOptions<Attributes<ActorFollowModel>> = {
      where,
      include: [
        actorFollowingPartInclude,
        {
          model: ActorModel,
          required: true,
          as: 'ActorFollower'
        }
      ],
      transaction
    }

    return ActorFollowModel.findOne(query)
  }

  static listSubscriptionsOf (actorId: number, targets: { name: string, host?: string }[]): Promise<MActorFollowFollowingHost[]> {
    const whereTab = targets
      .map(t => {
        if (t.host) {
          return {
            [Op.and]: [
              ActorModel.wherePreferredUsername(t.name),
              { $host$: t.host }
            ]
          }
        }

        return {
          [Op.and]: [
            ActorModel.wherePreferredUsername(t.name),
            { $serverId$: null }
          ]
        }
      })

    const query = {
      attributes: [ 'id' ],
      where: {
        [Op.and]: [
          {
            [Op.or]: whereTab
          },
          {
            state: 'accepted',
            actorId
          }
        ]
      },
      include: [
        {
          attributes: [ 'preferredUsername' ],
          model: ActorModel.unscoped(),
          required: true,
          as: 'ActorFollowing',
          include: [
            {
              attributes: [ 'host' ],
              model: ServerModel.unscoped(),
              required: false
            }
          ]
        }
      ]
    }

    return ActorFollowModel.findAll(query)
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

  static listSubscriptionsForApi (options: {
    actorId: number
    start: number
    count: number
    sort: string
    search?: string
  }) {
    const { actorId, start, count, sort } = options
    const where = {
      state: 'accepted',
      actorId
    }

    if (options.search) {
      Object.assign(where, {
        [Op.or]: [
          searchAttribute(options.search, '$ActorFollowing.preferredUsername$'),
          searchAttribute(options.search, '$ActorFollowing.VideoChannel.name$')
        ]
      })
    }

    const getQuery = (forCount: boolean) => {
      let channelInclude: Includeable[] = []

      if (forCount !== true) {
        channelInclude = [
          {
            attributes: {
              exclude: unusedActorAttributesForAPI
            },
            model: ActorModel,
            required: true
          },
          {
            model: AccountModel.unscoped(),
            required: true,
            include: [
              {
                attributes: {
                  exclude: unusedActorAttributesForAPI
                },
                model: ActorModel,
                required: true
              }
            ]
          }
        ]
      }

      return {
        attributes: forCount === true
          ? []
          : SORTABLE_COLUMNS.USER_SUBSCRIPTIONS.filter(s => s !== 'channelUpdatedAt'),
        distinct: true,
        offset: start,
        limit: count,
        order: getSubscriptionSort(sort),
        where,
        include: [
          {
            attributes: [ 'id' ],
            model: ActorModel.unscoped(),
            as: 'ActorFollowing',
            required: true,
            include: [
              {
                model: VideoChannelModel.unscoped(),
                required: true,
                include: channelInclude
              }
            ]
          }
        ]
      }
    }

    return Promise.all([
      ActorFollowModel.count(getQuery(true)),
      ActorFollowModel.findAll<MActorFollowSubscriptions>(getQuery(false))
    ]).then(([ total, rows ]) => ({
      total,
      data: rows.map(r => r.ActorFollowing.VideoChannel)
    }))
  }

  static async keepUnfollowedInstance (hosts: string[]) {
    const followerId = (await getServerActor()).id

    const query = {
      attributes: [ 'id' ],
      where: {
        actorId: followerId
      },
      include: [
        {
          attributes: [ 'id' ],
          model: ActorModel.unscoped(),
          required: true,
          as: 'ActorFollowing',
          where: {
            preferredUsername: SERVER_ACTOR_NAME
          },
          include: [
            {
              attributes: [ 'host' ],
              model: ServerModel.unscoped(),
              required: true,
              where: {
                host: {
                  [Op.in]: hosts
                }
              }
            }
          ]
        }
      ]
    }

    const res = await ActorFollowModel.findAll(query)
    const followedHosts = res.map(row => row.ActorFollowing.Server.host)

    return difference(hosts, followedHosts)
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

  // Read outside the caller transaction: the result is cached for all callers, so it must only contain committed follows
  static listAcceptedFollowerSharedInboxUrls (actorIds: number[]) {
    return ActorFollowerInboxesCache.Instance.list(actorIds, missingActorIds => {
      // Some remote actors (for example GoToSocial) don't expose a shared inbox, so fall back to their individual inbox
      const inboxUrlExpr = 'COALESCE("follower"."sharedInboxUrl", "follower"."inboxUrl")'

      const query = `SELECT DISTINCT "actorFollow"."targetActorId" AS "actorId", ${inboxUrlExpr} AS "inboxUrl" ` +
        `FROM "actorFollow" ` +
        `INNER JOIN "actor" "follower" ON "follower"."id" = "actorFollow"."actorId" ` +
        `WHERE "actorFollow"."targetActorId" = ANY ($actorIds) AND "actorFollow"."state" = 'accepted' AND ${inboxUrlExpr} IS NOT NULL`

      return ActorFollowModel.sequelize.query<{ actorId: number, inboxUrl: string }>(query, {
        bind: { actorIds: missingActorIds },
        type: QueryTypes.SELECT
      })
    })
  }

  static async listAcceptedFollowersForExport (targetActorId: number) {
    const data = await ActorFollowModel.findAll({
      where: {
        state: 'accepted',
        targetActorId
      },
      include: [
        {
          attributes: [ 'preferredUsername', 'url' ],
          model: ActorModel.unscoped(),
          required: true,
          as: 'ActorFollower',
          include: [
            {
              attributes: [ 'host' ],
              model: ServerModel.unscoped(),
              required: false
            }
          ]
        }
      ],
      limit: USER_EXPORT_MAX_ITEMS
    })

    return data.map(f => ({
      createdAt: f.createdAt,
      followerHandle: f.ActorFollower.getFullIdentifier(),
      followerUrl: f.ActorFollower.url
    }))
  }

  // ---------------------------------------------------------------------------

  static listAcceptedFollowingUrlsForApi (actorIds: number[], t: Transaction, start?: number, count?: number) {
    return ActorFollowModel.createListAcceptedFollowForApiQuery({ type: 'following', actorIds, t, start, count })
      .then(({ data, total }) => ({ total, data: data.map(d => d.selectionUrl) }))
  }

  static async listAcceptedFollowingForExport (actorId: number) {
    const data = await ActorFollowModel.findAll({
      where: {
        state: 'accepted',
        actorId
      },
      include: [
        {
          attributes: [ 'preferredUsername', 'url' ],
          model: ActorModel.unscoped(),
          required: true,
          as: 'ActorFollowing',
          include: [
            {
              attributes: [ 'host' ],
              model: ServerModel.unscoped(),
              required: false
            }
          ]
        }
      ],
      limit: USER_EXPORT_MAX_ITEMS
    })

    return data.map(f => ({
      createdAt: f.createdAt,
      followingHandle: f.ActorFollowing.getFullIdentifier(),
      followingUrl: f.ActorFollowing.url
    }))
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

  static updateScore (inboxUrl: string, value: number, t?: Transaction) {
    const query = 'UPDATE "actorFollow" SET "score" = LEAST("score" + $value, $maxScore) ' +
      'WHERE id IN (' +
      'SELECT "actorFollow"."id" FROM "actorFollow" ' +
      'INNER JOIN "actor" ON "actor"."id" = "actorFollow"."actorId" ' +
      'WHERE "actor"."inboxUrl" = $inboxUrl OR "actor"."sharedInboxUrl" = $inboxUrl' +
      ')'

    const options = {
      bind: {
        inboxUrl,
        maxScore: ACTOR_FOLLOW_SCORE.MAX,
        value
      },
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
