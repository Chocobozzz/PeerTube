import { VideoStatsTimeserie } from '@peertube/peertube-models'
import { MAX_SQL_DELETE_ITEMS } from '@server/initializers/constants.js'
import { buildGroupByAndBoundaries } from '@server/lib/timeserie.js'
import { MVideo } from '@server/types/models/index.js'
import { literal, Op, QueryTypes } from 'sequelize'
import { AllowNull, BelongsTo, Column, CreatedAt, DataType, Default, ForeignKey, Table } from 'sequelize-typescript'
import { safeBulkDestroy, SequelizeModel } from '../shared/index.js'
import { VideoModel } from '../video/video.js'

/**
 * Aggregate stats of all videos federated with our instance
 * Mainly used by the trending/hot algorithms
 */

@Table({
  tableName: 'videoStat',
  updatedAt: false,
  indexes: [
    {
      fields: [ 'startDate' ]
    },
    {
      // Used by the video files lifecycle policies
      fields: [ 'videoId', 'startDate' ]
    }
  ]
})
export class VideoStatModel extends SequelizeModel<VideoStatModel> {
  @CreatedAt
  declare createdAt: Date

  @AllowNull(false)
  @Column(DataType.DATE)
  declare startDate: Date

  @AllowNull(false)
  @Column(DataType.DATE)
  declare endDate: Date

  @AllowNull(false)
  @Default(0)
  @Column
  declare views: number

  @AllowNull(false)
  @Default(0)
  @Column
  declare downloads: number

  @ForeignKey(() => VideoModel)
  @Column
  declare videoId: number

  @BelongsTo(() => VideoModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'CASCADE'
  })
  declare Video: Awaited<VideoModel>

  static removeOldRemoteStats (beforeDate: string) {
    return safeBulkDestroy(() => {
      return VideoStatModel.destroy({
        where: {
          startDate: {
            [Op.lt]: beforeDate
          },
          videoId: {
            [Op.in]: literal(
              '(SELECT "id" FROM "video" WHERE "remote" = true)'
            )
          }
        },
        limit: MAX_SQL_DELETE_ITEMS
      })
    })
  }

  static removeOldLocalStats (beforeDate: string) {
    return safeBulkDestroy(() => {
      return VideoStatModel.destroy({
        where: {
          startDate: {
            [Op.lt]: beforeDate
          },
          videoId: {
            [Op.in]: literal(
              '(SELECT "id" FROM "video" WHERE "remote" = false)'
            )
          }
        },
        limit: MAX_SQL_DELETE_ITEMS
      })
    })
  }

  static async getOldestLocalStatDate (): Promise<Date> {
    const query = `SELECT "videoStat"."startDate" FROM "videoStat" ` +
      `INNER JOIN "video" ON "video"."id" = "videoStat"."videoId" AND "video"."remote" = false ` +
      `ORDER BY "videoStat"."startDate" ASC LIMIT 1`

    const rows = await VideoStatModel.sequelize.query<{ startDate: Date }>(query, { type: QueryTypes.SELECT })

    return rows[0]?.startDate
  }

  static async getDownloadTimeserieStats (options: {
    video: MVideo
    startDate: string
    endDate: string
  }): Promise<VideoStatsTimeserie> {
    const { video } = options

    const { groupInterval, startDate, endDate } = buildGroupByAndBoundaries(
      options.startDate,
      options.endDate
    )

    // The end of an interval is the start of the next one: exclude it so stats are not counted twice
    const query = `WITH "intervals" AS (
      SELECT
        "time" AS "startDate", "time" + :groupInterval::interval as "endDate"
      FROM
        generate_series(:startDate::timestamptz, :endDate::timestamptz, :groupInterval::interval) serie("time")
    )
    SELECT
      "intervals"."startDate" AS date, COALESCE(SUM("videoStat"."downloads"), 0) AS value
    FROM
      "intervals"
      LEFT JOIN "videoStat" ON "videoStat"."videoId" = :videoId
        AND
          "videoStat"."startDate" >= "intervals"."startDate"
        AND
          "videoStat"."startDate" < "intervals"."endDate"
    GROUP BY
      "intervals"."startDate"
    ORDER BY
      "intervals"."startDate"
    `

    const queryOptions = {
      type: QueryTypes.SELECT as QueryTypes.SELECT,
      replacements: {
        startDate,
        endDate,
        groupInterval,
        videoId: video.id
      }
    }

    const rows = await VideoStatModel.sequelize.query<any>(
      query,
      queryOptions
    )

    return {
      groupInterval,
      data: rows.map(r => ({
        date: r.date,
        value: parseInt(r.value)
      }))
    }
  }
}
