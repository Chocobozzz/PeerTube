import { buildPlaylistEmbedPath, buildPlaylistWatchPath, maxBy } from '@peertube/peertube-core-utils'
import {
  PlaylistObject,
  ThumbnailAspectRatio,
  VideoPlaylist,
  VideoPlaylistPrivacy,
  VideoPlaylistType,
  type FileStorageType,
  type VideoPlaylistPrivacyType,
  type VideoPlaylistType_Type
} from '@peertube/peertube-models'
import { uuidToShort } from '@peertube/peertube-node-utils'
import { generateImageFilename } from '@server/helpers/image-utils.js'
import { activityPubCollectionPagination } from '@server/lib/activitypub/collection.js'
import { InternalEventEmitter } from '@server/lib/internal-event-emitter.js'
import { MAccountId, MChannelId, MVideoPlaylistElement } from '@server/types/models/index.js'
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
  HasMany,
  Is,
  Scopes,
  Table,
  UpdatedAt
} from 'sequelize-typescript'
import { isActivityPubUrlValid } from '../../helpers/custom-validators/activitypub/misc.js'
import { isUUIDValid } from '../../helpers/custom-validators/misc.js'
import {
  isVideoPlaylistDescriptionValid,
  isVideoPlaylistNameValid,
  isVideoPlaylistPrivacyValid
} from '../../helpers/custom-validators/video-playlists.js'
import {
  ACTIVITY_PUB,
  CONSTRAINTS_FIELDS,
  USER_EXPORT_MAX_ITEMS,
  VIDEO_PLAYLIST_PRIVACIES,
  VIDEO_PLAYLIST_TYPES
} from '../../initializers/constants.js'
import { MThumbnail } from '../../types/models/video/thumbnail.js'
import {
  MVideoPlaylistAP,
  MVideoPlaylistAccountThumbnail,
  MVideoPlaylistFormattable,
  MVideoPlaylistFull,
  MVideoPlaylistFullSummary,
  MVideoPlaylistSummaryWithElements,
  MVideoPlaylistThumbnail,
  type MVideoPlaylist
} from '../../types/models/video/video-playlist.js'
import { AccountModel, ScopeNames as AccountScopeNames } from '../account/account.js'
import { ActorModel } from '../actor/actor.js'
import {
  SequelizeModel,
  buildSQLAttributes,
  buildTrigramSearchIndex,
  buildWhereIdOrUUID,
  bumpUpdatedAt,
  isOutdated,
  setAsUpdated,
  throwIfNotValid
} from '../shared/index.js'
import { getNextPositionOf, increasePositionOf, reassignPositionOf } from '../shared/position.js'
import { ListVideoPlaylistsOptions, VideoPlaylistListQueryBuilder } from './sql/playlist/video-playlist-list-query-builder.js'
import { ThumbnailModel } from './thumbnail.js'
import { VideoChannelCollaboratorModel } from './video-channel-collaborator.js'
import { VideoChannelModel, ScopeNames as VideoChannelScopeNames } from './video-channel.js'
import { VideoPlaylistElementModel } from './video-playlist-element.js'

enum ScopeNames {
  WITH_VIDEOS_LENGTH = 'WITH_VIDEOS_LENGTH',
  WITH_ACCOUNT_AND_CHANNEL_SUMMARY = 'WITH_ACCOUNT_AND_CHANNEL_SUMMARY',
  WITH_ACCOUNT = 'WITH_ACCOUNT',
  WITH_THUMBNAIL = 'WITH_THUMBNAIL',
  WITH_ACCOUNT_AND_CHANNEL = 'WITH_ACCOUNT_AND_CHANNEL'
}

function getVideoLengthSelect () {
  return 'SELECT COUNT("id") FROM "videoPlaylistElement" WHERE "videoPlaylistId" = "VideoPlaylistModel"."id"'
}

@Scopes(() => ({
  [ScopeNames.WITH_THUMBNAIL]: {
    include: [
      {
        model: ThumbnailModel,
        required: false
      }
    ]
  },
  [ScopeNames.WITH_VIDEOS_LENGTH]: {
    attributes: {
      include: [
        [
          literal(`(${getVideoLengthSelect()})`),
          'videosLength'
        ]
      ]
    }
  } as FindOptions,
  [ScopeNames.WITH_ACCOUNT]: {
    include: [
      {
        model: AccountModel,
        required: true
      }
    ]
  },
  [ScopeNames.WITH_ACCOUNT_AND_CHANNEL_SUMMARY]: {
    include: [
      {
        model: AccountModel.scope(AccountScopeNames.SUMMARY),
        required: true
      },
      {
        model: VideoChannelModel.scope(VideoChannelScopeNames.SUMMARY),
        required: false
      }
    ]
  },
  [ScopeNames.WITH_ACCOUNT_AND_CHANNEL]: {
    include: [
      {
        model: AccountModel,
        required: true
      },
      {
        model: VideoChannelModel,
        required: false
      }
    ]
  }
}))
@Table({
  tableName: 'videoPlaylist',
  indexes: [
    buildTrigramSearchIndex('video_playlist_name_trigram', 'name'),

    {
      fields: [ 'ownerAccountId' ]
    },
    {
      fields: [ 'videoChannelId' ]
    },
    {
      fields: [ 'url' ],
      unique: true
    },
    {
      fields: [ 'uuid' ],
      unique: true
    }
  ]
})
export class VideoPlaylistModel extends SequelizeModel<VideoPlaylistModel> {
  // To skip updates older than the stored state
  @AllowNull(true)
  @Column
  declare remoteUpdatedAt: Date

  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @AllowNull(false)
  @Is('VideoPlaylistName', value => throwIfNotValid(value, isVideoPlaylistNameValid, 'name'))
  @Column
  declare name: string

  @AllowNull(true)
  @Is('VideoPlaylistDescription', value => throwIfNotValid(value, isVideoPlaylistDescriptionValid, 'description', true))
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.VIDEO_PLAYLISTS.DESCRIPTION.max))
  declare description: string

  @AllowNull(false)
  @Is('VideoPlaylistPrivacy', value => throwIfNotValid(value, isVideoPlaylistPrivacyValid, 'privacy'))
  @Column
  declare privacy: VideoPlaylistPrivacyType

  @AllowNull(false)
  @Is('VideoPlaylistUrl', value => throwIfNotValid(value, isActivityPubUrlValid, 'url'))
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.VIDEO_PLAYLISTS.URL.max))
  declare url: string

  @AllowNull(false)
  @Default(DataType.UUIDV4)
  @Is('VideoPlaylistUUID', value => throwIfNotValid(value, isUUIDValid, 'uuid'))
  @Column(DataType.UUID)
  declare uuid: string

  @AllowNull(false)
  @Default(VideoPlaylistType.REGULAR)
  @Column
  declare type: VideoPlaylistType_Type

  @AllowNull(true)
  @Column
  declare videoChannelPosition: number

  @ForeignKey(() => AccountModel)
  @Column
  declare ownerAccountId: number

  @BelongsTo(() => AccountModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'CASCADE'
  })
  declare OwnerAccount: Awaited<AccountModel>

  @ForeignKey(() => VideoChannelModel)
  @Column
  declare videoChannelId: number

  @BelongsTo(() => VideoChannelModel, {
    foreignKey: {
      allowNull: true
    },
    onDelete: 'CASCADE'
  })
  declare VideoChannel: Awaited<VideoChannelModel>

  @HasMany(() => VideoPlaylistElementModel, {
    foreignKey: {
      name: 'videoPlaylistId',
      allowNull: false
    },
    onDelete: 'CASCADE'
  })
  declare VideoPlaylistElements: Awaited<VideoPlaylistElementModel>[]

  @HasMany(() => ThumbnailModel, {
    foreignKey: {
      name: 'videoPlaylistId',
      allowNull: true
    },
    onDelete: 'CASCADE',
    hooks: true
  })
  declare Thumbnails: Awaited<ThumbnailModel>[]

  // ---------------------------------------------------------------------------

  @AfterCreate
  static notifyCreate (playlist: MVideoPlaylist) {
    InternalEventEmitter.Instance.emit('playlist-created', { playlist })
  }

  @AfterUpdate
  static notifyUpdate (playlist: MVideoPlaylist) {
    InternalEventEmitter.Instance.emit('playlist-updated', { playlist })
  }

  @AfterDestroy
  static notifyDestroy (playlist: MVideoPlaylist) {
    InternalEventEmitter.Instance.emit('playlist-deleted', { playlist })
  }

  // ---------------------------------------------------------------------------

  static getSQLAttributes (tableName: string, aliasPrefix = '') {
    return buildSQLAttributes({
      model: this,
      tableName,
      aliasPrefix
    })
  }

  static getSQLSummaryAttributes (tableName: string, aliasPrefix = '') {
    return buildSQLAttributes({
      model: this,
      tableName,
      aliasPrefix,
      includeAttributes: [ 'id', 'name', 'type' ]
    })
  }

  // ---------------------------------------------------------------------------

  static listForApi (options: ListVideoPlaylistsOptions) {
    return Promise.all([
      new VideoPlaylistListQueryBuilder(VideoPlaylistModel.sequelize, options).list<MVideoPlaylistFormattable>(),
      new VideoPlaylistListQueryBuilder(VideoPlaylistModel.sequelize, options).count()
    ]).then(([ rows, count ]) => {
      return { total: count, data: rows }
    })
  }

  static searchForApi (
    options: Pick<
      ListVideoPlaylistsOptions,
      'followerActorId' | 'search' | 'host' | 'uuids' | 'start' | 'count' | 'sort' | 'blockerAccountIds'
    >
  ) {
    return VideoPlaylistModel.listForApi({
      ...options,

      type: VideoPlaylistType.REGULAR,
      listMyPlaylists: false,
      withVideos: true
    })
  }

  static listPublicUrlsOfForAP (options: { account?: MAccountId, channel?: MChannelId }, start: number, count: number) {
    const where = {
      privacy: VideoPlaylistPrivacy.PUBLIC
    }

    if (options.account) {
      Object.assign(where, { ownerAccountId: options.account.id })
    }

    if (options.channel) {
      Object.assign(where, { videoChannelId: options.channel.id })
    }

    const getQuery = (forCount: boolean) => {
      return {
        attributes: forCount === true
          ? []
          : [ 'url' ],
        offset: start,
        limit: count,
        where
      }
    }

    return Promise.all([
      VideoPlaylistModel.count(getQuery(true)),
      VideoPlaylistModel.findAll(getQuery(false))
    ]).then(([ total, rows ]) => ({
      total,
      data: rows.map(p => p.url)
    }))
  }

  static async listPlaylistSummariesOf (accountId: number, videoIds: number[]): Promise<MVideoPlaylistSummaryWithElements[]> {
    const elementsInclude = {
      attributes: [ 'id', 'videoId', 'startTimestamp', 'stopTimestamp' ],
      model: VideoPlaylistElementModel.unscoped(),
      where: {
        videoId: {
          [Op.in]: videoIds
        }
      },
      required: true
    }

    const attributes = [ 'id', 'name', 'uuid' ]

    const owned = await VideoPlaylistModel.findAll({
      attributes,
      where: { ownerAccountId: accountId },
      include: [ elementsInclude ]
    })

    const collaborations = await VideoPlaylistModel.findAll({
      attributes,
      include: [
        elementsInclude,

        {
          model: VideoChannelModel.unscoped(),
          required: true,
          include: [
            {
              model: VideoChannelCollaboratorModel.unscoped(),
              required: true,
              where: {
                accountId
              }
            }
          ]
        }
      ]
    })

    return [ ...owned, ...collaborations ]
  }

  static listPlaylistForExport (accountId: number): Promise<MVideoPlaylistFull[]> {
    return VideoPlaylistModel
      .scope([ ScopeNames.WITH_ACCOUNT_AND_CHANNEL, ScopeNames.WITH_VIDEOS_LENGTH, ScopeNames.WITH_THUMBNAIL ])
      .findAll({
        where: {
          ownerAccountId: accountId
        },
        limit: USER_EXPORT_MAX_ITEMS
      })
  }

  static listPlaylistOfChannel (channelId: number, transaction: Transaction): Promise<MVideoPlaylistFull[]> {
    return VideoPlaylistModel
      .scope([ ScopeNames.WITH_ACCOUNT_AND_CHANNEL, ScopeNames.WITH_VIDEOS_LENGTH, ScopeNames.WITH_THUMBNAIL ])
      .findAll({
        where: {
          videoChannelId: channelId
        },
        limit: 150,
        transaction
      })
  }

  static async listLocalIds (): Promise<number[]> {
    const rows = await VideoPlaylistModel.unscoped().findAll({
      attributes: [ 'id' ],
      raw: true,
      include: [
        {
          attributes: [],
          model: AccountModel.unscoped(),
          required: true,
          include: [
            {
              attributes: [],
              model: ActorModel.unscoped(),
              required: true,
              where: {
                serverId: null
              }
            }
          ]
        }
      ]
    })

    return rows.map(r => r.id)
  }

  // ---------------------------------------------------------------------------

  static doesPlaylistExist (url: string) {
    const query = {
      attributes: [ 'id' ],
      where: {
        url
      }
    }

    return VideoPlaylistModel
      .findOne(query)
      .then(e => !!e)
  }

  static isUUIDUsedByAnotherPlaylist (options: {
    uuid: string
    url: string
  }) {
    const query = {
      attributes: [ 'id' ],
      where: {
        uuid: options.uuid,
        url: { [Op.ne]: options.url }
      }
    }

    return VideoPlaylistModel
      .findOne(query)
      .then(e => !!e)
  }

  // Local playlists that own at least one thumbnail that is not on the target storage yet
  static async listLocalIdsToMove (targetStorage: FileStorageType) {
    const query = 'SELECT DISTINCT "videoPlaylist"."id" FROM "videoPlaylist" ' +
      'INNER JOIN "actor" ON "actor"."accountId" = "videoPlaylist"."ownerAccountId" AND "actor"."serverId" IS NULL ' +
      'INNER JOIN "thumbnail" ON "thumbnail"."videoPlaylistId" = "videoPlaylist"."id" ' +
      'WHERE "thumbnail"."fileUrl" IS NULL AND "thumbnail"."storage" != $targetStorage'

    const rows = await this.sequelize.query<{ id: number }>(query, {
      type: QueryTypes.SELECT,
      bind: { targetStorage }
    })

    return rows.map(r => r.id)
  }

  static loadWithAccountAndChannelSummary (id: number | string, transaction: Transaction): Promise<MVideoPlaylistFullSummary> {
    const where = buildWhereIdOrUUID(id)

    const query = {
      where,
      transaction
    }

    return VideoPlaylistModel
      .scope([ ScopeNames.WITH_ACCOUNT_AND_CHANNEL_SUMMARY, ScopeNames.WITH_VIDEOS_LENGTH, ScopeNames.WITH_THUMBNAIL ])
      .findOne(query)
  }

  static loadWithAccountAndChannel (id: number | string, transaction: Transaction): Promise<MVideoPlaylistFull> {
    const where = buildWhereIdOrUUID(id)

    const query = {
      where,
      transaction
    }

    return VideoPlaylistModel
      .scope([ ScopeNames.WITH_ACCOUNT_AND_CHANNEL, ScopeNames.WITH_VIDEOS_LENGTH, ScopeNames.WITH_THUMBNAIL ])
      .findOne(query)
  }

  static loadByUrl (url: string): Promise<MVideoPlaylist> {
    const query = {
      where: {
        url
      }
    }

    return VideoPlaylistModel.findOne(query)
  }

  static loadByUrlAndPopulateAccount (url: string): Promise<MVideoPlaylistAccountThumbnail> {
    const query = {
      where: {
        url
      }
    }

    return VideoPlaylistModel.scope([ ScopeNames.WITH_ACCOUNT, ScopeNames.WITH_THUMBNAIL ]).findOne(query)
  }

  static loadByUrlWithAccountAndChannelSummary (url: string): Promise<MVideoPlaylistFullSummary> {
    const query = {
      where: {
        url
      }
    }

    return VideoPlaylistModel
      .scope([ ScopeNames.WITH_ACCOUNT_AND_CHANNEL_SUMMARY, ScopeNames.WITH_VIDEOS_LENGTH, ScopeNames.WITH_THUMBNAIL ])
      .findOne(query)
  }

  static loadWatchLaterOf (account: MAccountId): Promise<MVideoPlaylistFull> {
    const query = {
      where: {
        type: VideoPlaylistType.WATCH_LATER,
        ownerAccountId: account.id
      }
    }

    return VideoPlaylistModel
      .scope([ ScopeNames.WITH_ACCOUNT_AND_CHANNEL, ScopeNames.WITH_VIDEOS_LENGTH, ScopeNames.WITH_THUMBNAIL ])
      .findOne(query)
  }

  static loadRegularByAccountAndName (account: MAccountId, name: string): Promise<MVideoPlaylist> {
    const query = {
      where: {
        type: VideoPlaylistType.REGULAR,
        name,
        ownerAccountId: account.id
      }
    }

    return VideoPlaylistModel
      .findOne(query)
  }

  // ---------------------------------------------------------------------------

  static getNextPositionOf (options: {
    videoChannelId: number
    transaction?: Transaction
  }) {
    const { videoChannelId, transaction } = options

    return getNextPositionOf({
      model: VideoPlaylistModel,
      columnName: 'videoChannelPosition',
      where: { videoChannelId },
      transaction
    })
  }

  static reassignPositionOf (options: {
    videoChannelId: number
    firstPosition: number
    endPosition: number
    newPosition: number
    transaction?: Transaction
  }) {
    const { videoChannelId, firstPosition, endPosition, newPosition, transaction } = options

    return reassignPositionOf({
      model: VideoPlaylistModel,
      columnName: 'videoChannelPosition',
      where: { videoChannelId },
      transaction,

      firstPosition,
      endPosition,
      newPosition
    })
  }

  static increasePositionOf (options: {
    videoChannelId: number
    fromPosition: number
    by: number
    transaction?: Transaction
  }) {
    const { videoChannelId, fromPosition, by, transaction } = options

    return increasePositionOf({
      model: VideoPlaylistModel,
      columnName: 'videoChannelPosition',
      where: { videoChannelId },
      transaction,

      fromPosition,
      by
    })
  }

  // ---------------------------------------------------------------------------

  static getPrivacyLabel (privacy: VideoPlaylistPrivacyType) {
    return VIDEO_PLAYLIST_PRIVACIES[privacy] || 'Unknown'
  }

  static getTypeLabel (type: VideoPlaylistType_Type) {
    return VIDEO_PLAYLIST_TYPES[type] || 'Unknown'
  }

  static resetPlaylistsOfChannel (videoChannelId: number, transaction: Transaction) {
    const query = {
      where: {
        videoChannelId
      },
      transaction
    }

    return VideoPlaylistModel.update({
      privacy: VideoPlaylistPrivacy.PRIVATE,
      videoChannelId: null,
      videoChannelPosition: null
    }, query)
  }

  // ---------------------------------------------------------------------------

  static updateOwnerOfChannelPlaylists (options: {
    currentOwnerId: number
    videoChannelId: number
    nextOwnerId: number
    transaction: Transaction
  }) {
    const { currentOwnerId, nextOwnerId, videoChannelId, transaction } = options

    const query = {
      where: {
        ownerAccountId: currentOwnerId,
        videoChannelId
      },
      transaction
    }

    return VideoPlaylistModel.update({ ownerAccountId: nextOwnerId }, query)
  }

  // ---------------------------------------------------------------------------

  async replaceAndSaveThumbnails (thumbnails: MThumbnail[], transaction?: Transaction) {
    this.Thumbnails = await ThumbnailModel.replaceAllOf({ thumbnails, videoPlaylistId: this.id, transaction })
  }

  async removeThumbnails (t: Transaction) {
    await ThumbnailModel.removeAllOf({ videoPlaylistId: this.id, transaction: t })

    this.Thumbnails = []
  }

  async reloadThumbnails (t?: Transaction) {
    this.Thumbnails = await ThumbnailModel.listOf({ videoPlaylistId: this.id, transaction: t })
  }

  hasThumbnail () {
    return this.Thumbnails.length !== 0
  }

  hasGeneratedThumbnail () {
    return this.Thumbnails.some(t => t.automaticallyGenerated === true)
  }

  shouldGenerateThumbnailWithNewElement (newElement: MVideoPlaylistElement) {
    if (this.hasThumbnail() === false) return true
    if (newElement.position === 1 && this.hasGeneratedThumbnail()) return true

    return false
  }

  generateThumbnailName (extension: string) {
    return 'playlist-' + generateImageFilename(extension)
  }

  getBestThumbnail (
    this: Pick<MVideoPlaylistThumbnail, 'Thumbnails' | 'filterThumbnails'>,
    ratio: ThumbnailAspectRatio,
    maxWidth?: number
  ) {
    if (!this.Thumbnails || this.Thumbnails.length === 0) return undefined

    return maxBy(this.filterThumbnails(ratio, maxWidth), 'width')
  }

  filterThumbnails (this: Pick<MVideoPlaylistThumbnail, 'Thumbnails'>, ratio: ThumbnailAspectRatio, maxWidth?: number) {
    if (!this.Thumbnails) return []

    return this.Thumbnails.filter(t => t.aspectRatio === ratio && (!maxWidth || t.width <= maxWidth))
  }

  // ---------------------------------------------------------------------------

  getThumbnailUrl () {
    const thumbnail = this.getBestThumbnail('16:9', 300)
    if (!thumbnail) return null

    return thumbnail.getLocalFileUrl()
  }

  // Deprecated, use `getThumbnailUrl` instead
  // Returns null if the file is in object storage: it is not served by our instance
  getThumbnailStaticPath () {
    const thumbnail = this.getBestThumbnail('16:9', 300)
    if (!thumbnail) return null

    return thumbnail.getFileStaticPath()
  }

  // ---------------------------------------------------------------------------

  getWatchStaticPath () {
    return buildPlaylistWatchPath({ shortUUID: uuidToShort(this.uuid) })
  }

  getEmbedStaticPath () {
    return buildPlaylistEmbedPath({ shortUUID: uuidToShort(this.uuid) })
  }

  static async getStats () {
    const totalLocalPlaylists = await VideoPlaylistModel.count({
      include: [
        {
          model: AccountModel.unscoped(),
          required: true,
          include: [
            {
              model: ActorModel.unscoped(),
              required: true,
              where: {
                serverId: null
              }
            }
          ]
        }
      ],
      where: {
        privacy: VideoPlaylistPrivacy.PUBLIC
      }
    })

    return {
      totalLocalPlaylists
    }
  }

  setAsRefreshed () {
    return setAsUpdated({ sequelize: this.sequelize, table: 'videoPlaylist', id: this.id })
  }

  async bumpUpdatedAt (transaction: Transaction) {
    this.updatedAt = await bumpUpdatedAt({
      sequelize: this.sequelize,
      table: 'videoPlaylist',
      id: this.id,
      transaction
    })
  }

  setVideosLength (videosLength: number) {
    this.set('videosLength' as any, videosLength, { raw: true })
  }

  isLocal () {
    return this.OwnerAccount.isLocal()
  }

  isOutdated () {
    if (this.isLocal()) return false

    return isOutdated(this, ACTIVITY_PUB.VIDEO_PLAYLIST_REFRESH_INTERVAL)
  }

  toFormattedJSON (this: MVideoPlaylistFormattable): VideoPlaylist {
    return {
      id: this.id,
      uuid: this.uuid,
      shortUUID: uuidToShort(this.uuid),

      isLocal: this.isLocal(),

      url: this.url,

      displayName: this.name,
      description: this.description,
      privacy: {
        id: this.privacy,
        label: VideoPlaylistModel.getPrivacyLabel(this.privacy)
      },

      thumbnailPath: this.getThumbnailStaticPath(),
      thumbnails: this.Thumbnails.map(t => t.toFormattedJSON()),

      embedPath: this.getEmbedStaticPath(),

      type: {
        id: this.type,
        label: VideoPlaylistModel.getTypeLabel(this.type)
      },

      videosLength: this.get('videosLength') as number,

      createdAt: this.createdAt,
      updatedAt: this.updatedAt,

      ownerAccount: this.OwnerAccount.toFormattedSummaryJSON(),

      videoChannelPosition: this.videoChannelPosition,
      videoChannel: this.VideoChannel
        ? this.VideoChannel.toFormattedSummaryJSON()
        : null
    }
  }

  toActivityPubObject (this: MVideoPlaylistAP, page: number, t: Transaction): Promise<PlaylistObject> {
    const handler = (start: number, count: number) => {
      return VideoPlaylistElementModel.listUrlsOfForAP(this.id, start, count, t)
    }

    // TODO: send an array of icons in 9.0
    const thumbnail = this.getBestThumbnail('16:9', 300)
    const icon = thumbnail
      ? thumbnail.toActivityPubObject()
      : undefined

    return activityPubCollectionPagination(this.url, handler, page)
      .then(o => {
        return Object.assign(o, {
          type: 'Playlist' as const,

          audience: this.VideoChannel?.Actor.url,

          name: this.name,
          content: this.description,
          mediaType: 'text/markdown' as const,
          uuid: this.uuid,
          videoChannelPosition: this.videoChannelPosition,
          published: this.createdAt.toISOString(),
          updated: this.updatedAt.toISOString(),
          attributedTo: process.env.FEP_1B12_ONLY !== 'true' && this.VideoChannel
            ? [ this.VideoChannel.Actor.url ]
            : [],
          icon
        })
      })
  }
}
