import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildJSONAssociation, getAccountJSONQuery } from '@server/models/shared/sql/json-query-helpers.js'
import { Sequelize } from 'sequelize'

export interface ListVideoChannelActivitiesOptions extends AbstractListQueryOptions {
  channelId: number
}

export class VideoChannelActivityListQueryBuilder extends AbstractListQuery {
  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListVideoChannelActivitiesOptions
  ) {
    super(sequelize, { modelName: 'VideoChannelActivityModel', tableName: 'videoChannelActivity' }, options)
  }

  protected buildSubQueryWhere () {
    this.subQueryWhere = 'WHERE "VideoChannelActivityModel"."videoChannelId" = :channelId'
    this.replacements.channelId = this.options.channelId
  }

  protected buildSubQueryJoin () {
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ '*' ]
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      buildJSONAssociation('VideoChannel', {
        table: 'videoChannel',
        attributes: [ 'id', 'name' ],
        where: '"videoChannel"."id" = "VideoChannelActivityModel"."videoChannelId"',
        required: {
          Actor: {
            table: 'actor',
            attributes: [ 'id', 'preferredUsername', 'url' ],
            where: '"actor"."videoChannelId" = "videoChannel"."id"'
          }
        }
      }),

      buildJSONAssociation('Account', getAccountJSONQuery('"VideoChannelActivityModel"."accountId"')),

      buildJSONAssociation('Video', {
        table: 'video',
        attributes: [ 'id', 'name', 'uuid', 'url', 'isLive' ],
        where: '"video"."id" = "VideoChannelActivityModel"."videoId"'
      }),

      buildJSONAssociation('VideoPlaylist', {
        table: 'videoPlaylist',
        attributes: [ 'id', 'name', 'uuid', 'url' ],
        where: '"videoPlaylist"."id" = "VideoChannelActivityModel"."videoPlaylistId"'
      }),

      buildJSONAssociation('VideoChannelSync', {
        table: 'videoChannelSync',
        attributes: [ 'id', 'externalChannelUrl' ],
        where: '"videoChannelSync"."id" = "VideoChannelActivityModel"."videoChannelSyncId"'
      }),

      buildJSONAssociation('VideoImport', {
        table: 'videoImport',
        attributes: [ 'id', 'targetUrl' ],
        where: '"videoImport"."id" = "VideoChannelActivityModel"."videoImportId"',
        optional: {
          Video: {
            table: 'video',
            attributes: [ 'id', 'name', 'uuid', 'url' ],
            where: '"video"."id" = "videoImport"."videoId"'
          }
        }
      })
    ]
  }

  protected buildQueryJoin () {
  }
}
