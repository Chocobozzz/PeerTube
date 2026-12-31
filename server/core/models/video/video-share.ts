import { runQueryTasks } from '@server/helpers/database-utils.js'
import { Op, QueryTypes, Transaction } from 'sequelize'
import { AllowNull, BelongsTo, Column, CreatedAt, DataType, ForeignKey, Is, Table, UpdatedAt } from 'sequelize-typescript'
import { isActivityPubUrlValid } from '../../helpers/custom-validators/activitypub/misc.js'
import { CONSTRAINTS_FIELDS } from '../../initializers/constants.js'
import { MActorFollowersUrl, MActorId } from '../../types/models/index.js'
import { MVideoShare } from '../../types/models/video/index.js'
import { ActorModel } from '../actor/actor.js'
import { buildLocalActorIdsIn, SequelizeModel, throwIfNotValid } from '../shared/index.js'
import { VideoModel } from './video.js'

@Table({
  tableName: 'videoShare',
  indexes: [
    {
      fields: [ 'actorId' ]
    },
    {
      fields: [ 'videoId' ]
    },
    {
      fields: [ 'url' ],
      unique: true
    }
  ]
})
export class VideoShareModel extends SequelizeModel<VideoShareModel> {
  @AllowNull(false)
  @Is('VideoShareUrl', value => throwIfNotValid(value, isActivityPubUrlValid, 'url'))
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.VIDEO_SHARE.URL.max))
  declare url: string

  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @ForeignKey(() => ActorModel)
  @Column
  declare actorId: number

  @BelongsTo(() => ActorModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'cascade'
  })
  declare Actor: Awaited<ActorModel>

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

  static load (actorId: number | string, videoId: number | string, transaction?: Transaction): Promise<MVideoShare> {
    return VideoShareModel.findOne({ where: { actorId, videoId }, transaction })
  }

  static loadByUrl (url: string, transaction?: Transaction): Promise<MVideoShare> {
    return VideoShareModel.findOne({ where: { url }, transaction })
  }

  static listActorIdsAndFollowerUrlsByShare (videoId: number, t: Transaction) {
    const query = `SELECT "actor"."id" AS "id", "actor"."followersUrl" AS "followersUrl" ` +
      `FROM "videoShare" ` +
      `INNER JOIN "actor" ON "actor"."id" = "videoShare"."actorId" ` +
      `WHERE "videoShare"."videoId" = :videoId`

    const options = {
      type: QueryTypes.SELECT as QueryTypes.SELECT,
      replacements: { videoId },
      transaction: t
    }

    return VideoShareModel.sequelize.query<MActorId & MActorFollowersUrl>(query, options)
  }

  static listActorIdsWhoSharedVideosOf (options: {
    actorOwnerId: number
    transaction: Transaction
  }) {
    const { actorOwnerId, transaction } = options

    const query = `SELECT DISTINCT "videoShare"."actorId" AS "id" FROM "videoShare" ` +
      `INNER JOIN "video" ON "video"."id" = "videoShare"."videoId" ` +
      `INNER JOIN "videoChannel" ON "videoChannel"."id" = "video"."channelId" ` +
      `INNER JOIN "actor" ON "actor"."accountId" = "videoChannel"."accountId" ` +
      `WHERE "actor"."id" = :actorOwnerId`

    return VideoShareModel.sequelize.query<MActorId>(query, {
      type: QueryTypes.SELECT,
      replacements: { actorOwnerId },
      transaction
    })
  }

  static listActorIdsByVideoChannel (options: {
    channelId: number
    transaction: Transaction
  }) {
    const { channelId, transaction } = options

    const query = `SELECT DISTINCT "videoShare"."actorId" AS "id" FROM "videoShare" ` +
      `INNER JOIN "video" ON "video"."id" = "videoShare"."videoId" ` +
      `WHERE "video"."channelId" = :channelId`

    return VideoShareModel.sequelize.query<MActorId>(query, {
      type: QueryTypes.SELECT,
      replacements: { channelId },
      transaction
    })
  }

  static listAndCountByVideoId (videoId: number, start: number, count: number, t?: Transaction) {
    const query = {
      offset: start,
      limit: count,
      where: {
        videoId
      },
      transaction: t
    }

    return runQueryTasks(t, [
      () => VideoShareModel.count(query),
      () => VideoShareModel.findAll(query)
    ]).then(([ total, data ]) => ({ total, data }))
  }

  static listRemoteShareUrlsOfLocalVideos () {
    const query = `SELECT "videoShare".url FROM "videoShare" ` +
      `INNER JOIN actor ON actor.id = "videoShare"."actorId" AND actor."serverId" IS NOT NULL ` +
      `INNER JOIN video ON video.id = "videoShare"."videoId" AND video.remote = false`

    return VideoShareModel.sequelize.query<{ url: string }>(query, {
      type: QueryTypes.SELECT,
      raw: true
    }).then(rows => rows.map(r => r.url))
  }

  // Bump updatedAt so the share is not removed by cleanOldSharesOf
  // Returns false if the share does not exist for this video
  static async touchOfVideo (options: {
    url: string
    videoId: number
  }) {
    // Use the date of our process, like the crawl start date given to cleanOldSharesOf
    const [ , affectedCount ] = await VideoShareModel.sequelize.query(
      `UPDATE "videoShare" SET "updatedAt" = $now WHERE "url" = $url AND "videoId" = $videoId`,
      { type: QueryTypes.UPDATE, bind: { ...options, now: new Date() } }
    )

    return affectedCount !== 0
  }

  static cleanOldSharesOf (videoId: number, beforeUpdatedAt: Date) {
    const query = {
      where: {
        updatedAt: {
          [Op.lt]: beforeUpdatedAt
        },
        videoId,
        actorId: {
          [Op.notIn]: buildLocalActorIdsIn()
        }
      }
    }

    return VideoShareModel.destroy(query)
  }
}
