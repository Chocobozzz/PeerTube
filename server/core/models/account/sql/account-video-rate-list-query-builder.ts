import { VideoRateType } from '@peertube/peertube-models'
import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { FormattableVideoTableAttributes } from '@server/models/video/sql/video/formattable-video-table-attributes.js'
import { Sequelize } from 'sequelize'

export interface ListAccountVideoRatesOptions extends AbstractListQueryOptions {
  accountId: number
  type?: VideoRateType
}

export class AccountVideoRateListQueryBuilder extends AbstractListQuery {
  private readonly tableAttributes = new FormattableVideoTableAttributes()

  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListAccountVideoRatesOptions
  ) {
    super(sequelize, { modelName: 'AccountVideoRateModel', tableName: 'accountVideoRate' }, options)
  }

  // ---------------------------------------------------------------------------

  protected buildSubQueryWhere () {
    this.subQueryWhere = 'WHERE "AccountVideoRateModel"."accountId" = :accountId'
    this.replacements.accountId = this.options.accountId

    if (this.options.type) {
      this.subQueryWhere += ' AND "AccountVideoRateModel"."type" = :type'
      this.replacements.type = this.options.type
    }
  }

  protected buildSubQueryJoin () {
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ '"AccountVideoRateModel".*' ]
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
    this.join = this.tableAttributes.getFormattableVideoJoin({ on: '"AccountVideoRateModel"."videoId"', required: true })
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      this.tableAttributes.getFormattableVideoAttributes()
    ]
  }
}
