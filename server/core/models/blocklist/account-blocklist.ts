import { AccountBlock } from '@peertube/peertube-models'
import { handlesToNameAndHost } from '@server/helpers/actors.js'
import { WEBSERVER } from '@server/initializers/constants.js'
import { MAccountBlocklist, MAccountBlocklistFormattable } from '@server/types/models/index.js'
import { Op, QueryTypes, Transaction } from 'sequelize'
import { BelongsTo, Column, CreatedAt, ForeignKey, Table, UpdatedAt } from 'sequelize-typescript'
import { AccountModel } from '../account/account.js'
import { SequelizeModel, createSafeIn } from '../shared/index.js'
import { BlocklistSubscriptionModel } from './blocklist-subscription.js'
import { buildMutedByHash } from './shared/muted-by-hash.js'
import { AccountBlocklistListQueryBuilder, ListBlocklistOptions } from './sql/blocklist-list-query-builder.js'

@Table({
  tableName: 'accountBlocklist',
  indexes: [
    {
      fields: [ 'accountId', 'targetAccountId' ],
      unique: true
    },
    {
      fields: [ 'targetAccountId' ]
    },
    {
      // Count/delete entries of a blocklist subscription
      fields: [ 'blocklistSubscriptionId' ],
      where: {
        blocklistSubscriptionId: {
          [Op.ne]: null
        }
      }
    }
  ]
})
export class AccountBlocklistModel extends SequelizeModel<AccountBlocklistModel> {
  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @ForeignKey(() => AccountModel)
  @Column
  declare accountId: number

  @BelongsTo(() => AccountModel, {
    foreignKey: {
      name: 'accountId',
      allowNull: false
    },
    as: 'ByAccount',
    onDelete: 'CASCADE'
  })
  declare ByAccount: Awaited<AccountModel>

  @ForeignKey(() => AccountModel)
  @Column
  declare targetAccountId: number

  @BelongsTo(() => AccountModel, {
    foreignKey: {
      name: 'targetAccountId',
      allowNull: false
    },
    as: 'BlockedAccount',
    onDelete: 'CASCADE'
  })
  declare BlockedAccount: Awaited<AccountModel>

  @ForeignKey(() => BlocklistSubscriptionModel)
  @Column
  declare blocklistSubscriptionId: number | null

  @BelongsTo(() => BlocklistSubscriptionModel, {
    foreignKey: {
      name: 'blocklistSubscriptionId',
      allowNull: true
    },
    onDelete: 'CASCADE'
  })
  declare BlocklistSubscription: Awaited<BlocklistSubscriptionModel>

  static async isAccountMutedByAccounts (accountIds: number[], targetAccountId: number) {
    const rows = await this.unscoped().findAll({
      attributes: [ 'accountId' ],
      where: { accountId: accountIds, targetAccountId },
      raw: true
    })

    return buildMutedByHash(accountIds, rows)
  }

  static loadByAccountAndTarget (accountId: number, targetAccountId: number, transaction?: Transaction): Promise<MAccountBlocklist> {
    const query = {
      where: {
        accountId,
        targetAccountId
      },
      transaction
    }

    return AccountBlocklistModel.findOne(query)
  }

  static listForApi (options: ListBlocklistOptions) {
    return Promise.all([
      new AccountBlocklistListQueryBuilder(this.sequelize, options).count(),
      new AccountBlocklistListQueryBuilder(this.sequelize, options).list<AccountBlocklistModel>() as Promise<MAccountBlocklistFormattable[]>
    ]).then(([ total, data ]) => ({ total, data }))
  }

  static listAccountIdsBlockedBy (accountIds: number[]): Promise<number[]> {
    return AccountBlocklistModel.unscoped()
      .findAll({
        attributes: [ 'targetAccountId' ],
        where: {
          accountId: {
            [Op.in]: accountIds
          }
        },
        raw: true
      })
      .then(rows => rows.map(r => r.targetAccountId))
  }

  static async listHandlesBlockedBy (accountIds: number[]): Promise<string[]> {
    const query = `SELECT "actor"."preferredUsername" || '@' || COALESCE("server"."host", :localHost) AS "handle" ` +
      'FROM "accountBlocklist" ' +
      'INNER JOIN "actor" ON "actor"."accountId" = "accountBlocklist"."targetAccountId" ' +
      'LEFT JOIN "server" ON "server"."id" = "actor"."serverId" ' +
      `WHERE "accountBlocklist"."accountId" IN (${createSafeIn(this.sequelize, accountIds)})`

    const rows = await this.sequelize.query<{ handle: string }>(query, {
      replacements: { localHost: WEBSERVER.HOST },
      type: QueryTypes.SELECT
    })

    return rows.map(r => r.handle)
  }

  static getBlockStatus (
    byAccountIds: number[],
    handles: string[]
  ): Promise<{ name: string, host: string, accountId: number, blocklistSubscriptionName: string }[]> {
    const sanitizedHandles = handlesToNameAndHost(handles)

    const localHandles = sanitizedHandles.filter(h => !h.host)
      .map(h => h.name)

    const remoteHandles = sanitizedHandles.filter(h => !!h.host)
      .map(h => [ h.name, h.host ])

    const handlesWhere: string[] = []

    if (localHandles.length !== 0) {
      handlesWhere.push(`("actor"."preferredUsername" IN (:localHandles) AND "server"."id" IS NULL)`)
    }

    if (remoteHandles.length !== 0) {
      handlesWhere.push(`(("actor"."preferredUsername", "server"."host") IN (:remoteHandles))`)
    }

    const rawQuery =
      `SELECT "accountBlocklist"."accountId", "blocklistSubscription"."name" AS "blocklistSubscriptionName", "actor"."preferredUsername" AS "name", "server"."host" ` +
      `FROM "accountBlocklist" ` +
      `INNER JOIN "account" ON "account"."id" = "accountBlocklist"."targetAccountId" ` +
      `INNER JOIN "actor" ON "actor"."accountId" = "account"."id" ` +
      `LEFT JOIN "server" ON "server"."id" = "actor"."serverId" ` +
      `LEFT JOIN "blocklistSubscription" ON "accountBlocklist"."blocklistSubscriptionId" = "blocklistSubscription"."id" ` +
      `WHERE "accountBlocklist"."accountId" IN (${createSafeIn(AccountBlocklistModel.sequelize, byAccountIds)}) ` +
      `AND (${handlesWhere.join(' OR ')})`

    return AccountBlocklistModel.sequelize.query(rawQuery, {
      type: QueryTypes.SELECT,
      replacements: { byAccountIds, localHandles, remoteHandles }
    })
  }

  toFormattedJSON (this: MAccountBlocklistFormattable): AccountBlock {
    return {
      byAccount: this.ByAccount.toFormattedJSON(),
      blockedAccount: this.BlockedAccount.toFormattedJSON(),

      blocklistSubscription: this.BlocklistSubscription
        ? this.BlocklistSubscription.toFormattedSummaryJSON()
        : null,

      createdAt: this.createdAt
    }
  }
}
