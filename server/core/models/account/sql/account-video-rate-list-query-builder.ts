import { VideoPrivacy, VideoRateType } from '@peertube/peertube-models'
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

    // The video may have been blocked or may have become private since the account rated it
    // Same rules as for playlist elements: the owner of the video can still see it
    this.subQueryWhere += ' AND EXISTS (' +
      '  SELECT 1 FROM "video" INNER JOIN "videoChannel" ON "videoChannel"."id" = "video"."channelId" ' +
      '  WHERE "video"."id" = "AccountVideoRateModel"."videoId" AND (' +
      '    "videoChannel"."accountId" = :accountId OR (' +
      `      "video"."privacy" NOT IN (${VideoPrivacy.PRIVATE}, ${VideoPrivacy.PASSWORD_PROTECTED}) ` +
      '      AND NOT EXISTS (SELECT 1 FROM "videoBlacklist" WHERE "videoBlacklist"."videoId" = "video"."id")' +
      '    )' +
      '  )' +
      ')'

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
