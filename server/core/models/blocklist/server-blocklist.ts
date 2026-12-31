import { ServerBlock } from '@peertube/peertube-models'
import { MServerBlocklist, MServerBlocklistFormattable } from '@server/types/models/index.js'
import { Op, QueryTypes, Transaction } from 'sequelize'
import { BelongsTo, Column, CreatedAt, ForeignKey, Table, UpdatedAt } from 'sequelize-typescript'
import { AccountModel } from '../account/account.js'
import { ServerModel } from '../server/server.js'
import { SequelizeModel, createSafeIn } from '../shared/index.js'
import { BlocklistSubscriptionModel } from './blocklist-subscription.js'
import { buildMutedByHash } from './shared/muted-by-hash.js'
import { ListBlocklistOptions, ServerBlocklistListQueryBuilder } from './sql/blocklist-list-query-builder.js'

@Table({
  tableName: 'serverBlocklist',
  indexes: [
    {
      fields: [ 'accountId', 'targetServerId' ],
      unique: true
    },
    {
      fields: [ 'targetServerId' ]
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
export class ServerBlocklistModel extends SequelizeModel<ServerBlocklistModel> {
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
    onDelete: 'CASCADE'
  })
  declare ByAccount: Awaited<AccountModel>

  @ForeignKey(() => ServerModel)
  @Column
  declare targetServerId: number

  @BelongsTo(() => ServerModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'CASCADE'
  })
  declare BlockedServer: Awaited<ServerModel>

  @ForeignKey(() => BlocklistSubscriptionModel)
  @Column
  declare blocklistSubscriptionId: number

  @BelongsTo(() => BlocklistSubscriptionModel, {
    foreignKey: {
      name: 'blocklistSubscriptionId',
      allowNull: true
    },
    onDelete: 'CASCADE'
  })
  declare BlocklistSubscription: Awaited<BlocklistSubscriptionModel>

  static async isServerMutedByAccounts (accountIds: number[], targetServerId: number) {
    const rows = await this.unscoped().findAll({
      attributes: [ 'accountId' ],
      where: { accountId: accountIds, targetServerId },
      raw: true
    })

    return buildMutedByHash(accountIds, rows)
  }

  static loadByAccountAndHost (accountId: number, host: string): Promise<MServerBlocklist> {
    const query = {
      where: {
        accountId
      },
      include: [
        {
          model: ServerModel,
          where: {
            host
          },
          required: true
        }
      ]
    }

    return ServerBlocklistModel.findOne(query)
  }

  static loadByAccountAndTarget (accountId: number, targetServerId: number, transaction?: Transaction): Promise<MServerBlocklist> {
    const query = {
      where: {
        accountId,
        targetServerId
      },
      transaction
    }

    return ServerBlocklistModel.findOne(query)
  }

  static listServersBlockedBy (accountIds: number[]): Promise<{ id: number, host: string }[]> {
    const query = 'SELECT "server"."id", "server"."host" FROM "serverBlocklist" ' +
      'INNER JOIN "server" ON "server"."id" = "serverBlocklist"."targetServerId" ' +
      `WHERE "serverBlocklist"."accountId" IN (${createSafeIn(this.sequelize, accountIds)})`

    return this.sequelize.query(query, { type: QueryTypes.SELECT })
  }

  static async listHostsBlockedBy (accountIds: number[]) {
    const servers = await this.listServersBlockedBy(accountIds)

    return servers.map(s => s.host)
  }

  static getBlockStatus (
    byAccountIds: number[],
    hosts: string[]
  ): Promise<{ host: string, accountId: number, blocklistSubscriptionName: string }[]> {
    const rawQuery =
      `SELECT "server"."host", "serverBlocklist"."accountId", "blocklistSubscription"."name" as "blocklistSubscriptionName" ` +
      `FROM "serverBlocklist" ` +
      `INNER JOIN "server" ON "server"."id" = "serverBlocklist"."targetServerId" ` +
      `LEFT JOIN "blocklistSubscription" ON "serverBlocklist"."blocklistSubscriptionId" = "blocklistSubscription"."id" ` +
      `WHERE "server"."host" IN (:hosts) ` +
      `AND "serverBlocklist"."accountId" IN (${createSafeIn(ServerBlocklistModel.sequelize, byAccountIds)})`

    return ServerBlocklistModel.sequelize.query(rawQuery, {
      type: QueryTypes.SELECT,
      replacements: { hosts }
    })
  }

  static listForApi (options: ListBlocklistOptions) {
    return Promise.all([
      new ServerBlocklistListQueryBuilder(this.sequelize, options).count(),
      new ServerBlocklistListQueryBuilder(this.sequelize, options).list<ServerBlocklistModel>() as Promise<MServerBlocklistFormattable[]>
    ]).then(([ total, data ]) => ({ total, data }))
  }

  toFormattedJSON (this: MServerBlocklistFormattable): ServerBlock {
    return {
      byAccount: this.ByAccount.toFormattedJSON(),
      blockedServer: this.BlockedServer.toFormattedJSON(),
      blocklistSubscription: this.BlocklistSubscription
        ? this.BlocklistSubscription.toFormattedSummaryJSON()
        : null,
      createdAt: this.createdAt
    }
  }
}
