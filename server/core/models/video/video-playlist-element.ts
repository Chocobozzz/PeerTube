import {
  PlaylistElementObject,
  VideoChannelCollaboratorState,
  VideoPlaylistElement,
  VideoPlaylistElementType,
  VideoPrivacy
} from '@peertube/peertube-models'
import { runQueryTasks } from '@server/helpers/database-utils.js'
import { InternalEventEmitter } from '@server/lib/internal-event-emitter.js'
import { PROTECTED_VIDEO_PRIVACIES } from '@server/lib/video-privacy.js'
import { MUserAccountId } from '@server/types/models/index.js'
import {
  type MVideoPlaylistElement,
  MVideoPlaylistElementAP,
  MVideoPlaylistElementFormattable,
  MVideoPlaylistElementVideoThumbnail,
  MVideoPlaylistElementVideoUrl,
  MVideoPlaylistElementVideoUrlPlaylistPrivacy
} from '@server/types/models/video/video-playlist-element.js'
import { FindOptions, Op, QueryTypes, Transaction, literal } from 'sequelize'
import {
  AfterCreate,
  AfterDestroy,
  AfterUpdate,
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  Is,
  IsInt,
  Min,
  Table,
  UpdatedAt
} from 'sequelize-typescript'
import validator from 'validator'
import { isActivityPubUrlValid } from '../../helpers/custom-validators/activitypub/misc.js'
import { CONSTRAINTS_FIELDS, USER_EXPORT_MAX_ITEMS } from '../../initializers/constants.js'
import { AccountModel } from '../account/account.js'
import { SequelizeModel, buildSQLAttributes, getSort, throwIfNotValid } from '../shared/index.js'
import { getNextPositionOf, increasePositionOf, reassignPositionOf } from '../shared/position.js'
import { VideoPlaylistElementListQueryBuilder } from './sql/playlist/video-playlist-element-list-query-builder.js'
import { VideoPlaylistModel } from './video-playlist.js'
import { VideoModel, ScopeNames as VideoScopeNames } from './video.js'

@Table({
  tableName: 'videoPlaylistElement',
  indexes: [
    {
      // Playlist elements are sorted by position (with id tie-break)
      name: 'video_playlist_element_video_playlist_id_position_id',
      fields: [ 'videoPlaylistId', 'position', 'id' ]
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
export class VideoPlaylistElementModel extends SequelizeModel<VideoPlaylistElementModel> {
  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @AllowNull(true)
  @Is('VideoPlaylistUrl', value => throwIfNotValid(value, isActivityPubUrlValid, 'url', true))
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.VIDEO_PLAYLISTS.URL.max))
  declare url: string

  @AllowNull(false)
  @Default(1)
  @IsInt
  @Min(1)
  @Column
  declare position: number

  @AllowNull(true)
  @IsInt
  @Min(0)
  @Column
  declare startTimestamp: number

  @AllowNull(true)
  @IsInt
  @Min(0)
  @Column
  declare stopTimestamp: number

  @ForeignKey(() => VideoPlaylistModel)
  @Column
  declare videoPlaylistId: number

  @BelongsTo(() => VideoPlaylistModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'CASCADE'
  })
  declare VideoPlaylist: Awaited<VideoPlaylistModel>

  @ForeignKey(() => VideoModel)
  @Column
  declare videoId: number

  @BelongsTo(() => VideoModel, {
    foreignKey: {
      allowNull: true
    },
    onDelete: 'set null'
  })
  declare Video: Awaited<VideoModel>

  // ---------------------------------------------------------------------------

  @AfterCreate
  static notifyCreate (playlistElement: MVideoPlaylistElement) {
    InternalEventEmitter.Instance.emit('playlist-element-created', { playlistElement })
  }

  @AfterUpdate
  static notifyUpdate (playlistElement: MVideoPlaylistElement) {
    InternalEventEmitter.Instance.emit('playlist-element-updated', { playlistElement })
  }

  @AfterDestroy
  static notifyDestroy (playlistElement: MVideoPlaylistElement) {
    InternalEventEmitter.Instance.emit('playlist-element-deleted', { playlistElement })
  }

  // ---------------------------------------------------------------------------

  static getSQLAttributes (tableName: string, aliasPrefix = '') {
    return buildSQLAttributes({
      model: this,
      tableName,
      aliasPrefix
    })
  }

  // ---------------------------------------------------------------------------

  static deleteAllOf (videoPlaylistId: number, transaction?: Transaction) {
    const query = {
      where: {
        videoPlaylistId
      },
      transaction
    }

    return VideoPlaylistElementModel.destroy(query)
  }

  static listForApi (options: {
    start: number
    count: number
    videoPlaylistId: number
    serverAccount: AccountModel
    user?: MUserAccountId
  }) {
    const { start, count, videoPlaylistId, serverAccount, user } = options

    const queryOptions = {
      start,
      count,
      sort: 'position',

      videoPlaylistId,
      userId: user?.id,
      blockerAccountIds: user
        ? [ serverAccount.id, user.Account.id ]
        : [ serverAccount.id ]
    }

    return Promise.all([
      new VideoPlaylistElementListQueryBuilder(this.sequelize, queryOptions).count(),
      new VideoPlaylistElementListQueryBuilder(this.sequelize, queryOptions).list<MVideoPlaylistElementFormattable>()
    ]).then(([ total, data ]) => ({ total, data }))
  }

  static loadByPlaylistAndElement (options: {
    videoPlaylistId: number
    elementId: number | string
  }): Promise<MVideoPlaylistElement> {
    return VideoPlaylistElementModel.findOne({
      where: {
        id: options.elementId,
        videoPlaylistId: options.videoPlaylistId
      }
    })
  }

  static loadByPlaylistAndElementIdForAP (
    playlistId: number | string,
    playlistElementId: number
  ): Promise<MVideoPlaylistElementVideoUrlPlaylistPrivacy> {
    const playlistWhere = validator.default.isUUID('' + playlistId)
      ? { uuid: playlistId }
      : { id: playlistId }

    const query = {
      include: [
        {
          attributes: [ 'privacy' ],
          model: VideoPlaylistModel.unscoped(),
          where: playlistWhere
        },
        {
          attributes: [ 'url', 'privacy' ],
          model: VideoModel.unscoped()
        }
      ],
      where: {
        id: playlistElementId
      }
    }

    return VideoPlaylistElementModel.findOne(query)
  }

  // First element of the playlist that anyone can see, to generate the playlist thumbnail from its video
  static loadFirstVisibleElementWithVideoThumbnail (videoPlaylistId: number): Promise<MVideoPlaylistElementVideoThumbnail> {
    return VideoPlaylistElementModel.findOne(VideoPlaylistElementModel.buildFirstVisibleElementQuery(videoPlaylistId, true))
  }

  static loadFirstVisibleElementId (videoPlaylistId: number): Promise<Pick<MVideoPlaylistElement, 'id'>> {
    return VideoPlaylistElementModel.findOne(VideoPlaylistElementModel.buildFirstVisibleElementQuery(videoPlaylistId, false))
  }

  private static buildFirstVisibleElementQuery (videoPlaylistId: number, withThumbnails: boolean): FindOptions {
    return {
      attributes: withThumbnails ? undefined : [ 'id' ],
      order: getSort('position'),
      where: {
        videoPlaylistId,
        videoId: {
          [Op.notIn]: literal('(SELECT "videoId" FROM "videoBlacklist")')
        }
      },
      include: [
        {
          model: withThumbnails ? VideoModel.scope(VideoScopeNames.WITH_THUMBNAILS) : VideoModel.unscoped(),
          attributes: withThumbnails ? undefined : [],
          required: true,
          where: {
            privacy: {
              [Op.notIn]: [ ...PROTECTED_VIDEO_PRIVACIES ]
            }
          }
        }
      ]
    }
  }

  static async listLocalPlaylistIdsWithFirstVisibleVideo (videoId: number) {
    const query = 'SELECT DISTINCT "element"."videoPlaylistId" AS "id" FROM "videoPlaylistElement" "element" ' +
      'INNER JOIN "videoPlaylist" ON "videoPlaylist"."id" = "element"."videoPlaylistId" ' +
      'INNER JOIN "actor" ON "actor"."accountId" = "videoPlaylist"."ownerAccountId" AND "actor"."serverId" IS NULL ' +
      'WHERE "element"."videoId" = $videoId AND NOT EXISTS (' +
      'SELECT 1 FROM "videoPlaylistElement" "previous" ' +
      'INNER JOIN "video" ON "video"."id" = "previous"."videoId" ' +
      'WHERE "previous"."videoPlaylistId" = "element"."videoPlaylistId" AND "previous"."position" < "element"."position" ' +
      'AND "video"."privacy" NOT IN (' + [ ...PROTECTED_VIDEO_PRIVACIES ].join(', ') + ') ' +
      'AND NOT EXISTS (SELECT 1 FROM "videoBlacklist" WHERE "videoBlacklist"."videoId" = "video"."id")' +
      ')'

    const rows = await VideoPlaylistElementModel.sequelize.query<{ id: number }>(query, {
      type: QueryTypes.SELECT,
      bind: { videoId }
    })

    return rows.map(r => r.id)
  }

  // ---------------------------------------------------------------------------

  static listUrlsOfForAP (videoPlaylistId: number, start: number, count: number, t?: Transaction) {
    const getQuery = (forCount: boolean) => {
      return {
        attributes: forCount
          ? []
          : [ 'url' ],
        offset: start,
        limit: count,
        order: getSort('position'),
        where: {
          videoPlaylistId
        },
        transaction: t
      }
    }

    return runQueryTasks(t, [
      () => VideoPlaylistElementModel.count(getQuery(true)),
      () => VideoPlaylistElementModel.findAll(getQuery(false))
    ]).then(([ total, rows ]) => ({
      total,
      data: rows.map(e => e.url)
    }))
  }

  static listElementsForExport (videoPlaylistId: number): Promise<MVideoPlaylistElementVideoUrl[]> {
    return VideoPlaylistElementModel.findAll({
      where: {
        videoPlaylistId
      },
      include: [
        {
          attributes: [ 'url' ],
          model: VideoModel.unscoped(),
          required: true
        }
      ],
      order: getSort('position'),
      limit: USER_EXPORT_MAX_ITEMS
    })
  }

  // Elements of these videos, in the playlists of the account or of the channels it collaborates on
  static listElementsOfVideos (options: {
    accountId: number
    videoIds: number[]
  }) {
    const { accountId, videoIds } = options

    if (videoIds.length === 0) return []

    const query = 'SELECT "element"."id", "element"."videoId", "element"."startTimestamp", "element"."stopTimestamp", ' +
      '"videoPlaylist"."id" AS "playlistId", "videoPlaylist"."name" AS "playlistName", "videoPlaylist"."uuid" AS "playlistUUID" ' +
      'FROM "videoPlaylistElement" "element" ' +
      'INNER JOIN "videoPlaylist" ON "videoPlaylist"."id" = "element"."videoPlaylistId" ' +
      'WHERE "element"."videoId" IN (:videoIds) AND (' +
      '  "videoPlaylist"."ownerAccountId" = :accountId OR ' +
      '  "videoPlaylist"."videoChannelId" IN (' +
      '    SELECT "channelId" FROM "videoChannelCollaborator" WHERE "accountId" = :accountId AND "state" = :state' +
      '  )' +
      ') ' +
      'ORDER BY "videoPlaylist"."id", "element"."position", "element"."id"'

    return VideoPlaylistElementModel.sequelize.query<{
      id: number
      videoId: number
      startTimestamp: number
      stopTimestamp: number
      playlistId: number
      playlistName: string
      playlistUUID: string
    }>(query, {
      type: QueryTypes.SELECT,
      replacements: { accountId, videoIds, state: VideoChannelCollaboratorState.ACCEPTED }
    })
  }

  static listPlaylistIdsForVideoId (videoId: number): Promise<number[]> {
    return VideoPlaylistElementModel.findAll({
      attributes: [ 'videoPlaylistId' ],
      raw: true,
      where: {
        videoId
      },
      limit: 1000
    }).then(rows => rows.map(r => r.videoPlaylistId))
  }

  // ---------------------------------------------------------------------------

  static getNextPositionOf (videoPlaylistId: number, transaction?: Transaction) {
    return getNextPositionOf({
      model: VideoPlaylistElementModel,
      columnName: 'position',
      where: { videoPlaylistId },
      transaction
    })
  }

  static reassignPositionOf (options: {
    videoPlaylistId: number
    firstPosition: number
    endPosition: number
    newPosition: number
    transaction?: Transaction
  }) {
    const { videoPlaylistId, firstPosition, endPosition, newPosition, transaction } = options

    return reassignPositionOf({
      model: VideoPlaylistElementModel,
      columnName: 'position',
      where: { videoPlaylistId },
      transaction,

      firstPosition,
      endPosition,
      newPosition
    })
  }

  static increasePositionOf (options: {
    videoPlaylistId: number
    fromPosition: number
    by: number
    transaction?: Transaction
  }) {
    const { videoPlaylistId, fromPosition, by, transaction } = options

    return increasePositionOf({
      model: VideoPlaylistElementModel,
      columnName: 'position',
      where: { videoPlaylistId },
      transaction,

      fromPosition,
      by
    })
  }

  // ---------------------------------------------------------------------------

  toFormattedJSON (
    this: MVideoPlaylistElementFormattable,
    options: { accountId?: number } = {}
  ): VideoPlaylistElement {
    return {
      id: this.id,
      position: this.position,
      startTimestamp: this.startTimestamp,
      stopTimestamp: this.stopTimestamp,

      type: this.getType(options.accountId),

      video: this.getVideoElement(options.accountId)
    }
  }

  getType (this: MVideoPlaylistElementFormattable, accountId?: number) {
    const video = this.Video

    if (!video) return VideoPlaylistElementType.DELETED

    // Owned video, don't filter it
    if (accountId && video.VideoChannel.Account.id === accountId) return VideoPlaylistElementType.REGULAR

    const isUnavailable = video.isBlacklisted() || video.isBlocked()

    // Internal video? A blocked internal video must not be visible to logged in users
    if (video.privacy === VideoPrivacy.INTERNAL && accountId) {
      return isUnavailable
        ? VideoPlaylistElementType.UNAVAILABLE
        : VideoPlaylistElementType.REGULAR
    }

    // Private, internal and password protected videos cannot be read without appropriate access (ownership, internal)
    if (PROTECTED_VIDEO_PRIVACIES.has(video.privacy)) {
      return VideoPlaylistElementType.PRIVATE
    }

    if (isUnavailable) return VideoPlaylistElementType.UNAVAILABLE

    return VideoPlaylistElementType.REGULAR
  }

  getVideoElement (this: MVideoPlaylistElementFormattable, accountId?: number) {
    if (!this.Video) return null
    if (this.getType(accountId) !== VideoPlaylistElementType.REGULAR) return null

    return this.Video.toFormattedJSON()
  }

  toActivityPubObject (this: MVideoPlaylistElementAP): PlaylistElementObject {
    // AP requests are anonymous: mask the URL of videos that cannot be publicly read
    const canSeeVideoUrl = this.Video && !PROTECTED_VIDEO_PRIVACIES.has(this.Video.privacy)

    const base: PlaylistElementObject = {
      id: this.url,
      type: 'PlaylistElement',

      url: canSeeVideoUrl ? this.Video.url : null,
      position: this.position
    }

    if (this.startTimestamp) base.startTimestamp = this.startTimestamp
    if (this.stopTimestamp) base.stopTimestamp = this.stopTimestamp

    return base
  }
}
