import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { getActorJoin, getAvatarsJSONJoin } from '@server/models/shared/sql/actor-helpers.js'
import { Sequelize } from 'sequelize'
import { AccountTableAttributes } from './account-table-attributes.js'

export class AccountListQueryBuilder extends AbstractListQuery {
  private readonly tableAttributes = new AccountTableAttributes()

  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: AbstractListQueryOptions
  ) {
    super(sequelize, { modelName: 'AccountModel', tableName: 'account' }, options)
  }

  protected buildSubQueryWhere () {
    // empty
  }

  protected buildSubQueryJoin () {
    // empty
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ this.tableAttributes.getAccountAttributes() ]
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
    this.join += getActorJoin({ on: '"AccountModel"."id"', type: 'account', required: true })

    this.join += getAvatarsJSONJoin({
      attributes: this.tableAttributes.getActorImageAttributesJSON(),
      base: 'Actor->',
      on: '"Actor"."id"'
    })
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      this.tableAttributes.getActorAttributes(),
      this.tableAttributes.getServerAttributes(),
      this.tableAttributes.getAvatarAttributes()
    ]
  }
}
