import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildLikeSearch } from '@server/models/shared/query.js'
import { buildJSONAssociation, getFullAccountJSONQuery, JSONQuery } from '@server/models/shared/sql/json-query-helpers.js'
import { Sequelize } from 'sequelize'

export interface ListBlocklistOptions extends AbstractListQueryOptions {
  accountId: number
  search?: string
  subscriptionName?: string
}

interface BlocklistTarget {
  association: string
  json: JSONQuery

  searchJoin: string
  searchColumns: string[]
}

abstract class BlocklistListQueryBuilder extends AbstractListQuery {
  protected abstract getTarget (): BlocklistTarget

  constructor (
    protected readonly sequelize: Sequelize,
    modelInfo: { modelName: string, tableName: string },
    protected readonly options: ListBlocklistOptions
  ) {
    super(sequelize, modelInfo, options)
  }

  // ---------------------------------------------------------------------------

  protected buildSubQueryWhere () {
    const { accountId, search, subscriptionName } = this.options
    const { modelName } = this.modelInfo

    this.subQueryWhere = `WHERE "${modelName}"."accountId" = :accountId `
    this.replacements.accountId = accountId

    if (search) {
      const { searchJoin, searchColumns } = this.getTarget()

      this.subQueryJoin += searchJoin
      this.subQueryWhere += `AND (${searchColumns.map(c => `${c} ILIKE :search`).join(' OR ')}) `
      this.replacements.search = buildLikeSearch(search)
    }

    if (subscriptionName) {
      this.subQueryJoin += `INNER JOIN "blocklistSubscription" ON "blocklistSubscription"."id" = "${modelName}"."blocklistSubscriptionId" `
      this.subQueryWhere += 'AND "blocklistSubscription"."name" = :subscriptionName '
      this.replacements.subscriptionName = subscriptionName
    }
  }

  protected buildSubQueryJoin () {
    // Tables are only joined to filter rows: see buildSubQueryWhere()
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ `"${this.modelInfo.modelName}".*` ]
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
    // Associations are built in JSON
  }

  protected buildQueryAttributes () {
    const { modelName } = this.modelInfo
    const { association, json } = this.getTarget()

    this.attributes.push(
      buildJSONAssociation('ByAccount', getFullAccountJSONQuery(`"${modelName}"."accountId"`)),
      buildJSONAssociation(association, json),
      buildJSONAssociation('BlocklistSubscription', {
        table: 'blocklistSubscription',
        attributes: [ 'id', 'name', 'url' ],
        where: `"blocklistSubscription"."id" = "${modelName}"."blocklistSubscriptionId"`
      })
    )
  }
}

export class AccountBlocklistListQueryBuilder extends BlocklistListQueryBuilder {
  constructor (sequelize: Sequelize, options: ListBlocklistOptions) {
    super(sequelize, { modelName: 'AccountBlocklistModel', tableName: 'accountBlocklist' }, options)
  }

  protected getTarget () {
    return {
      association: 'BlockedAccount',
      json: getFullAccountJSONQuery('"AccountBlocklistModel"."targetAccountId"'),

      searchJoin: 'INNER JOIN "account" ON "account"."id" = "AccountBlocklistModel"."targetAccountId" ' +
        'INNER JOIN "actor" ON "actor"."accountId" = "account"."id" ',
      searchColumns: [ '"account"."name"', '"actor"."url"' ]
    }
  }
}

export class ServerBlocklistListQueryBuilder extends BlocklistListQueryBuilder {
  constructor (sequelize: Sequelize, options: ListBlocklistOptions) {
    super(sequelize, { modelName: 'ServerBlocklistModel', tableName: 'serverBlocklist' }, options)
  }

  protected getTarget () {
    return {
      association: 'BlockedServer',
      json: {
        table: 'server',
        attributes: [ 'id', 'host' ],
        where: '"server"."id" = "ServerBlocklistModel"."targetServerId"'
      },

      searchJoin: 'INNER JOIN "server" ON "server"."id" = "ServerBlocklistModel"."targetServerId" ',
      searchColumns: [ '"server"."host"' ]
    }
  }
}
