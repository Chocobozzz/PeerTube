import {
  ActivityVideoUrlObject,
  FileStorage,
  type FileStorageType,
  VideoFileFormatFlag,
  type VideoFileFormatFlagType,
  VideoFileStream,
  type VideoFileStreamType,
  VideoResolution
} from '@peertube/peertube-models'
import { createLogger } from '@server/helpers/logger.js'
import { extractVideo } from '@server/helpers/video.js'
import { CONFIG } from '@server/initializers/config.js'
import { buildRemoteUrl } from '@server/lib/activitypub/url.js'
import { buildCommonFileObjectStorageUrl, removeCommonFileObjectStorage } from '@server/lib/object-storage/common-files.js'
import {
  buildObjectStorageHLSPrivateFileUrl,
  buildObjectStoragePublicFileUrl,
  buildObjectStorageWebVideoPrivateFileUrl,
  generateCommonFileObjectStorageKey,
  generateHLSObjectStorageKey
} from '@server/lib/object-storage/index.js'
import { getVideoFileMimeType } from '@server/lib/video-file.js'
import { isVideoInPrivateDirectory } from '@server/lib/video-privacy.js'
import { MStreamingPlaylistVideo, MVideo, MVideoWithHost, isStreamingPlaylist } from '@server/types/models/index.js'
import { remove } from 'fs-extra/esm'
import { join } from 'path'
import { Op, QueryTypes, Transaction } from 'sequelize'
import {
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  DefaultScope,
  ForeignKey,
  HasOne,
  Is,
  Table,
  UpdatedAt
} from 'sequelize-typescript'
import validator from 'validator'
import {
  isVideoFPSResolutionValid,
  isVideoFileExtnameValid,
  isVideoFileResolutionValid,
  isVideoFileSizeValid
} from '../../helpers/custom-validators/videos.js'
import { DOWNLOAD_PATHS, LAZY_STATIC_PATHS, STATIC_PATHS, WEBSERVER } from '../../initializers/constants.js'
import { MVideoFile, MVideoFileInfoHash, MVideoFileStreamingPlaylistVideo, MVideoFileVideo } from '../../types/models/video/video-file.js'
import { SequelizeModel, bulkSaveInstances, doesExist, parseAggregateResult, throwIfNotValid } from '../shared/index.js'
import { VideoFileLoadQueryBuilder } from './sql/video-file/video-file-load-query-builder.js'
import { VideoAudioTrackModel } from './video-audio-track.js'
import { VideoInfohashModel } from './video-infohash.js'
import { VideoStreamingPlaylistModel } from './video-streaming-playlist.js'
import { VideoModel } from './video.js'

const logger = createLogger()

@DefaultScope(() => ({
  attributes: {
    exclude: [ 'metadata' ]
  }
}))
@Table({
  tableName: 'videoFile',
  indexes: [
    {
      fields: [ 'torrentFilename' ],
      unique: true
    },

    {
      fields: [ 'filename' ],
      unique: true
    },

    {
      fields: [ 'videoId', 'resolution', 'fps' ],
      unique: true,
      where: {
        videoId: {
          [Op.ne]: null
        }
      }
    },
    {
      fields: [ 'videoStreamingPlaylistId', 'resolution', 'fps' ],
      unique: true,
      where: {
        videoStreamingPlaylistId: {
          [Op.ne]: null
        }
      }
    }
  ]
})
export class VideoFileModel extends SequelizeModel<VideoFileModel> {
  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @AllowNull(false)
  @Is('VideoFileResolution', value => throwIfNotValid(value, isVideoFileResolutionValid, 'resolution'))
  @Column
  declare resolution: number

  @AllowNull(true)
  @Column
  declare width: number

  @AllowNull(true)
  @Column
  declare height: number

  @AllowNull(false)
  @Is('VideoFileSize', value => throwIfNotValid(value, isVideoFileSizeValid, 'size'))
  @Column(DataType.BIGINT)
  declare size: number

  @AllowNull(false)
  @Is('VideoFileExtname', value => throwIfNotValid(value, isVideoFileExtnameValid, 'extname'))
  @Column
  declare extname: string

  @AllowNull(false)
  @Default(-1)
  @Is('VideoFileFPS', value => throwIfNotValid(value, isVideoFPSResolutionValid, 'fps'))
  @Column
  declare fps: number

  @AllowNull(false)
  @Column
  declare formatFlags: VideoFileFormatFlagType

  @AllowNull(false)
  @Column
  declare streams: VideoFileStreamType

  @AllowNull(true)
  @Column(DataType.JSONB)
  declare metadata: any

  @AllowNull(true)
  @Column
  declare metadataUrl: string

  @AllowNull(true)
  @Column
  declare fileUrl: string

  // Can be null for live files
  @AllowNull(true)
  @Column
  declare filename: string

  @AllowNull(true)
  @Column
  declare torrentUrl: string

  // Can be null for live files
  @AllowNull(true)
  @Column
  declare torrentFilename: string

  // object_storage.torrents can be enabled independently of the storage of the video file itself
  // null when there is no torrent file (live files)
  @AllowNull(true)
  @Column
  declare torrentStorage: FileStorageType

  @ForeignKey(() => VideoModel)
  @Column
  declare videoId: number

  @AllowNull(false)
  @Default(FileStorage.FILE_SYSTEM)
  @Column
  declare storage: FileStorageType

  @BelongsTo(() => VideoModel, {
    foreignKey: {
      allowNull: true
    },
    onDelete: 'CASCADE'
  })
  declare Video: Awaited<VideoModel>

  @ForeignKey(() => VideoStreamingPlaylistModel)
  @Column
  declare videoStreamingPlaylistId: number

  @BelongsTo(() => VideoStreamingPlaylistModel, {
    foreignKey: {
      allowNull: true
    },
    onDelete: 'CASCADE'
  })
  declare VideoStreamingPlaylist: Awaited<VideoStreamingPlaylistModel>

  @HasOne(() => VideoInfohashModel, {
    foreignKey: {
      allowNull: true
    },
    onDelete: 'CASCADE'
  })
  declare InfoHash: Awaited<VideoInfohashModel>

  // Join the video of a web video file or of a HLS file
  static buildVideoJoin (tableName = 'videoFile') {
    return `LEFT JOIN "videoStreamingPlaylist" ON "videoStreamingPlaylist"."id" = "${tableName}"."videoStreamingPlaylistId" ` +
      `INNER JOIN "video" ON "video"."id" = COALESCE("${tableName}"."videoId", "videoStreamingPlaylist"."videoId") `
  }

  static buildVideoIdOrUUIDWhere (videoIdOrUUID: number | string, placeholder: string) {
    const column = validator.default.isUUID(videoIdOrUUID + '')
      ? 'uuid'
      : 'id'

    return `"video"."${column}" = ${placeholder}`
  }

  static doesVideoExistForVideoFile (id: number, videoIdOrUUID: number | string) {
    const query = 'SELECT 1 FROM "videoFile" ' + VideoFileModel.buildVideoJoin() +
      `WHERE "videoFile"."id" = $id AND ${VideoFileModel.buildVideoIdOrUUIDWhere(videoIdOrUUID, '$videoIdOrUUID')} LIMIT 1`

    return doesExist({ sequelize: this.sequelize, query, bind: { id, videoIdOrUUID } })
  }

  static async doesOwnedTorrentFileExist (filename: string, storage: FileStorageType) {
    const query = 'SELECT 1 FROM "videoFile" ' + VideoFileModel.buildVideoJoin() +
      'WHERE "torrentFilename" = $filename AND "torrentStorage" = $storage AND "video"."remote" = false LIMIT 1'

    return doesExist({ sequelize: this.sequelize, query, bind: { filename, storage } })
  }

  static listOwnedWithTorrentBatch (options: {
    lastId: number
    batchSize: number
  }): Promise<{ id: number, videoId: number | null, videoStreamingPlaylistId: number | null }[]> {
    const query = 'SELECT "videoFile"."id", "videoFile"."videoId", "videoFile"."videoStreamingPlaylistId" FROM "videoFile" ' +
      VideoFileModel.buildVideoJoin() +
      'WHERE "videoFile"."id" > $lastId AND "videoFile"."torrentFilename" IS NOT NULL AND "video"."remote" = false ' +
      'ORDER BY "videoFile"."id" ASC LIMIT $batchSize'

    return this.sequelize.query(query, { bind: options, type: QueryTypes.SELECT })
  }

  // Don't update a torrent that has been replaced or moved in the meantime
  static async updateTorrentStorageIfUnchanged (filename: string, from: FileStorageType, to: FileStorageType) {
    const [ affectedCount ] = await VideoFileModel.update(
      { torrentStorage: to },
      { where: { torrentFilename: filename, torrentStorage: from } }
    )

    return affectedCount !== 0
  }

  static async doesOwnedWebVideoFileExist (filename: string, storage: FileStorageType) {
    const query = 'SELECT 1 FROM "videoFile" INNER JOIN "video" ON "video"."id" = "videoFile"."videoId" AND "video"."remote" = false ' +
      `WHERE "filename" = $filename AND "storage" = $storage LIMIT 1`

    return doesExist({ sequelize: this.sequelize, query, bind: { filename, storage } })
  }

  static loadByFilename (filename: string) {
    const query = {
      where: {
        filename
      }
    }

    return VideoFileModel.findOne(query)
  }

  static loadWithVideoOrPlaylistByTorrentFilename (torrentFilename: string) {
    return new VideoFileLoadQueryBuilder(this.sequelize, { torrentFilename: torrentFilename ?? null })
      .get<MVideoFileVideo | MVideoFileStreamingPlaylistVideo>()
  }

  static loadWithVideoOrPlaylist (id: number, videoIdOrUUID: number | string) {
    return new VideoFileLoadQueryBuilder(this.sequelize, { id: id ?? null, videoId: videoIdOrUUID ?? null })
      .get<MVideoFileVideo | MVideoFileStreamingPlaylistVideo>()
  }

  static load (id: number, transaction?: Transaction): Promise<MVideoFile> {
    return VideoFileModel.findByPk(id, { transaction })
  }

  // The default scope excludes the metadata
  static loadWithMetadata (id: number): Promise<MVideoFile> {
    return VideoFileModel.unscoped().findByPk(id)
  }

  static listByStreamingPlaylist (videoStreamingPlaylistId: number, transaction?: Transaction): Promise<MVideoFile[]> {
    return VideoFileModel.findAll({ where: { videoStreamingPlaylistId }, transaction })
  }

  static async getStats () {
    // Separate sub queries so PostgreSQL can start from the local videos in both cases
    const query = 'SELECT (' +
      '  SELECT SUM("videoFile"."size") FROM "videoFile" ' +
      '  INNER JOIN "video" ON "video"."id" = "videoFile"."videoId" AND "video"."remote" = false' +
      ') AS "webVideo", (' +
      '  SELECT SUM("videoFile"."size") FROM "videoFile" ' +
      '  INNER JOIN "videoStreamingPlaylist" ON "videoStreamingPlaylist"."id" = "videoFile"."videoStreamingPlaylistId" ' +
      '  INNER JOIN "video" ON "video"."id" = "videoStreamingPlaylist"."videoId" AND "video"."remote" = false' +
      ') AS "hls"'

    const [ { webVideo, hls } ] = await this.sequelize.query<{ webVideo: string, hls: string }>(query, { type: QueryTypes.SELECT })

    return {
      totalLocalVideoFilesSize: parseAggregateResult(webVideo) + parseAggregateResult(hls) +
        await VideoAudioTrackModel.getTotalSizeOfLocalVideos()
    }
  }

  // Redefine upsert because sequelize does not use an appropriate where clause in the update query with 2 unique indexes
  static async customUpsert (
    videoFile: MVideoFile,
    mode: 'streaming-playlist' | 'video',
    transaction: Transaction
  ) {
    const baseFind = {
      fps: videoFile.fps,
      resolution: videoFile.resolution,
      transaction
    }

    const element = mode === 'streaming-playlist'
      ? await VideoFileModel.loadHLSFile({ ...baseFind, playlistId: videoFile.videoStreamingPlaylistId })
      : await VideoFileModel.loadWebVideoFile({ ...baseFind, videoId: videoFile.videoId })

    if (!element) {
      videoFile.isNewRecord = true

      return videoFile.save({ transaction })
    }

    return element.updateFrom(videoFile, transaction)
  }

  // Same as `customUpsert`, for multiple files that belong to the same video or to the same streaming playlist
  static async customUpsertMultiple (
    videoFiles: MVideoFile[],
    mode: 'streaming-playlist' | 'video',
    transaction: Transaction
  ): Promise<MVideoFile[]> {
    if (videoFiles.length === 0) return []

    const { videoId, videoStreamingPlaylistId } = videoFiles[0]

    const existingFiles = await VideoFileModel.findAll({
      where: mode === 'streaming-playlist'
        ? { videoStreamingPlaylistId }
        : { videoId },
      transaction
    })

    const result: MVideoFile[] = []
    const toInsert: MVideoFile[] = []

    for (const videoFile of videoFiles) {
      const existing = existingFiles.find(f => f.hasSameUniqueKeysThan(videoFile))

      if (existing) {
        result.push(await existing.updateFrom(videoFile, transaction))
      } else {
        toInsert.push(videoFile)
        result.push(videoFile)
      }
    }

    await bulkSaveInstances({ model: VideoFileModel, instances: toInsert, transaction })

    return result
  }

  private updateFrom (videoFile: MVideoFile, transaction: Transaction) {
    for (const k of Object.keys(videoFile.toJSON())) {
      this.set(k as any, videoFile[k])
    }

    return this.save({ transaction })
  }

  static async loadWebVideoFile (options: {
    videoId: number
    fps: number
    resolution: number
    transaction?: Transaction
  }) {
    const where = {
      fps: options.fps,
      resolution: options.resolution,
      videoId: options.videoId
    }

    return VideoFileModel.findOne({ where, transaction: options.transaction })
  }

  static async loadHLSFile (options: {
    playlistId: number
    fps: number
    resolution: number
    transaction?: Transaction
  }) {
    const where = {
      fps: options.fps,
      resolution: options.resolution,
      videoStreamingPlaylistId: options.playlistId
    }

    return VideoFileModel.findOne({ where, transaction: options.transaction })
  }

  static removeHLSFilesOfStreamingPlaylistId (videoStreamingPlaylistId: number) {
    const options = {
      where: { videoStreamingPlaylistId }
    }

    return VideoFileModel.destroy(options)
  }

  hasTorrent () {
    return !!this.torrentFilename
  }

  // A magnet URI also needs the infohash, which is not fetched by every video query
  canBuildMagnetUri (this: MVideoFile): this is MVideoFileInfoHash {
    return !!this.torrentFilename && !!(this as MVideoFileInfoHash).InfoHash
  }

  getVideoOrStreamingPlaylist (this: MVideoFileVideo | MVideoFileStreamingPlaylistVideo): MVideo | MStreamingPlaylistVideo {
    if (this.videoId || (this as MVideoFileVideo).Video) return (this as MVideoFileVideo).Video

    return (this as MVideoFileStreamingPlaylistVideo).VideoStreamingPlaylist
  }

  getVideo (this: MVideoFileVideo | MVideoFileStreamingPlaylistVideo): MVideo {
    return extractVideo(this.getVideoOrStreamingPlaylist())
  }

  // ---------------------------------------------------------------------------

  isAudio () {
    return this.resolution === VideoResolution.H_NOVIDEO
  }

  isLive () {
    return this.size === -1
  }

  isHLS () {
    return !!this.videoStreamingPlaylistId
  }

  hasAudio () {
    return (this.streams & VideoFileStream.AUDIO) === VideoFileStream.AUDIO
  }

  hasVideo () {
    return (this.streams & VideoFileStream.VIDEO) === VideoFileStream.VIDEO
  }

  // ---------------------------------------------------------------------------

  getObjectStorageUrl (video: MVideo) {
    if (video.hasPrivateStaticPath() && CONFIG.OBJECT_STORAGE.PROXY.PROXIFY_PRIVATE_FILES === true) {
      return this.buildPrivateObjectStorageUrl(video)
    }

    return this.buildPublicObjectStorageUrl(video)
  }

  private buildPrivateObjectStorageUrl (video: MVideo) {
    if (this.isHLS()) {
      return buildObjectStorageHLSPrivateFileUrl(video, this.filename)
    }

    return buildObjectStorageWebVideoPrivateFileUrl(this.filename)
  }

  private buildPublicObjectStorageUrl (video: MVideo) {
    if (this.isHLS()) {
      return buildObjectStoragePublicFileUrl({
        bucket: CONFIG.OBJECT_STORAGE.STREAMING_PLAYLISTS,
        key: generateHLSObjectStorageKey(video, this.filename)
      })
    }

    return buildObjectStoragePublicFileUrl({
      bucket: CONFIG.OBJECT_STORAGE.WEB_VIDEOS,
      key: generateCommonFileObjectStorageKey('web_videos', this.filename)
    })
  }

  // ---------------------------------------------------------------------------

  getFileUrl (video: MVideo) {
    if (video.isLocal()) {
      if (this.storage === FileStorage.OBJECT_STORAGE) {
        return this.getObjectStorageUrl(video)
      }

      return WEBSERVER.URL + this.getFileStaticPath(video)
    }

    return this.fileUrl
  }

  // ---------------------------------------------------------------------------

  getFileStaticPath (video: MVideo) {
    if (this.isHLS()) return this.getHLSFileStaticPath(video)

    return this.getWebVideoFileStaticPath(video)
  }

  private getWebVideoFileStaticPath (video: MVideo) {
    if (isVideoInPrivateDirectory(video.privacy)) {
      return join(STATIC_PATHS.PRIVATE_WEB_VIDEOS, this.filename)
    }

    return join(STATIC_PATHS.WEB_VIDEOS, this.filename)
  }

  private getHLSFileStaticPath (video: MVideo) {
    if (isVideoInPrivateDirectory(video.privacy)) {
      return join(STATIC_PATHS.STREAMING_PLAYLISTS.PRIVATE_HLS, video.uuid, this.filename)
    }

    return join(STATIC_PATHS.STREAMING_PLAYLISTS.HLS, video.uuid, this.filename)
  }

  // ---------------------------------------------------------------------------

  getFileDownloadUrl (video: MVideoWithHost) {
    const path = this.isHLS()
      ? join(DOWNLOAD_PATHS.HLS_VIDEOS, `${video.uuid}-${this.resolution}-fragmented${this.extname}`)
      : join(DOWNLOAD_PATHS.WEB_VIDEOS, `${video.uuid}-${this.resolution}${this.extname}`)

    if (video.isLocal()) return WEBSERVER.URL + path

    // FIXME: don't guess remote URL
    return buildRemoteUrl(video, path)
  }

  getRemoteTorrentUrl (video: MVideo) {
    if (video.isLocal()) throw new Error(`Video ${video.url} is not a remote video`)

    return this.torrentUrl
  }

  getTorrentUrl () {
    if (!this.torrentFilename) return null

    // Only local torrents can be stored in our object storage
    if (this.torrentStorage === FileStorage.OBJECT_STORAGE) {
      return buildCommonFileObjectStorageUrl('torrents', this.torrentFilename)
    }

    // We proxify remote torrent requests so use a local URL
    return WEBSERVER.URL + join(LAZY_STATIC_PATHS.TORRENTS, this.torrentFilename)
  }

  getTorrentDownloadUrl () {
    if (!this.torrentFilename) return null

    return WEBSERVER.URL + join(DOWNLOAD_PATHS.TORRENTS, this.torrentFilename)
  }

  removeTorrent () {
    if (!this.torrentFilename) return null

    return VideoFileModel.removeTorrentFile(this.torrentFilename, this.torrentStorage)
  }

  static removeTorrentFile (filename: string, storage: FileStorageType) {
    if (storage === FileStorage.OBJECT_STORAGE) {
      return removeCommonFileObjectStorage('torrents', filename)
        .catch(err => logger.warn('Cannot delete torrent %s in object storage.', filename, { err }))
    }

    const torrentPath = join(CONFIG.STORAGE.TORRENTS_DIR, filename)
    return remove(torrentPath)
      .catch(err => logger.warn('Cannot delete torrent %s.', torrentPath, { err }))
  }

  hasSameUniqueKeysThan (other: MVideoFile) {
    return this.fps === other.fps &&
      this.resolution === other.resolution &&
      (
        (this.videoId !== null && this.videoId === other.videoId) ||
        (this.videoStreamingPlaylistId !== null && this.videoStreamingPlaylistId === other.videoStreamingPlaylistId)
      )
  }

  withVideoOrPlaylist (videoOrPlaylist: MVideo | MStreamingPlaylistVideo) {
    if (isStreamingPlaylist(videoOrPlaylist)) return Object.assign(this, { VideoStreamingPlaylist: videoOrPlaylist })

    return Object.assign(this, { Video: videoOrPlaylist })
  }

  // ---------------------------------------------------------------------------

  toActivityPubObject (this: MVideoFile, video: MVideo): ActivityVideoUrlObject {
    const mimeType = getVideoFileMimeType(this.extname, false)

    const attachment: ActivityVideoUrlObject['attachment'] = []

    if (this.hasAudio()) {
      attachment.push({
        type: 'PropertyValue',
        name: 'ffprobe_codec_type',
        value: 'audio'
      })
    }

    if (this.hasVideo()) {
      attachment.push({
        type: 'PropertyValue',
        name: 'ffprobe_codec_type',
        value: 'video'
      })
    }

    if (this.formatFlags & VideoFileFormatFlag.FRAGMENTED) {
      attachment.push({
        type: 'PropertyValue',
        name: 'peertube_format_flag',
        value: 'fragmented'
      })
    }

    if (this.formatFlags & VideoFileFormatFlag.WEB_VIDEO) {
      attachment.push({
        type: 'PropertyValue',
        name: 'peertube_format_flag',
        value: 'web-video'
      })
    }

    return {
      type: 'Link',
      mediaType: mimeType as ActivityVideoUrlObject['mediaType'],
      href: this.getFileUrl(video),
      height: this.height || this.resolution,
      width: this.width,
      size: this.size,
      fps: this.fps,
      attachment
    }
  }
}
