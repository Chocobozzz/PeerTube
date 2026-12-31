import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { Sequelize } from 'sequelize'
import { VideoPlaylistElementTableAttributes } from './video-playlist-element-table-attributes.js'

export interface ListVideoPlaylistElementsOptions extends AbstractListQueryOptions {
  videoPlaylistId: number

  blockerAccountIds: number[]

  // Include history of this user
  userId?: number
}

export class VideoPlaylistElementListQueryBuilder extends AbstractListQuery {
  private readonly tableAttributes = new VideoPlaylistElementTableAttributes()

  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListVideoPlaylistElementsOptions
  ) {
    super(sequelize, { modelName: 'VideoPlaylistElementModel', tableName: 'videoPlaylistElement' }, options)
  }

  // ---------------------------------------------------------------------------

  protected buildSubQueryWhere () {
    this.subQueryWhere = 'WHERE "VideoPlaylistElementModel"."videoPlaylistId" = :videoPlaylistId'

    this.replacements.videoPlaylistId = this.options.videoPlaylistId
  }

  protected buildSubQueryJoin () {
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ this.tableAttributes.getElementAttributes() ]
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
    const account = 'Video->VideoChannel->Account'

    this.join = this.tableAttributes.getFormattableVideoJoin({ on: '"VideoPlaylistElementModel"."videoId"', required: false }) +
      'LEFT JOIN "videoBlacklist" "Video->VideoBlacklist" ON "Video->VideoBlacklist"."videoId" = "Video"."id" ' +
      `LEFT JOIN "accountBlocklist" "${account}->BlockedBy" ` +
      `  ON "${account}->BlockedBy"."targetAccountId" = "${account}"."id" ` +
      `  AND "${account}->BlockedBy"."accountId" IN (:blockerAccountIds) ` +
      `LEFT JOIN "serverBlocklist" "${account}->Actor->Server->BlockedBy" ` +
      `  ON "${account}->Actor->Server->BlockedBy"."targetServerId" = "${account}->Actor->Server"."id" ` +
      `  AND "${account}->Actor->Server->BlockedBy"."accountId" IN (:blockerAccountIds) `

    this.replacements.blockerAccountIds = this.options.blockerAccountIds

    if (this.options.userId) {
      this.join += 'LEFT JOIN "userVideoHistory" "Video->UserVideoHistories" ' +
        '  ON "Video->UserVideoHistories"."videoId" = "Video"."id" AND "Video->UserVideoHistories"."userId" = :userId '

      this.replacements.userId = this.options.userId
    }
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      this.tableAttributes.getFormattableVideoAttributes(),
      this.tableAttributes.getVideoBlacklistAttributes(),
      this.tableAttributes.getBlockedOwnerAttributes()
    ]

    if (this.options.userId) {
      this.attributes.push(this.tableAttributes.getUserHistoryAttributes())
    }
  }
}
