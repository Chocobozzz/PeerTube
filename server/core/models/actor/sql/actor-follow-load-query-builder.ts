import { FollowState } from '@peertube/peertube-models'
import { AbstractRunQuery, ModelBuilder } from '@server/models/shared/index.js'
import { buildJSONAssociation, getFullActorJSONQuery } from '@server/models/shared/sql/json-query-helpers.js'
import { Sequelize, Transaction } from 'sequelize'
import type { ActorFollowModel } from '../actor-follow.js'
import { ActorFollowTableAttributes } from './shared/actor-follow-table-attributes.js'

export interface LoadActorFollowOptions {
  url?: string

  actorId?: number
  targetActorId?: number

  // Case insensitive. host === null for a local actor
  targetNameAndHost?: { name: string, host: string | null }

  state?: FollowState

  transaction?: Transaction
}

/**
 * Load a follow with its follower and its following (+ servers, avatars, and the channel id of the following if any)
 */

export class ActorFollowLoadQueryBuilder extends AbstractRunQuery {
  private readonly tableAttributes = new ActorFollowTableAttributes()

  private join = ''
  private readonly where: string[] = []

  constructor (protected readonly sequelize: Sequelize) {
    super(sequelize)
  }

  async queryOne (options: LoadActorFollowOptions) {
    this.buildQuery(options)

    const results = await this.runQuery({ nest: true, transaction: options.transaction })
    const rows = new ModelBuilder<ActorFollowModel>(this.sequelize).createModels(results, 'ActorFollow')

    return rows[0] ?? null
  }

  // ---------------------------------------------------------------------------

  private buildQuery (options: LoadActorFollowOptions) {
    this.buildWhere(options)

    if (this.where.length === 0) throw new Error('Cannot load an actor follow without filter')

    const attributes = [
      this.tableAttributes.getFollowAttributes(),

      buildJSONAssociation('ActorFollower', getFullActorJSONQuery('"actor"."id" = "ActorFollowModel"."actorId"')),

      buildJSONAssociation(
        'ActorFollowing',
        getFullActorJSONQuery('"actor"."id" = "ActorFollowModel"."targetActorId"', {
          VideoChannel: { table: 'videoChannel', attributes: [ 'id' ], where: '"videoChannel"."id" = "actor"."videoChannelId"' }
        })
      )
    ]

    this.query = `${this.buildSelect(attributes)} ` +
      `FROM "actorFollow" AS "ActorFollowModel" ` +
      `${this.join} ` +
      `WHERE ${this.where.join(' AND ')} ` +
      `LIMIT 1`
  }

  private buildWhere (options: LoadActorFollowOptions) {
    for (const key of [ 'url', 'actorId', 'targetActorId', 'state' ] as const) {
      if (options[key] === undefined) continue

      this.where.push(`"ActorFollowModel"."${key}" = :${key}`)
      this.replacements[key] = options[key]
    }

    if (options.targetNameAndHost) {
      const { name, host } = options.targetNameAndHost

      this.join += 'INNER JOIN "actor" "target" ON "target"."id" = "ActorFollowModel"."targetActorId" '

      this.where.push('lower("target"."preferredUsername") = :targetName')
      this.replacements.targetName = name.toLowerCase()

      if (host) {
        this.join += 'INNER JOIN "server" "targetServer" ON "targetServer"."id" = "target"."serverId" '

        this.where.push('"targetServer"."host" = :targetHost')
        this.replacements.targetHost = host
      } else {
        this.where.push('"target"."serverId" IS NULL')
      }
    }
  }
}
