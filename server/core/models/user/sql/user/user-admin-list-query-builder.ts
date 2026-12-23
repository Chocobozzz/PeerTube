import { UserRoleType } from '@peertube/peertube-models'
import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { getAdminUsersSort } from '@server/models/shared/index.js'
import { buildLikeSearch } from '@server/models/shared/query.js'
import { Sequelize } from 'sequelize'
import {
  getUserAccountJoin,
  getUserFileSizesAttributes,
  getUserFileSizesJoin,
  getUserNotificationSettingJoin,
  getUserQuotaSQL
} from './user-sql-helpers.js'
import { UserTableAttributes } from './user-table-attributes.js'

export interface ListAdminUsersOptions extends AbstractListQueryOptions {
  search?: string
  blocked?: boolean
  emailVerified?: boolean
  role?: UserRoleType
}

export class UserAdminListQueryBuilder extends AbstractListQuery {
  private readonly tableAttributes = new UserTableAttributes()

  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListAdminUsersOptions
  ) {
    super(sequelize, { modelName: 'UserModel', tableName: 'user' }, options)
  }

  // ---------------------------------------------------------------------------

  protected buildSubQueryWhere () {
    const where: string[] = []

    if (this.options.search) {
      where.push('("UserModel"."email" ILIKE :search OR "UserModel"."username" ILIKE :search)')

      this.replacements.search = buildLikeSearch(this.options.search)
    }

    if (this.options.blocked !== undefined) {
      where.push(`"UserModel"."blocked" IS ${this.options.blocked === true ? 'TRUE' : 'FALSE'}`)
    }

    if (this.options.emailVerified !== undefined) {
      // emailVerified is null when the user was created by an admin or signed up without email verification
      where.push(`"UserModel"."emailVerified" IS ${this.options.emailVerified === true ? 'TRUE' : 'NOT TRUE'}`)
    }

    if (this.options.role !== undefined) {
      where.push('"UserModel"."role" = :role')

      this.replacements.role = this.options.role
    }

    if (where.length !== 0) {
      this.subQueryWhere = `WHERE ${where.join(' AND ')}`
    }
  }

  protected buildSubQueryJoin () {
    this.subQueryJoin += 'INNER JOIN "account" AS "Account" ON "Account"."userId" = "UserModel"."id" ' +
      'INNER JOIN "actor" AS "Account->Actor" ON "Account->Actor"."accountId" = "Account"."id" ' +
      'INNER JOIN "userNotificationSetting" AS "NotificationSetting" ON "NotificationSetting"."userId" = "UserModel"."id" '

    if (!this.isSortedByQuota()) return

    this.subQueryJoin += `LEFT JOIN LATERAL (${getUserQuotaSQL({ userId: '"UserModel"."id"', daily: false })}) AS "SortQuota" ON TRUE `
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ this.tableAttributes.getUserAttributes() ]

    if (this.isSortedByQuota()) {
      this.subQueryAttributes.push('"SortQuota"."videoQuotaUsed" AS "videoQuotaUsed"')
    }
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
    this.join += getUserAccountJoin(this.tableAttributes.getAvatarAttributesJSON()) +
      getUserNotificationSettingJoin() +
      // Only computed for the users of the page
      getUserFileSizesJoin()
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      this.tableAttributes.getAccountAttributes(),
      this.tableAttributes.getAccountActorAttributes(),
      this.tableAttributes.getAccountServerAttributes(),
      this.tableAttributes.getAccountAvatarAttributes(),
      this.tableAttributes.getNotificationSettingAttributes(),

      ...getUserFileSizesAttributes()
    ]
  }

  // ---------------------------------------------------------------------------

  private isSortedByQuota () {
    return this.options.sort?.replace(/^-/, '') === 'videoQuotaUsed'
  }

  protected getCalculatedAttributes () {
    return [ 'videoQuotaUsed' ]
  }

  protected getSort (sort: string) {
    return getAdminUsersSort(sort)
  }
}
