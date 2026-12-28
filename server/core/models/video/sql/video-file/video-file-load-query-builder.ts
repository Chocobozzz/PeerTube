import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildSQLAttributes } from '@server/models/shared/index.js'
import { JSONQuery, buildJSONAssociation } from '@server/models/shared/sql/json-query-helpers.js'
import { Sequelize } from 'sequelize'
import { VideoFileModel } from '../../video-file.js'
import { VideoStreamingPlaylistModel } from '../../video-streaming-playlist.js'
import { VideoModel } from '../../video.js'

export interface LoadVideoFileOptions extends AbstractListQueryOptions {
  id?: number
  torrentFilename?: string

  videoId?: number | string
}

// Load a web video file with its video, or a HLS file with its streaming playlist and video
export class VideoFileLoadQueryBuilder extends AbstractListQuery {
  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: LoadVideoFileOptions
  ) {
    super(sequelize, { modelName: 'VideoFileModel', tableName: 'videoFile' }, options)
  }

  protected buildSubQueryWhere () {
    const where: string[] = []

    if (this.options.id !== undefined) {
      where.push('"VideoFileModel"."id" = :id')
      this.replacements.id = this.options.id
    }

    if (this.options.torrentFilename !== undefined) {
      where.push('"VideoFileModel"."torrentFilename" = :torrentFilename')
      this.replacements.torrentFilename = this.options.torrentFilename
    }

    if (this.options.videoId !== undefined) {
      where.push(VideoFileModel.buildVideoIdOrUUIDWhere(this.options.videoId, ':videoId'))
      this.replacements.videoId = this.options.videoId
    }

    this.subQueryWhere = `WHERE ${where.join(' AND ')}`
  }

  protected buildSubQueryJoin () {
    this.subQueryJoin = VideoFileModel.buildVideoJoin('VideoFileModel')
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = buildSQLAttributes({
      model: VideoFileModel,
      tableName: 'VideoFileModel',
      excludeAttributes: [ 'metadata' ]
    })
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      buildJSONAssociation('Video', this.getVideoJSONQuery('"VideoFileModel"."videoId"')),

      buildJSONAssociation('VideoStreamingPlaylist', {
        table: 'videoStreamingPlaylist',
        attributes: Object.keys(VideoStreamingPlaylistModel.getAttributes()),
        where: '"videoStreamingPlaylist"."id" = "VideoFileModel"."videoStreamingPlaylistId"',
        required: { Video: this.getVideoJSONQuery('"videoStreamingPlaylist"."videoId"') }
      })
    ]
  }

  protected buildQueryJoin () {
  }

  private getVideoJSONQuery (id: string): JSONQuery {
    return {
      table: 'video',
      attributes: Object.keys(VideoModel.getAttributes()),
      where: `"video"."id" = ${id}`
    }
  }
}
