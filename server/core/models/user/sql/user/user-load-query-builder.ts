import { UserRoleType, VideoChannelCollaboratorState } from '@peertube/peertube-models'
import { AbstractRunQuery, ModelBuilder } from '@server/models/shared/index.js'
import { Sequelize, Transaction } from 'sequelize'
import type { UserModel } from '../../user.js'
import { getUserAccountJoin, getUserNotificationSettingJoin } from './user-sql-helpers.js'
import { UserTableAttributes } from './user-table-attributes.js'

export interface LoadUserFilters {
  id?: number
  username?: string
  usernames?: string[]

  // Already in lower case
  lowerEmail?: string

  lowerPendingEmail?: string

  // Case insensitive
  usernameOrEmail?: string
  pluginAuth?: string
  pluginAuthExternalId?: string
  roles?: UserRoleType[]

  accountId?: number
  accountActorId?: number
  channelActorId?: number
  videoId?: number
  videoImportId?: number
  liveId?: number

  subscribedToActorId?: number
  ownerOrCollaboratorOfChannelId?: number
}

export type LoadUserOptions = LoadUserFilters & {
  // * user: only the user attributes
  // * notification-setting: user + notification settings
  // * account-url: user + account id and actor url
  // * default: user + notification settings + account with its actor, server and avatars
  type: 'user' | 'notification-setting' | 'account-url' | 'default'

  transaction?: Transaction
}

const accountOfChannelJoin = 'INNER JOIN "account" ON "account"."id" = "videoChannel"."accountId"'
const channelOfVideoJoin = `INNER JOIN "videoChannel" ON "videoChannel"."id" = "video"."channelId" ${accountOfChannelJoin}`

const filtersSQL: { [id in keyof Required<LoadUserFilters>]: string } = {
  id: '"UserModel"."id" = :id',
  username: '"UserModel"."username" = :username',
  usernames: '"UserModel"."username" IN (:usernames)',
  lowerEmail: 'lower("UserModel"."email") = :lowerEmail',
  lowerPendingEmail: 'lower("UserModel"."pendingEmail") = :lowerPendingEmail',
  usernameOrEmail: '(lower("UserModel"."username") = lower(:usernameOrEmail) OR lower("UserModel"."email") = lower(:usernameOrEmail))',
  pluginAuth: '"UserModel"."pluginAuth" = :pluginAuth',
  pluginAuthExternalId: '"UserModel"."pluginAuthExternalId" = :pluginAuthExternalId',
  roles: '"UserModel"."role" IN (:roles)',

  accountId: '"UserModel"."id" = (SELECT "userId" FROM "account" WHERE "id" = :accountId)',

  accountActorId: '"UserModel"."id" = (' +
    '  SELECT "account"."userId" FROM "actor" ' +
    '  INNER JOIN "account" ON "account"."id" = "actor"."accountId" ' +
    '  WHERE "actor"."id" = :accountActorId' +
    ')',

  channelActorId: '"UserModel"."id" = (' +
    '  SELECT "account"."userId" FROM "actor" ' +
    `  INNER JOIN "videoChannel" ON "videoChannel"."id" = "actor"."videoChannelId" ${accountOfChannelJoin} ` +
    '  WHERE "actor"."id" = :channelActorId' +
    ')',

  videoId: '"UserModel"."id" = (' +
    `  SELECT "account"."userId" FROM "video" ${channelOfVideoJoin} WHERE "video"."id" = :videoId` +
    ')',

  videoImportId: '"UserModel"."id" = (SELECT "userId" FROM "videoImport" WHERE "id" = :videoImportId)',

  liveId: '"UserModel"."id" = (' +
    '  SELECT "account"."userId" FROM "videoLive" ' +
    `  INNER JOIN "video" ON "video"."id" = "videoLive"."videoId" ${channelOfVideoJoin} ` +
    '  WHERE "videoLive"."id" = :liveId' +
    ')',

  subscribedToActorId: '"UserModel"."id" IN (' +
    '  SELECT "account"."userId" FROM "actorFollow" ' +
    '  INNER JOIN "actor" ON "actor"."id" = "actorFollow"."actorId" AND "actor"."serverId" IS NULL ' +
    '  INNER JOIN "account" ON "account"."id" = "actor"."accountId" ' +
    `  WHERE "actorFollow"."targetActorId" = :subscribedToActorId AND "actorFollow"."state" = 'accepted'` +
    ')',

  ownerOrCollaboratorOfChannelId: '"UserModel"."id" IN (' +
    '  SELECT "account"."userId" FROM "videoChannel" ' +
    `${accountOfChannelJoin} ` +
    'WHERE "videoChannel"."id" = :ownerOrCollaboratorOfChannelId ' +
    'UNION ALL ' +
    'SELECT "account"."userId" FROM "videoChannelCollaborator" ' +
    'INNER JOIN "account" ON "account"."id" = "videoChannelCollaborator"."accountId" ' +
    'WHERE "videoChannelCollaborator"."channelId" = :ownerOrCollaboratorOfChannelId ' +
    `AND "videoChannelCollaborator"."state" = ${VideoChannelCollaboratorState.ACCEPTED}` +
    ')'
}

export class UserLoadQueryBuilder extends AbstractRunQuery {
  private readonly tableAttributes = new UserTableAttributes()

  constructor (protected readonly sequelize: Sequelize) {
    super(sequelize)
  }

  async queryOne (options: LoadUserOptions) {
    const rows = await this.runLoadQuery(options, 'LIMIT 1')

    return rows[0] ?? null
  }

  queryAll (options: LoadUserOptions) {
    return this.runLoadQuery(options)
  }

  // ---------------------------------------------------------------------------

  private async runLoadQuery (options: LoadUserOptions, limit = '') {
    const { attributes, join } = this.buildAttributesAndJoin(options.type)

    this.query = `${this.buildSelect(attributes)} FROM "user" AS "UserModel" ${join} ${this.buildWhere(options)} ${limit}`

    const results = await this.runQuery({ nest: true, transaction: options.transaction })

    return new ModelBuilder<UserModel>(this.sequelize).createModels(results, 'User')
  }

  private buildAttributesAndJoin (type: LoadUserOptions['type']) {
    const attributes = [ this.tableAttributes.getUserAttributes() ]
    let join = ''

    if (type === 'account-url') {
      attributes.push(this.tableAttributes.getAccountUrlAttributes())

      join += 'INNER JOIN "account" AS "Account" ON "Account"."userId" = "UserModel"."id" ' +
        'INNER JOIN "actor" AS "Account->Actor" ON "Account->Actor"."accountId" = "Account"."id" '
    }

    if (type === 'default') {
      attributes.push(
        this.tableAttributes.getAccountAttributes(),
        this.tableAttributes.getAccountActorFullAttributes(),
        this.tableAttributes.getAccountServerAttributes(),
        this.tableAttributes.getAccountAvatarAttributes()
      )

      join += getUserAccountJoin(this.tableAttributes.getAvatarAttributesJSON())
    }

    if (type === 'default' || type === 'notification-setting') {
      attributes.push(this.tableAttributes.getNotificationSettingAttributes())

      join += getUserNotificationSettingJoin()
    }

    return { attributes, join }
  }

  private buildWhere (options: LoadUserOptions) {
    const where: string[] = []

    for (const [ filter, sql ] of Object.entries(filtersSQL)) {
      if (!(filter in options)) continue

      where.push(sql)
      // An undefined filter must not match any user, instead of being ignored
      this.replacements[filter] = options[filter] ?? null
    }

    if (where.length === 0) throw new Error('Cannot load a user without filter')

    return `WHERE ${where.join(' AND ')}`
  }
}
