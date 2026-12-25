import { VideoAudioTrack, VideoAudioTrackObject, VideoAudioTrackState, type VideoAudioTrackStateType } from '@peertube/peertube-models'
import { isVideoAudioTrackLabelValid, isVideoAudioTrackLanguageValid } from '@server/helpers/custom-validators/video-audio-tracks.js'
import { getHLSResolutionPlaylistFilename } from '@server/lib/paths.js'
import {
  MStreamingPlaylist,
  MVideo,
  MVideoAudioTrack,
  MVideoAudioTrackPlaylistVideo,
  MVideoAudioTrackPublished
} from '@server/types/models/index.js'
import { FindOptions, Op, Transaction } from 'sequelize'
import {
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  Is,
  Table,
  UpdatedAt
} from 'sequelize-typescript'
import { CONSTRAINTS_FIELDS, VIDEO_AUDIO_TRACK_STATES, VIDEO_TEXT_LANGUAGES } from '../../initializers/constants.js'
import { parseAggregateResult, SequelizeModel, throwIfNotValid } from '../shared/index.js'
import { VideoStreamingPlaylistModel } from './video-streaming-playlist.js'
import { VideoModel } from './video.js'

/**
 * Additional audio track of a video, on top of the original audio
 *
 * It is an HLS audio rendition, so it belongs to the HLS playlist of the video and shares its storage
 */
@Table({
  tableName: 'videoAudioTrack',
  indexes: [
    {
      fields: [ 'videoStreamingPlaylistId', 'language' ],
      unique: true
    },
    {
      // Not unique: a remote instance chooses the filename of its tracks
      fields: [ 'filename' ]
    }
  ]
})
export class VideoAudioTrackModel extends SequelizeModel<VideoAudioTrackModel> {
  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @AllowNull(false)
  @Is('VideoAudioTrackLanguage', value => throwIfNotValid(value, isVideoAudioTrackLanguageValid, 'language'))
  @Column
  declare language: string

  @AllowNull(false)
  @Is('VideoAudioTrackLabel', value => throwIfNotValid(value, isVideoAudioTrackLabelValid, 'label'))
  @Column
  declare label: string

  @AllowNull(false)
  @Column
  declare state: VideoAudioTrackStateType

  // Null until the first transcoding of the track
  @AllowNull(true)
  @Column
  declare filename: string

  @AllowNull(false)
  @Default(0)
  @Column(DataType.BIGINT)
  declare size: number

  // Uploaded file that waits for its transcoding: it already counts in the quota of the user
  @AllowNull(false)
  @Default(0)
  @Column(DataType.BIGINT)
  declare inputFileSize: number

  // Only for a remote video
  @AllowNull(true)
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.COMMONS.URL.max))
  declare fileUrl: string

  // Only for a remote video
  @AllowNull(true)
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.COMMONS.URL.max))
  declare playlistUrl: string

  @ForeignKey(() => VideoStreamingPlaylistModel)
  @Column
  declare videoStreamingPlaylistId: number

  @BelongsTo(() => VideoStreamingPlaylistModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'CASCADE'
  })
  declare VideoStreamingPlaylist: Awaited<VideoStreamingPlaylistModel>

  // ---------------------------------------------------------------------------

  static loadWithPlaylistAndVideo (id: number, transaction?: Transaction): Promise<MVideoAudioTrackPlaylistVideo> {
    return VideoAudioTrackModel.findOne<MVideoAudioTrackPlaylistVideo>({
      where: { id },
      include: [
        {
          model: VideoStreamingPlaylistModel.unscoped(),
          required: true,
          include: [
            {
              model: VideoModel.unscoped(),
              required: true
            }
          ]
        }
      ],
      transaction
    })
  }

  static loadByVideoIdAndLanguage (videoId: number, language: string, transaction?: Transaction): Promise<MVideoAudioTrack> {
    return VideoAudioTrackModel.findOne<MVideoAudioTrack>({
      where: { language },
      include: [ this.buildPlaylistInclude(videoId) ],
      transaction
    })
  }

  static listByPlaylistId (videoStreamingPlaylistId: number, transaction?: Transaction): Promise<MVideoAudioTrack[]> {
    return VideoAudioTrackModel.findAll<MVideoAudioTrack>({
      where: { videoStreamingPlaylistId },
      order: [ [ 'language', 'ASC' ] ],
      transaction
    })
  }

  // The tracks viewers can listen to, including the ones that are being replaced
  static listPublishedByPlaylistId (videoStreamingPlaylistId: number, transaction?: Transaction): Promise<MVideoAudioTrackPublished[]> {
    return VideoAudioTrackModel.findAll<MVideoAudioTrackPublished>({
      where: {
        videoStreamingPlaylistId,
        filename: {
          [Op.ne]: null
        }
      },
      order: [ [ 'language', 'ASC' ] ],
      transaction
    })
  }

  static async getTotalSizeOfPlaylists (videoStreamingPlaylistIds: number[]) {
    const size = await VideoAudioTrackModel.sum('size', { where: { videoStreamingPlaylistId: videoStreamingPlaylistIds } })

    return parseAggregateResult(size)
  }

  static async getTotalInputFileSizeOfPlaylists (videoStreamingPlaylistIds: number[]) {
    const size = await VideoAudioTrackModel.sum('inputFileSize', { where: { videoStreamingPlaylistId: videoStreamingPlaylistIds } })

    return parseAggregateResult(size)
  }

  static async getSizeByPlaylist (videoStreamingPlaylistIds: number[]) {
    const audioTracks = await VideoAudioTrackModel.findAll({
      attributes: [ 'videoStreamingPlaylistId', 'size' ],
      where: { videoStreamingPlaylistId: videoStreamingPlaylistIds }
    })

    const sizeByPlaylist = new Map(videoStreamingPlaylistIds.map(id => [ id, 0 ]))

    for (const { videoStreamingPlaylistId, size } of audioTracks) {
      sizeByPlaylist.set(videoStreamingPlaylistId, sizeByPlaylist.get(videoStreamingPlaylistId) + size)
    }

    return sizeByPlaylist
  }

  static getTotalSizeOfLocalVideos () {
    const query: FindOptions = {
      include: [
        {
          attributes: [],
          model: VideoStreamingPlaylistModel.unscoped(),
          required: true,
          include: [
            {
              attributes: [],
              model: VideoModel.unscoped(),
              required: true,
              where: { remote: false }
            }
          ]
        }
      ]
    }

    return VideoAudioTrackModel.aggregate('size', 'SUM', query)
      .then(result => parseAggregateResult(result))
  }

  static async hasPublishedOrPendingTracks (videoId: number, transaction?: Transaction) {
    const track = await VideoAudioTrackModel.findOne({
      attributes: [ 'id' ],
      where: {
        [Op.or]: [
          { filename: { [Op.ne]: null } },
          { state: VideoAudioTrackState.TO_TRANSCODE }
        ]
      },
      include: [ this.buildPlaylistInclude(videoId) ],
      transaction
    })

    return !!track
  }

  private static buildPlaylistInclude (videoId: number) {
    return {
      attributes: [ 'id' ],
      model: VideoStreamingPlaylistModel.unscoped(),
      required: true,
      where: { videoId }
    }
  }

  // ---------------------------------------------------------------------------

  static getLanguageLabel (language: string) {
    return VIDEO_TEXT_LANGUAGES[language] || 'Unknown'
  }

  // ---------------------------------------------------------------------------

  getPlaylistFilename (this: MVideoAudioTrackPublished) {
    return getHLSResolutionPlaylistFilename(this.filename)
  }

  getFileUrl (video: MVideo, playlist: MStreamingPlaylist) {
    if (!this.filename) return null
    if (!video.isLocal()) return this.fileUrl

    return playlist.getPlaylistFileUrl(video, this.filename)
  }

  getPlaylistUrl (video: MVideo, playlist: MStreamingPlaylist) {
    if (!this.filename) return null
    if (!video.isLocal()) return this.playlistUrl

    return playlist.getPlaylistFileUrl(video, this.getPlaylistFilename())
  }

  // ---------------------------------------------------------------------------

  toFormattedJSON (this: MVideoAudioTrack, video: MVideo, playlist: MStreamingPlaylist): VideoAudioTrack {
    return {
      language: {
        id: this.language,
        label: VideoAudioTrackModel.getLanguageLabel(this.language)
      },
      label: this.label,

      state: {
        id: this.state,
        label: VIDEO_AUDIO_TRACK_STATES[this.state]
      },

      size: this.size,
      fileUrl: this.getFileUrl(video, playlist),
      playlistUrl: this.getPlaylistUrl(video, playlist),

      updatedAt: this.updatedAt.toISOString()
    }
  }

  toActivityPubObject (this: MVideoAudioTrackPublished, video: MVideo, playlist: MStreamingPlaylist): VideoAudioTrackObject {
    return {
      identifier: this.language,
      name: this.label,

      url: [
        {
          type: 'Link',
          mediaType: 'audio/mp4',
          href: this.getFileUrl(video, playlist),
          size: this.size
        },
        {
          type: 'Link',
          mediaType: 'application/x-mpegURL',
          href: this.getPlaylistUrl(video, playlist)
        }
      ]
    }
  }

  // ---------------------------------------------------------------------------

  isBeingTranscoded () {
    return this.state === VideoAudioTrackState.TO_TRANSCODE
  }

  isEqual (this: MVideoAudioTrack, other: MVideoAudioTrack) {
    return this.language === other.language &&
      this.label === other.label &&
      this.fileUrl === other.fileUrl &&
      this.playlistUrl === other.playlistUrl
  }
}
