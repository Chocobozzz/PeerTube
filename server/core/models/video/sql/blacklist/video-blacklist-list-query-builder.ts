import { VideoBlacklistType_Type } from '@peertube/peertube-models'
import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildLikeSearch } from '@server/models/shared/query.js'
import { buildSortDirectionAndField, getSort } from '@server/models/shared/sort.js'
import { OrderItem, Sequelize } from 'sequelize'
import { FormattableVideoTableAttributes } from '../video/formattable-video-table-attributes.js'

export interface ListVideoBlacklistsOptions extends AbstractListQueryOptions {
  search?: string
  type?: VideoBlacklistType_Type

  automaticTagsOfAccountId: number
}

export class VideoBlacklistListQueryBuilder extends AbstractListQuery {
  private static readonly VIDEO_SORT_FIELDS = new Set([ 'name', 'duration', 'views', 'likes', 'dislikes', 'uuid' ])

  private readonly tableAttributes = new FormattableVideoTableAttributes()

  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListVideoBlacklistsOptions
  ) {
    super(sequelize, { modelName: 'VideoBlacklistModel', tableName: 'videoBlacklist' }, options)
  }

  // ---------------------------------------------------------------------------

  protected buildSubQueryWhere () {
    const where: string[] = []

    if (this.options.type) {
      where.push('"VideoBlacklistModel"."type" = :type')

      this.replacements.type = this.options.type
    }

    if (this.options.search) {
      where.push('"video"."name" ILIKE :search')

      this.replacements.search = buildLikeSearch(this.options.search)
    }

    if (this.options.search || this.getVideoSortField()) {
      this.subQueryJoin = 'INNER JOIN "video" ON "video"."id" = "VideoBlacklistModel"."videoId"'
    }

    if (where.length !== 0) {
      this.subQueryWhere = `WHERE ${where.join(' AND ')}`
    }
  }

  protected buildSubQueryJoin () {
    // Video is only joined to search or sort: see buildSubQueryWhere()
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ '"VideoBlacklistModel".*' ]

    const videoSortField = this.getVideoSortField()
    if (videoSortField) this.subQueryAttributes.push(`"video"."${videoSortField}" AS "videoSort"`)
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
    this.join = this.tableAttributes.getFormattableVideoJoin({ on: '"VideoBlacklistModel"."videoId"', required: true }) +
      'LEFT JOIN LATERAL (' +
      `  SELECT COALESCE(json_agg(json_build_object(` +
      `    'id', "automaticTag"."id", 'AutomaticTag', json_build_object('id', "automaticTag"."id", 'name', "automaticTag"."name" ` +
      `  ))), '[]'::json) AS "VideoAutomaticTags" ` +
      '  FROM "videoAutomaticTag" INNER JOIN "automaticTag" ON "automaticTag"."id" = "videoAutomaticTag"."automaticTagId" ' +
      '  WHERE "videoAutomaticTag"."videoId" = "Video"."id" AND "videoAutomaticTag"."accountId" = :automaticTagsOfAccountId' +
      ') AS "Video->VideoAutomaticTagsJSON" ON TRUE '

    this.replacements.automaticTagsOfAccountId = this.options.automaticTagsOfAccountId
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      this.tableAttributes.getFormattableVideoAttributes(),
      '"Video->VideoAutomaticTagsJSON"."VideoAutomaticTags" AS "Video.VideoAutomaticTags"'
    ]
  }

  // ---------------------------------------------------------------------------

  protected getCalculatedAttributes () {
    return [ 'videoSort' ]
  }

  protected getSort (sort: string): OrderItem[] {
    if (!this.getVideoSortField()) return getSort(sort)

    return [ [ 'videoSort', buildSortDirectionAndField(sort).direction ], [ 'id', 'ASC' ] ]
  }

  private getVideoSortField () {
    const { field } = buildSortDirectionAndField(this.options.sort)

    return VideoBlacklistListQueryBuilder.VIDEO_SORT_FIELDS.has(field)
      ? field
      : undefined
  }
}
