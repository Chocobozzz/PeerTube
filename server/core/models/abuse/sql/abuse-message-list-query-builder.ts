import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildJSONAssociation, getAccountJSONQuery } from '@server/models/shared/sql/json-query-helpers.js'
import { Sequelize } from 'sequelize'

export interface ListAbuseMessagesOptions extends AbstractListQueryOptions {
  abuseId: number
}

export class AbuseMessageListQueryBuilder extends AbstractListQuery {
  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListAbuseMessagesOptions
  ) {
    super(sequelize, { modelName: 'AbuseMessageModel', tableName: 'abuseMessage' }, options)
  }

  protected buildSubQueryWhere () {
    this.subQueryWhere = 'WHERE "AbuseMessageModel"."abuseId" = :abuseId'
    this.replacements.abuseId = this.options.abuseId
  }

  protected buildSubQueryJoin () {
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ '*' ]
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      buildJSONAssociation('Account', getAccountJSONQuery('"AbuseMessageModel"."accountId"'))
    ]
  }

  protected buildQueryJoin () {
  }
}
