import { VideoChannelCollaboratorState } from '@peertube/peertube-models'
import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildJSONAssociation, getFullAccountJSONQuery } from '@server/models/shared/sql/json-query-helpers.js'
import { Sequelize } from 'sequelize'

export interface ListVideoChannelCollaboratorsOptions extends AbstractListQueryOptions {
  channelId: number

  id?: number
  accountId?: number

  excludeRejected?: boolean // default false
}

export class VideoChannelCollaboratorListQueryBuilder extends AbstractListQuery {
  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListVideoChannelCollaboratorsOptions
  ) {
    super(sequelize, { modelName: 'VideoChannelCollaboratorModel', tableName: 'videoChannelCollaborator' }, options)
  }

  protected buildSubQueryWhere () {
    const where = [ '"VideoChannelCollaboratorModel"."channelId" = :channelId' ]
    this.replacements.channelId = this.options.channelId

    // An undefined filter must not match any row, instead of being ignored
    if ('id' in this.options) {
      where.push('"VideoChannelCollaboratorModel"."id" = :id')
      this.replacements.id = this.options.id ?? null
    }

    if ('accountId' in this.options) {
      where.push('"VideoChannelCollaboratorModel"."accountId" = :accountId')
      this.replacements.accountId = this.options.accountId ?? null
    }

    if (this.options.excludeRejected) {
      where.push('"VideoChannelCollaboratorModel"."state" != :rejectedState')
      this.replacements.rejectedState = VideoChannelCollaboratorState.REJECTED
    }

    this.subQueryWhere = `WHERE ${where.join(' AND ')}`
  }

  protected buildSubQueryJoin () {
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ '*' ]
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      buildJSONAssociation('Account', getFullAccountJSONQuery('"VideoChannelCollaboratorModel"."accountId"'))
    ]
  }

  protected buildQueryJoin () {
  }
}
