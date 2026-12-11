import { runQueryTasks } from '@server/helpers/database-utils.js'
import { pick } from '@peertube/peertube-core-utils'
import { VideoInclude } from '@peertube/peertube-models'
import { getServerActor } from '@server/models/application/application.js'
import { MActorAccount } from '@server/types/models/index.js'
import { Sequelize } from 'sequelize'
import { AbstractVideoQueryBuilder } from './shared/abstract-video-query-builder.js'
import { TableAttributeOptions } from './shared/table-attributes-options.model.js'
import { VideoFileQueryBuilder } from './shared/video-file-query-builder.js'
import { VideoModelBuilder } from './shared/video-model-builder.js'
import { BuildVideosListQueryOptions, VideosIdListQueryBuilder } from './videos-id-list-query-builder.js'

/**
 * Build videos list SQL query and create video models
 */

export type QueryVideosListOptions = BuildVideosListQueryOptions & {
  tableAttributes?: TableAttributeOptions
}

export class VideosModelListQueryBuilder extends AbstractVideoQueryBuilder {
  private innerQuery: string
  private innerSort: string

  webVideoFilesQueryBuilder: VideoFileQueryBuilder
  streamingPlaylistFilesQueryBuilder: VideoFileQueryBuilder

  private readonly videoModelBuilder: VideoModelBuilder

  constructor (protected readonly sequelize: Sequelize) {
    super(sequelize, 'list')

    this.videoModelBuilder = new VideoModelBuilder(this.mode, this.tables)
    this.webVideoFilesQueryBuilder = new VideoFileQueryBuilder(sequelize)
    this.streamingPlaylistFilesQueryBuilder = new VideoFileQueryBuilder(sequelize)
  }

  async queryVideos (options: QueryVideosListOptions) {
    const serverActor = await getServerActor()

    this.buildInnerQuery(options)
    this.buildMainQuery(options, serverActor)

    const rows = await this.runQuery()

    if (options.include & VideoInclude.FILES) {
      const videoIds = Array.from(new Set(rows.map(r => r.id)))

      if (videoIds.length !== 0) {
        const fileQueryOptions = {
          ...pick(options, [ 'transaction', 'logging', 'tableAttributes' ]),

          ids: videoIds,
          includeRedundancy: options.includeRedundancy === true,
          // The API can format the files of listed videos, which requires infohashes to build magnet URIs
          includeInfohashes: true
        }

        const [ rowsWebVideoFiles, rowsStreamingPlaylist ] = await runQueryTasks(options.transaction, [
          () => this.webVideoFilesQueryBuilder.queryWebVideos(fileQueryOptions),
          () => this.streamingPlaylistFilesQueryBuilder.queryStreamingPlaylistVideos(fileQueryOptions)
        ])

        return this.videoModelBuilder.buildVideosFromRows({
          rows,
          include: options.include,
          tableAttributes: options.tableAttributes,
          addCaptions: false,
          rowsStreamingPlaylist,
          rowsWebVideoFiles
        })
      }
    }

    return this.videoModelBuilder.buildVideosFromRows({ rows, include: options.include, addCaptions: false })
  }

  private buildInnerQuery (options: BuildVideosListQueryOptions) {
    const idsQueryBuilder = new VideosIdListQueryBuilder(this.sequelize)
    const { query, sort, replacements } = idsQueryBuilder.getQuery(options)

    this.replacements = replacements
    this.innerQuery = query
    this.innerSort = sort
  }

  private buildMainQuery (options: BuildVideosListQueryOptions, serverActor: MActorAccount) {
    this.attributes = {
      '"video".*': ''
    }

    this.addJoin('INNER JOIN "video" ON "tmp"."id" = "video"."id"')

    this.includeChannels()
    this.includeAccounts()
    this.includeThumbnailsJSON()
    this.includeCaptionLanguagesJSON()

    if (options.user) {
      this.includeUserHistory(options.user.id)
    }

    if (options.videoPlaylistId) {
      this.includePlaylist(options.videoPlaylistId)
    }

    if (options.isLive || options.includeScheduledLive) {
      this.includeLive()
    }

    if (options.includeScheduledLive) {
      this.includeLiveSchedules()
    }

    if (options.include & VideoInclude.BLACKLISTED) {
      this.includeBlacklisted()
    }

    if (options.include & VideoInclude.BLOCKED_OWNER) {
      this.includeBlockedOwnerAndServer(options.serverAccountIdForBlock, options.user)
    }

    if (options.include & VideoInclude.SOURCE) {
      this.includeVideoSource()
    }

    if (options.include & VideoInclude.AUTOMATIC_TAGS) {
      this.includeAutomaticTags(serverActor.Account.id)
    }

    if (options.include & VideoInclude.TAGS) {
      this.includeTags()
    }

    if (options.include & VideoInclude.NOT_PUBLISHED_STATE) {
      this.includeScheduleUpdate()
    }

    const select = this.buildSelect()

    this.query = `${select} FROM (${this.innerQuery}) AS "tmp" ${this.joins} ${this.innerSort}`
  }
}
