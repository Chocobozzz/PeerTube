import { VideoBlacklist, type VideoBlacklistType_Type } from '@peertube/peertube-models'
import { MVideoBlacklist, MVideoBlacklistFormattable } from '@server/types/models/index.js'
import { QueryTypes, Transaction } from 'sequelize'
import { AllowNull, BelongsTo, Column, CreatedAt, DataType, Default, ForeignKey, Is, Table, UpdatedAt } from 'sequelize-typescript'
import {
  isVideoBlacklistInternalNoteValid,
  isVideoBlacklistReasonValid,
  isVideoBlacklistTypeValid
} from '../../helpers/custom-validators/video-blacklist.js'
import { CONSTRAINTS_FIELDS } from '../../initializers/constants.js'
import { SequelizeModel, throwIfNotValid } from '../shared/index.js'
import { VideoBlacklistListQueryBuilder } from './sql/blacklist/video-blacklist-list-query-builder.js'
import { VideoModel } from './video.js'

@Table({
  tableName: 'videoBlacklist',
  indexes: [
    {
      fields: [ 'videoId' ],
      unique: true
    }
  ]
})
export class VideoBlacklistModel extends SequelizeModel<VideoBlacklistModel> {
  @AllowNull(true)
  @Is('VideoBlacklistReason', value => throwIfNotValid(value, isVideoBlacklistReasonValid, 'reason', true))
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.VIDEO_BLACKLIST.REASON.max))
  declare reason: string

  @AllowNull(true)
  @Is('VideoBlacklistInternalNote', value => throwIfNotValid(value, isVideoBlacklistInternalNoteValid, 'internalNote', true))
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.VIDEO_BLACKLIST.INTERNAL_NOTE.max))
  declare internalNote: string

  @AllowNull(false)
  @Column
  declare unfederated: boolean

  @AllowNull(false)
  @Default(null)
  @Is('VideoBlacklistType', value => throwIfNotValid(value, isVideoBlacklistTypeValid, 'type'))
  @Column
  declare type: VideoBlacklistType_Type

  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @ForeignKey(() => VideoModel)
  @Column
  declare videoId: number

  @BelongsTo(() => VideoModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'cascade'
  })
  declare Video: Awaited<VideoModel>

  static async listForApi (options: {
    start: number
    count: number
    sort: string
    search?: string
    type?: VideoBlacklistType_Type
    automaticTagsOfAccountId: number
  }) {
    const [ total, data ] = await Promise.all([
      new VideoBlacklistListQueryBuilder(VideoBlacklistModel.sequelize, options).count(),
      new VideoBlacklistListQueryBuilder(VideoBlacklistModel.sequelize, options).list<MVideoBlacklistFormattable>()
    ])

    return { total, data }
  }

  static async listVideoIdsOfChannel (options: {
    channelId: number
    type: VideoBlacklistType_Type
    transaction?: Transaction
  }): Promise<number[]> {
    const { channelId, type, transaction } = options

    const query = 'SELECT "video"."id" FROM "video" ' +
      'INNER JOIN "videoBlacklist" ON "videoBlacklist"."videoId" = "video"."id" AND "videoBlacklist"."type" = $type ' +
      'WHERE "video"."channelId" = $channelId'

    const rows = await this.sequelize.query<{ id: number }>(query, {
      bind: { channelId, type },
      type: QueryTypes.SELECT,
      transaction
    })

    return rows.map(r => r.id)
  }

  static loadByVideoId (id: number, transaction?: Transaction): Promise<MVideoBlacklist> {
    const query = {
      where: {
        videoId: id
      },
      transaction
    }

    return VideoBlacklistModel.findOne(query)
  }

  toFormattedJSON (this: MVideoBlacklistFormattable): VideoBlacklist {
    return {
      id: this.id,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      reason: this.reason,
      internalNote: this.internalNote,
      unfederated: this.unfederated,
      type: this.type,

      video: this.Video.toFormattedJSON({
        additionalAttributes: {
          automaticTags: this.Video.VideoAutomaticTags !== undefined
        }
      })
    }
  }
}
