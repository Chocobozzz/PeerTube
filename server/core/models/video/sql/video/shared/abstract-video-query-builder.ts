import { ActorImageType } from '@peertube/peertube-models'
import { MUserAccountId } from '@server/types/models/index.js'
import { Sequelize } from 'sequelize'
import validator from 'validator'
import { AbstractRunQuery } from '../../../../shared/abstract-run-query.js'
import { createSafeIn } from '../../../../shared/index.js'
import { TableAttributeOptions } from './table-attributes-options.model.js'
import { VideoTableAttributes } from './video-table-attributes.js'

/**
 * Abstract builder to create SQL query and fetch video models
 */

export class AbstractVideoQueryBuilder extends AbstractRunQuery {
  protected attributes: { [key: string]: string } = {}

  protected joins = ''
  protected where: string

  protected tables: VideoTableAttributes

  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly mode: 'list' | 'get'
  ) {
    super(sequelize)

    this.tables = new VideoTableAttributes(this.mode)
  }

  protected buildSelect () {
    return 'SELECT ' + Object.keys(this.attributes).map(key => {
      const value = this.attributes[key]
      if (value) return `${key} AS ${value}`

      return key
    }).join(', ')
  }

  protected includeChannels () {
    this.addJoin('INNER JOIN "videoChannel" AS "VideoChannel" ON "video"."channelId" = "VideoChannel"."id"')
    this.addJoin('INNER JOIN "actor" AS "VideoChannel->Actor" ON "VideoChannel"."id" = "VideoChannel->Actor"."videoChannelId"')

    this.addJoin(
      'LEFT OUTER JOIN "server" AS "VideoChannel->Actor->Server" ON "VideoChannel->Actor"."serverId" = "VideoChannel->Actor->Server"."id"'
    )

    this.addJoin(
      `LEFT JOIN LATERAL (` +
        `SELECT json_agg(` +
        `  jsonb_build_object(` +
        `    ` + this.tables.getAvatarAttributes().map(attr => `'${attr}', "${attr}"`).join(', ') +
        `  )` +
        `) AS "Avatars"` +
        ` FROM "actorImage" WHERE "actorId" = "VideoChannel->Actor"."id" AND "type" = ${ActorImageType.AVATAR}` +
        `) AS "VideoChannel->Actor->AvatarsJSON" ON TRUE`
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoChannel', this.tables.getChannelAttributes()),
      ...this.buildActorInclude('VideoChannel->Actor'),
      '"VideoChannel->Actor->AvatarsJSON"."Avatars"': '"VideoChannel.Actor.AvatarsJSON"',
      ...this.buildServerInclude('VideoChannel->Actor->Server')
    }
  }

  protected includeAccounts () {
    this.addJoin('INNER JOIN "account" AS "VideoChannel->Account" ON "VideoChannel"."accountId" = "VideoChannel->Account"."id"')
    this.addJoin(
      'INNER JOIN "actor" AS "VideoChannel->Account->Actor" ON "VideoChannel->Account"."id" = "VideoChannel->Account->Actor"."accountId"'
    )

    this.addJoin(
      'LEFT OUTER JOIN "server" AS "VideoChannel->Account->Actor->Server" ' +
        'ON "VideoChannel->Account->Actor"."serverId" = "VideoChannel->Account->Actor->Server"."id"'
    )

    this.addJoin(
      `LEFT JOIN LATERAL (` +
        `SELECT json_agg(` +
        `  jsonb_build_object(` +
        `    ` + this.tables.getAvatarAttributes().map(attr => `'${attr}', "${attr}"`).join(', ') +
        `  )` +
        `) AS "Avatars"` +
        ` FROM "actorImage" WHERE "actorId" = "VideoChannel->Account->Actor"."id" AND "type" = ${ActorImageType.AVATAR}` +
        `) AS "VideoChannel->Account->Actor->AvatarsJSON" ON TRUE`
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoChannel->Account', this.tables.getAccountAttributes()),
      ...this.buildActorInclude('VideoChannel->Account->Actor'),
      '"VideoChannel->Account->Actor->AvatarsJSON"."Avatars"': '"VideoChannel.Account.Actor.AvatarsJSON"',
      ...this.buildServerInclude('VideoChannel->Account->Actor->Server')
    }
  }

  protected includeThumbnailsJSON () {
    this.addJoin(
      `  LEFT JOIN LATERAL (` +
        `  SELECT json_agg(` +
        `    jsonb_build_object(` +
        `      ` + this.tables.getThumbnailAttributes().map(attr => `'${attr}', "${attr}"`).join(', ') +
        `    )` +
        `  ) AS "thumbnails" FROM "thumbnail" WHERE "videoId" = "video"."id"` +
        `) AS "ThumbnailsJSON" ON TRUE`
    )

    this.attributes = {
      ...this.attributes,

      '"ThumbnailsJSON"."thumbnails"': '"ThumbnailsJSON"'
    }
  }

  protected includeCaptionLanguagesJSON () {
    this.addJoin(
      `LEFT JOIN LATERAL (` +
        `SELECT json_agg("language" ORDER BY "language") AS "languages" FROM "videoCaption" WHERE "videoId" = "video"."id"` +
        `) AS "CaptionLanguagesJSON" ON TRUE`
    )

    this.attributes = {
      ...this.attributes,

      '"CaptionLanguagesJSON"."languages"': '"CaptionLanguagesJSON"'
    }
  }

  protected includeWebVideoFiles (includeInfohashes: boolean) {
    this.addJoin('LEFT JOIN "videoFile" AS "VideoFiles" ON "VideoFiles"."videoId" = "video"."id"')

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoFiles', this.tables.getFileAttributes())
    }

    if (includeInfohashes) this.includeFileInfohashJSONJoin('VideoFiles')
  }

  protected includeStreamingPlaylistFiles (includeInfohashes: boolean) {
    this.addJoin(
      'LEFT JOIN "videoStreamingPlaylist" AS "VideoStreamingPlaylists" ON "VideoStreamingPlaylists"."videoId" = "video"."id"'
    )

    this.addJoin(
      'LEFT JOIN "videoFile" AS "VideoStreamingPlaylists->VideoFiles" ' +
        'ON "VideoStreamingPlaylists->VideoFiles"."videoStreamingPlaylistId" = "VideoStreamingPlaylists"."id"'
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoStreamingPlaylists', this.tables.getStreamingPlaylistAttributes()),
      ...this.buildAttributesObject('VideoStreamingPlaylists->VideoFiles', this.tables.getFileAttributes())
    }

    if (includeInfohashes) {
      this.includeFileInfohashJSONJoin('VideoStreamingPlaylists->VideoFiles')
      this.includePlaylistInfohashesJSON()
    }
  }

  private includePlaylistInfohashesJSON () {
    this.addJoin(
      `LEFT JOIN LATERAL (` +
        `SELECT json_agg(ENCODE("infohash", 'hex')) AS "infohashes" ` +
        `FROM "videoInfohash" WHERE "videoStreamingPlaylistId" = "VideoStreamingPlaylists"."id"` +
        `) AS "VideoStreamingPlaylists->InfohashesJSON" ON TRUE`
    )

    this.attributes = {
      ...this.attributes,

      '"VideoStreamingPlaylists->InfohashesJSON"."infohashes"': '"VideoStreamingPlaylists.InfohashesJSON"'
    }
  }

  private includeFileInfohashJSONJoin (prefix: string) {
    const alias = `${prefix}->InfohashJSON`
    const flatPrefix = prefix.replace(/->/g, '.')

    this.addJoin(
      `LEFT JOIN LATERAL (` +
        `SELECT json_agg(ENCODE("infohash", 'hex')) AS "infoHash" ` +
        `FROM "videoInfohash" WHERE "videoFileId" = "${prefix}"."id"` +
        `) AS "${alias}" ON TRUE`
    )

    this.attributes = {
      ...this.attributes,

      [`"${alias}"."infoHash"`]: `"${flatPrefix}.InfohashJSON"`
    }
  }

  protected includeUserHistory (userId: number) {
    this.addJoin(
      'LEFT OUTER JOIN "userVideoHistory" ' +
        'ON "video"."id" = "userVideoHistory"."videoId" AND "userVideoHistory"."userId" = :userVideoHistoryId'
    )

    this.replacements.userVideoHistoryId = userId

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('userVideoHistory', this.tables.getUserHistoryAttributes())
    }
  }

  protected includePlaylist (playlistId: number) {
    this.addJoin(
      'INNER JOIN "videoPlaylistElement" as "VideoPlaylistElement" ON "VideoPlaylistElement"."videoId" = "video"."id" ' +
        'AND "VideoPlaylistElement"."videoPlaylistId" = :videoPlaylistId'
    )

    this.replacements.videoPlaylistId = playlistId

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoPlaylistElement', this.tables.getPlaylistAttributes())
    }
  }

  protected includeTags () {
    const attributes = this.buildJSONAttributes('tag', this.tables.getTagAttributes())

    this.addJoin(
      `LEFT JOIN LATERAL (` +
        `SELECT json_agg(jsonb_build_object(${attributes}) ORDER BY "tag"."name" ASC) AS "tags" ` +
        `FROM "videoTag" INNER JOIN "tag" ON "tag"."id" = "videoTag"."tagId" ` +
        `WHERE "videoTag"."videoId" = "video"."id"` +
        `) AS "TagsJSON" ON TRUE`
    )

    this.attributes = {
      ...this.attributes,

      '"TagsJSON"."tags"': '"TagsJSON"'
    }
  }

  protected includeBlacklisted () {
    this.addJoin(
      'LEFT OUTER JOIN "videoBlacklist" AS "VideoBlacklist" ON "video"."id" = "VideoBlacklist"."videoId"'
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoBlacklist', this.tables.getBlacklistedAttributes())
    }
  }

  protected includeBlockedOwnerAndServer (serverAccountId: number, user?: MUserAccountId) {
    const blockerIds = [ serverAccountId ]
    if (user) blockerIds.push(user.Account.id)

    const inClause = createSafeIn(this.sequelize, blockerIds)

    this.addJoin(
      'LEFT JOIN "accountBlocklist" AS "VideoChannel->Account->AccountBlocklist" ' +
        'ON "VideoChannel->Account"."id" = "VideoChannel->Account->AccountBlocklist"."targetAccountId" ' +
        'AND "VideoChannel->Account->AccountBlocklist"."accountId" IN (' + inClause + ')'
    )

    this.addJoin(
      'LEFT JOIN "serverBlocklist" AS "VideoChannel->Account->Actor->Server->ServerBlocklist" ' +
        'ON "VideoChannel->Account->Actor->Server->ServerBlocklist"."targetServerId" = "VideoChannel->Account->Actor"."serverId" ' +
        'AND "VideoChannel->Account->Actor->Server->ServerBlocklist"."accountId" IN (' + inClause + ') '
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoChannel->Account->AccountBlocklist', this.tables.getBlocklistAttributes()),
      ...this.buildAttributesObject('VideoChannel->Account->Actor->Server->ServerBlocklist', this.tables.getBlocklistAttributes())
    }
  }

  protected includeScheduleUpdate () {
    this.addJoin(
      'LEFT OUTER JOIN "scheduleVideoUpdate" AS "ScheduleVideoUpdate" ON "video"."id" = "ScheduleVideoUpdate"."videoId"'
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('ScheduleVideoUpdate', this.tables.getScheduleUpdateAttributes())
    }
  }

  protected includeLive () {
    this.addJoin(
      'LEFT OUTER JOIN "videoLive" AS "VideoLive" ON "video"."id" = "VideoLive"."videoId"'
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoLive', this.tables.getLiveAttributes())
    }
  }

  protected includeLiveSchedules () {
    const attributes = this.buildJSONAttributes('videoLiveSchedule', this.tables.getLiveScheduleAttributes())

    this.addJoin(
      `LEFT JOIN LATERAL (` +
        `SELECT json_agg(jsonb_build_object(${attributes}) ORDER BY "videoLiveSchedule"."id" ASC) AS "schedules" ` +
        `FROM "videoLiveSchedule" WHERE "videoLiveSchedule"."liveVideoId" = "VideoLive"."id"` +
        `) AS "VideoLive->LiveSchedulesJSON" ON TRUE`
    )

    this.attributes = {
      ...this.attributes,

      '"VideoLive->LiveSchedulesJSON"."schedules"': '"VideoLive.LiveSchedulesJSON"'
    }
  }

  protected includeVideoSource () {
    this.addJoin(
      'LEFT JOIN LATERAL (' +
        'SELECT * FROM "videoSource" ' +
        'WHERE "videoSource"."videoId" = "video"."id" ' +
        'ORDER BY "videoSource"."createdAt" DESC, "videoSource"."id" DESC ' +
        'LIMIT 1' +
        ') AS "VideoSource" ON TRUE'
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoSource', this.tables.getVideoSourceAttributes())
    }
  }

  protected includeAutomaticTags (autoTagOfAccountId: number) {
    this.addJoin(
      'LEFT JOIN (' +
        '"videoAutomaticTag" AS "VideoAutomaticTags" INNER JOIN "automaticTag" AS "VideoAutomaticTags->AutomaticTag" ' +
        'ON "VideoAutomaticTags->AutomaticTag"."id" = "VideoAutomaticTags"."automaticTagId" ' +
        ') ON "video"."id" = "VideoAutomaticTags"."videoId" AND "VideoAutomaticTags"."accountId" = :autoTagOfAccountId'
    )

    this.replacements.autoTagOfAccountId = autoTagOfAccountId

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoAutomaticTags', this.tables.getVideoAutoTagAttributes()),
      ...this.buildAttributesObject('VideoAutomaticTags->AutomaticTag', this.tables.getAutoTagAttributes())
    }
  }

  protected includeTrackers () {
    const attributes = this.buildJSONAttributes('tracker', this.tables.getTrackerAttributes())

    this.addJoin(
      `LEFT JOIN LATERAL (` +
        `SELECT json_agg(jsonb_build_object(${attributes})) AS "trackers" ` +
        `FROM "videoTracker" INNER JOIN "tracker" ON "tracker"."id" = "videoTracker"."trackerId" ` +
        `WHERE "videoTracker"."videoId" = "video"."id"` +
        `) AS "TrackersJSON" ON TRUE`
    )

    this.attributes = {
      ...this.attributes,

      '"TrackersJSON"."trackers"': '"TrackersJSON"'
    }
  }

  protected includeStreamingPlaylistRedundancies (tableAttributeOptions: TableAttributeOptions) {
    this.addJoin(
      'LEFT OUTER JOIN "videoRedundancy" AS "VideoStreamingPlaylists->RedundancyVideos" ' +
        'ON "VideoStreamingPlaylists"."id" = "VideoStreamingPlaylists->RedundancyVideos"."videoStreamingPlaylistId"'
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoStreamingPlaylists->RedundancyVideos', this.tables.getRedundancyAttributes(tableAttributeOptions))
    }
  }

  protected includeCaptions () {
    this.addJoin(
      'LEFT JOIN "videoCaption" AS "VideoCaptions" ON "video"."id" = "VideoCaptions"."videoId"'
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('VideoCaptions', this.tables.getCaptionAttributes())
    }
  }

  protected includeStoryboard () {
    this.addJoin(
      'LEFT OUTER JOIN "storyboard" AS "Storyboard" ON "video"."id" = "Storyboard"."videoId"'
    )

    this.attributes = {
      ...this.attributes,

      ...this.buildAttributesObject('Storyboard', this.tables.getStoryboardAttributes())
    }
  }

  protected buildActorInclude (prefixKey: string) {
    return this.buildAttributesObject(prefixKey, this.tables.getActorAttributes())
  }

  protected buildServerInclude (prefixKey: string) {
    return this.buildAttributesObject(prefixKey, this.tables.getServerAttributes())
  }

  protected buildJSONAttributes (tableName: string, attributeKeys: string[]) {
    return attributeKeys.map(attr => `'${attr}', "${tableName}"."${attr}"`).join(', ')
  }

  protected buildAttributesObject (prefixKey: string, attributeKeys: string[]) {
    const result: { [id: string]: string } = {}

    const prefixValue = prefixKey.replace(/->/g, '.')

    for (const attribute of attributeKeys) {
      result[`"${prefixKey}"."${attribute}"`] = `"${prefixValue}.${attribute}"`
    }

    return result
  }

  protected whereId (options: { ids?: number[], id?: string | number, url?: string }) {
    if (options.ids) {
      this.where = `WHERE "video"."id" IN (${createSafeIn(this.sequelize, options.ids)})`
      return
    }

    if (options.url) {
      this.where = 'WHERE "video"."url" = :videoUrl'
      this.replacements.videoUrl = options.url
      return
    }

    if (validator.default.isInt('' + options.id)) {
      this.where = 'WHERE "video".id = :videoId'
    } else {
      this.where = 'WHERE uuid = :videoId'
    }

    this.replacements.videoId = options.id
  }

  protected addJoin (join: string) {
    this.joins += join + ' '
  }
}
