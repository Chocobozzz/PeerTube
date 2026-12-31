import { AbstractRunQuery, ModelBuilder } from '@server/models/shared/index.js'
import { getActorJoin, getAvatarsJSONJoin } from '@server/models/shared/sql/actor-helpers.js'
import { Sequelize, Transaction } from 'sequelize'
import type { AccountModel } from '../account.js'
import { AccountTableAttributes } from './account-table-attributes.js'

export interface LoadAccountOptions {
  id?: number
  url?: string

  // Account of the instance
  isServerAccount?: true

  // Case insensitive. host === null for a local account
  nameAndHost?: { name: string, host: string | null }

  transaction?: Transaction
}

export class AccountLoadQueryBuilder extends AbstractRunQuery {
  private readonly tableAttributes = new AccountTableAttributes()

  private readonly where: string[] = []

  constructor (protected readonly sequelize: Sequelize) {
    super(sequelize)
  }

  async queryOne (options: LoadAccountOptions) {
    this.buildQuery(options)

    const results = await this.runQuery({ nest: true, transaction: options.transaction })
    const rows = new ModelBuilder<AccountModel>(this.sequelize).createModels(results, 'Account')

    return rows[0] ?? null
  }

  // ---------------------------------------------------------------------------

  private buildQuery (options: LoadAccountOptions) {
    this.buildWhere(options)

    if (this.where.length === 0) throw new Error('Cannot load an account without filter')

    const attributes = [
      this.tableAttributes.getAccountAttributes(),
      this.tableAttributes.getActorFullAttributes(),
      this.tableAttributes.getServerAttributes(),
      this.tableAttributes.getAvatarAttributes()
    ]

    this.query = `${this.buildSelect(attributes)} ` +
      `FROM "account" AS "AccountModel" ` +
      getActorJoin({ on: '"AccountModel"."id"', type: 'account', required: true }) +
      getAvatarsJSONJoin({
        attributes: this.tableAttributes.getActorImageAttributesJSON(),
        base: 'Actor->',
        on: '"Actor"."id"'
      }) +
      `WHERE ${this.where.join(' AND ')} ` +
      `LIMIT 1`
  }

  private buildWhere (options: LoadAccountOptions) {
    if ('id' in options) {
      this.where.push('"AccountModel"."id" = :id')
      // Same behaviour as findByPk: an undefined id doesn't match any row
      this.replacements.id = options.id ?? null
    }

    if (options.url !== undefined) {
      this.where.push('"Actor"."url" = :url')
      this.replacements.url = options.url
    }

    if (options.isServerAccount) {
      this.where.push('"AccountModel"."applicationId" IS NOT NULL')
    }

    if (options.nameAndHost) {
      const { name, host } = options.nameAndHost

      this.where.push('lower("Actor"."preferredUsername") = :preferredUsername')
      this.replacements.preferredUsername = name.toLowerCase()

      if (host) {
        this.where.push('"Actor->Server"."host" = :host')
        this.replacements.host = host
      } else {
        // serverId filter allows PostgreSQL to use the local lower(preferredUsername) index
        this.where.push('"Actor"."serverId" IS NULL')
        this.where.push('("AccountModel"."userId" IS NOT NULL OR "AccountModel"."applicationId" IS NOT NULL)')
      }
    }
  }
}
