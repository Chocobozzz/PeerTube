import { getAllPrivacies } from '@peertube/peertube-core-utils'
import {
  CacheFileObject,
  FileStorage,
  type FileStorageType,
  RedundancyInformation,
  VideoInclude,
  VideoRedundanciesTarget,
  VideoRedundancy,
  VideoRedundancyStrategy,
  VideoRedundancyStrategyWithManual
} from '@peertube/peertube-models'
import { isTestInstance } from '@peertube/peertube-node-utils'
import { afterCommitIfTransaction } from '@server/helpers/database-utils.js'
import { removeRedundancyObjects } from '@server/lib/object-storage/redundancy.js'
import { getHLSRedundancyDirectory } from '@server/lib/paths.js'
import { getServerActor } from '@server/models/application/application.js'
import {
  MStreamingPlaylistVideo,
  MVideoForRedundancyAPI,
  MVideoRedundancy,
  MVideoRedundancyAP,
  MVideoRedundancyVideo
} from '@server/types/models/index.js'
import { remove } from 'fs-extra/esm'
import sample from 'lodash-es/sample.js'
import { Op, QueryTypes, Transaction } from 'sequelize'
import {
  AllowNull,
  BeforeDestroy,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  ForeignKey,
  Is,
  Scopes,
  Table,
  UpdatedAt
} from 'sequelize-typescript'
import { isActivityPubUrlValid } from '../../helpers/custom-validators/activitypub/misc.js'
import { createLogger } from '../../helpers/logger.js'
import { CONFIG } from '../../initializers/config.js'
import { CONSTRAINTS_FIELDS } from '../../initializers/constants.js'
import { ActorModel } from '../actor/actor.js'
import { ServerModel } from '../server/server.js'
import { doesExist, parseAggregateResult, SequelizeModel, throwIfNotValid } from '../shared/index.js'
import { VideoChannelModel } from '../video/video-channel.js'
import { BuildVideosListQueryOptions, VideosIdListQueryBuilder } from '../video/sql/video/index.js'
import { VideoStreamingPlaylistModel } from '../video/video-streaming-playlist.js'
import { VideoModel } from '../video/video.js'

const logger = createLogger()

export enum ScopeNames {
  WITH_VIDEO = 'WITH_VIDEO'
}

@Scopes(() => ({
  [ScopeNames.WITH_VIDEO]: {
    include: [
      {
        model: VideoStreamingPlaylistModel,
        required: false,
        include: [
          {
            model: VideoModel,
            required: true
          }
        ]
      }
    ]
  }
}))
@Table({
  tableName: 'videoRedundancy',
  indexes: [
    {
      fields: [ 'videoStreamingPlaylistId' ]
    },
    {
      fields: [ 'actorId' ]
    },
    {
      fields: [ 'expiresOn' ]
    },
    {
      fields: [ 'url' ],
      unique: true
    }
  ]
})
export class VideoRedundancyModel extends SequelizeModel<VideoRedundancyModel> {
  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @AllowNull(true)
  @Column
  declare expiresOn: Date

  @AllowNull(false)
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.VIDEOS_REDUNDANCY.URL.max))
  declare fileUrl: string

  @AllowNull(false)
  @Is('VideoRedundancyUrl', value => throwIfNotValid(value, isActivityPubUrlValid, 'url'))
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.VIDEOS_REDUNDANCY.URL.max))
  declare url: string

  @AllowNull(true)
  @Column
  declare strategy: string // Only used by us

  // Where the files of our duplicated videos are, null for redundancies of other instances
  @AllowNull(true)
  @Column
  declare storage: FileStorageType

  @ForeignKey(() => VideoStreamingPlaylistModel)
  @Column
  declare videoStreamingPlaylistId: number

  @BelongsTo(() => VideoStreamingPlaylistModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'cascade'
  })
  declare VideoStreamingPlaylist: Awaited<VideoStreamingPlaylistModel>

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

  @BeforeDestroy
  static async removeFiles (instance: VideoRedundancyModel, options: { transaction?: Transaction }) {
    if (!instance.isLocal()) return

    let playlist: MStreamingPlaylistVideo

    try {
      playlist = await VideoStreamingPlaylistModel.loadWithVideo(instance.videoStreamingPlaylistId, options.transaction)
    } catch (err) {
      logger.error('Cannot load streaming playlist of redundancy %d to remove its files.', instance.id, { err })
    }

    if (!playlist) return

    const video = playlist.Video
    const storage = instance.storage

    afterCommitIfTransaction(options.transaction, () => {
      logger.info('Removing duplicated video streaming playlist of video ' + video.uuid)

      const promise = storage === FileStorage.OBJECT_STORAGE
        ? removeRedundancyObjects(video)
        : remove(getHLSRedundancyDirectory(video))

      promise.catch(err => logger.error('Cannot delete duplicated video streaming playlist of video ' + video.uuid, { err }))
    })
  }

  static async listLocalByStreamingPlaylistId (
    videoStreamingPlaylistId: number,
    transaction?: Transaction
  ): Promise<MVideoRedundancyVideo[]> {
    const actor = await getServerActor()

    const query = {
      where: {
        actorId: actor.id,
        videoStreamingPlaylistId
      },
      transaction
    }

    return VideoRedundancyModel.scope(ScopeNames.WITH_VIDEO).findAll(query)
  }

  static async listDuplicatedVideosNotInStorage (storage: FileStorageType): Promise<MVideoRedundancyVideo[]> {
    const actor = await getServerActor()

    const query = {
      where: {
        actorId: actor.id,
        storage: {
          [Op.ne]: storage
        }
      }
    }

    return VideoRedundancyModel.scope(ScopeNames.WITH_VIDEO).findAll(query)
  }

  static async loadLocalByStreamingPlaylistId (videoStreamingPlaylistId: number): Promise<MVideoRedundancyVideo> {
    const actor = await getServerActor()

    const query = {
      where: {
        actorId: actor.id,
        videoStreamingPlaylistId
      }
    }

    return VideoRedundancyModel.scope(ScopeNames.WITH_VIDEO).findOne(query)
  }

  static loadByIdWithVideo (id: number, transaction?: Transaction): Promise<MVideoRedundancyVideo> {
    const query = {
      where: { id },
      transaction
    }

    return VideoRedundancyModel.scope(ScopeNames.WITH_VIDEO).findOne(query)
  }

  static loadByUrl (url: string, transaction?: Transaction): Promise<MVideoRedundancy> {
    const query = {
      where: {
        url
      },
      transaction
    }

    return VideoRedundancyModel.findOne(query)
  }

  static loadRemoteByStreamingPlaylistAndHost (options: {
    videoStreamingPlaylistId: number
    host: string
    transaction: Transaction
  }): Promise<MVideoRedundancy> {
    const { videoStreamingPlaylistId, host, transaction } = options

    const query = {
      where: {
        videoStreamingPlaylistId
      },
      include: [
        {
          attributes: [],
          model: ActorModel.unscoped(),
          required: true,
          include: [
            {
              attributes: [],
              model: ServerModel.unscoped(),
              required: true,
              where: { host }
            }
          ]
        }
      ],
      transaction
    }

    return VideoRedundancyModel.findOne(query)
  }

  static async countRemoteByStreamingPlaylist (videoStreamingPlaylistId: number, transaction: Transaction) {
    const actor = await getServerActor()

    return VideoRedundancyModel.count({
      where: {
        videoStreamingPlaylistId,
        actorId: {
          [Op.ne]: actor.id
        }
      },
      transaction
    })
  }

  // ---------------------------------------------------------------------------
  // Select redundancy candidates
  // ---------------------------------------------------------------------------

  static async findMostViewToDuplicate (randomizedFactor: number) {
    const rows = await this.listCandidatesToDuplicate({ sort: '-views', count: randomizedFactor })

    return this.getVideoSample(rows)
  }

  static async findTrendingToDuplicate (randomizedFactor: number) {
    const rows = await this.listCandidatesToDuplicate({ sort: '-trending', count: randomizedFactor })

    return this.getVideoSample(rows)
  }

  static async findRecentlyAddedToDuplicate (randomizedFactor: number, minViews: number) {
    const rows = await this.listCandidatesToDuplicate({ sort: '-publishedAt', count: randomizedFactor, viewsMin: minViews })

    return this.getVideoSample(rows)
  }

  private static async listCandidatesToDuplicate (
    options: Pick<BuildVideosListQueryOptions, 'sort' | 'count' | 'viewsMin'>
  ): Promise<{ id: number }[]> {
    const serverActor = await getServerActor()

    return new VideosIdListQueryBuilder(this.sequelize).queryVideoIds({
      ...options,

      start: 0,

      isLocal: false,
      isLive: false,
      redundancyCandidateOfActorId: serverActor.id,

      followScope: null,
      serverAccountIdForBlock: null,

      trendingDays: CONFIG.TRENDING.VIDEOS.INTERVAL_DAYS,
      trendingTieBreakByViews: true
    })
  }

  private static getVideoSample (rows: { id: number }[]) {
    if (rows.length === 0) return undefined

    return VideoModel.loadWithFiles(sample(rows).id, undefined, !isTestInstance())
  }

  static async doesLocalExistForVideo (videoId: number) {
    const actor = await getServerActor()

    const query = 'SELECT 1 FROM "videoRedundancy" ' +
      'INNER JOIN "videoStreamingPlaylist" ON "videoStreamingPlaylist"."id" = "videoRedundancy"."videoStreamingPlaylistId" ' +
      'WHERE "videoStreamingPlaylist"."videoId" = $videoId AND "videoRedundancy"."actorId" = $actorId LIMIT 1'

    return doesExist({ sequelize: this.sequelize, query, bind: { videoId, actorId: actor.id } })
  }

  // ---------------------------------------------------------------------------

  static async loadOldestLocalExpired (strategy: VideoRedundancyStrategy, expiresAfterMs: number): Promise<MVideoRedundancyVideo> {
    const expiredDate = new Date()
    expiredDate.setMilliseconds(expiredDate.getMilliseconds() - expiresAfterMs)

    const actor = await getServerActor()

    const query = {
      where: {
        actorId: actor.id,
        strategy,
        createdAt: {
          [Op.lt]: expiredDate
        }
      }
    }

    return VideoRedundancyModel.scope([ ScopeNames.WITH_VIDEO ]).findOne(query)
  }

  static async listLocalExpired (): Promise<MVideoRedundancyVideo[]> {
    const actor = await getServerActor()

    const query = {
      where: {
        actorId: actor.id,
        expiresOn: {
          [Op.lt]: new Date()
        }
      }
    }

    return VideoRedundancyModel.scope([ ScopeNames.WITH_VIDEO ]).findAll(query)
  }

  static async listRemoteExpired () {
    const actor = await getServerActor()

    const query = {
      where: {
        actorId: {
          [Op.ne]: actor.id
        },
        expiresOn: {
          [Op.lt]: new Date(),
          [Op.ne]: null
        }
      }
    }

    return VideoRedundancyModel.scope([ ScopeNames.WITH_VIDEO ]).findAll(query)
  }

  static async listLocalOfServer (serverId: number) {
    const actor = await getServerActor()

    const query = {
      where: {
        actorId: actor.id
      },
      include: [
        {
          model: VideoStreamingPlaylistModel.unscoped(),
          required: true,
          include: [
            {
              model: VideoModel,
              required: true,
              include: [
                {
                  attributes: [],
                  model: VideoChannelModel.unscoped(),
                  required: true,
                  include: [
                    {
                      attributes: [],
                      model: ActorModel.unscoped(),
                      required: true,
                      where: {
                        serverId
                      }
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    }

    return VideoRedundancyModel.findAll(query)
  }

  static async listForApi (options: {
    start: number
    count: number
    sort: string
    target: VideoRedundanciesTarget
    strategy?: string
  }) {
    const { start, count, sort, target, strategy } = options

    return VideoModel.listForApi({
      start,
      count,
      sort,
      nsfw: null,
      followScope: null,

      include: VideoInclude.FILES | VideoInclude.BLACKLISTED | VideoInclude.NOT_PUBLISHED_STATE | VideoInclude.BLOCKED_OWNER,
      privacyOneOf: getAllPrivacies(),
      skipPrivateIncludeCheck: true,

      isLocal: target === 'my-videos',

      redundancyStrategy: strategy,
      localRedundancy: target === 'remote-videos'
        ? true
        : undefined,
      includeRedundancy: true,
      hasRedundancy: true,
      tableAttributes: {
        fullRedundancy: true
      }
    })
  }

  static async getStats (strategy: VideoRedundancyStrategyWithManual) {
    const actor = await getServerActor()

    const sql = `WITH "tmp" AS ` +
      `(` +
      `SELECT "videoStreamingFile"."size" AS "videoStreamingFileSize", "videoStreamingPlaylist"."videoId" AS "videoStreamingVideoId"` +
      `FROM "videoRedundancy" AS "videoRedundancy" ` +
      `LEFT JOIN "videoStreamingPlaylist" ON "videoRedundancy"."videoStreamingPlaylistId" = "videoStreamingPlaylist"."id" ` +
      `LEFT JOIN "videoFile" AS "videoStreamingFile" ` +
      `ON "videoStreamingPlaylist"."id" = "videoStreamingFile"."videoStreamingPlaylistId" ` +
      `WHERE "videoRedundancy"."strategy" = :strategy AND "videoRedundancy"."actorId" = :actorId` +
      `), ` +
      `"audioTracks" AS ` +
      `(` +
      `SELECT COALESCE(SUM("videoAudioTrack"."size"), 0) AS "size" FROM "videoRedundancy" ` +
      `INNER JOIN "videoAudioTrack" ` +
      `ON "videoAudioTrack"."videoStreamingPlaylistId" = "videoRedundancy"."videoStreamingPlaylistId" ` +
      `WHERE "videoRedundancy"."strategy" = :strategy AND "videoRedundancy"."actorId" = :actorId` +
      `) ` +
      `SELECT ` +
      `COALESCE(SUM("videoStreamingFileSize"), 0) + (SELECT "size" FROM "audioTracks") AS "totalUsed", ` +
      `COUNT(DISTINCT "videoStreamingVideoId") AS "totalVideos", ` +
      `COUNT(*) AS "totalVideoFiles" ` +
      `FROM "tmp"`

    return VideoRedundancyModel.sequelize.query<any>(sql, {
      replacements: { strategy, actorId: actor.id },
      type: QueryTypes.SELECT
    }).then(([ row ]) => ({
      totalUsed: parseAggregateResult(row.totalUsed),
      totalVideos: row.totalVideos,
      totalVideoFiles: row.totalVideoFiles
    }))
  }

  static async listVideoUUIDOfDuplicated (storage: FileStorageType) {
    const actor = await getServerActor()

    const sql = `SELECT DISTINCT "video"."uuid" ` +
      `FROM "videoRedundancy" ` +
      `INNER JOIN "videoStreamingPlaylist" ON "videoRedundancy"."videoStreamingPlaylistId" = "videoStreamingPlaylist"."id" ` +
      `INNER JOIN "video" ON "videoStreamingPlaylist"."videoId" = "video"."id" ` +
      `WHERE "videoRedundancy"."actorId" = :actorId AND "videoRedundancy"."storage" = :storage`

    const rows = await VideoRedundancyModel.sequelize.query<{ uuid: string }>(sql, {
      replacements: { actorId: actor.id, storage },
      type: QueryTypes.SELECT
    })

    return new Set(rows.map(r => r.uuid))
  }

  static toFormattedJSONStatic (video: MVideoForRedundancyAPI, audioTracksSizeByPlaylist: Map<number, number>): VideoRedundancy {
    const streamingPlaylistsRedundancies: RedundancyInformation[] = []

    for (const playlist of video.VideoStreamingPlaylists) {
      const size = playlist.VideoFiles.reduce((a, b) => a + b.size, audioTracksSizeByPlaylist.get(playlist.id))

      for (const redundancy of playlist.RedundancyVideos) {
        streamingPlaylistsRedundancies.push({
          id: redundancy.id,
          fileUrl: redundancy.fileUrl,
          strategy: redundancy.strategy,
          createdAt: redundancy.createdAt,
          updatedAt: redundancy.updatedAt,
          expiresOn: redundancy.expiresOn,
          size
        })
      }
    }

    return {
      id: video.id,
      name: video.name,
      url: video.url,
      uuid: video.uuid,

      redundancies: {
        streamingPlaylists: streamingPlaylistsRedundancies
      }
    }
  }

  getVideo () {
    return this.VideoStreamingPlaylist.Video
  }

  getVideoUUID () {
    return this.getVideo()?.uuid
  }

  isLocal () {
    return !!this.strategy
  }

  toActivityPubObject (this: MVideoRedundancyAP): CacheFileObject {
    return {
      id: this.url,
      type: 'CacheFile',
      object: this.VideoStreamingPlaylist.Video.url,
      expires: this.expiresOn ? this.expiresOn.toISOString() : null,
      url: {
        type: 'Link',
        mediaType: 'application/x-mpegURL',
        href: this.fileUrl
      }
    }
  }
}
