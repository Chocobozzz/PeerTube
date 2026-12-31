import { AbuseState } from '@peertube/peertube-models'
import { getAvatarsJSONJoin } from '@server/models/shared/sql/actor-helpers.js'

export function getUserAccountJoin (avatarAttributes: string) {
  return ' INNER JOIN "account" AS "Account" ON "Account"."userId" = "UserModel"."id" ' +
    'INNER JOIN "actor" AS "Account->Actor" ON "Account->Actor"."accountId" = "Account"."id" ' +
    'LEFT JOIN "server" AS "Account->Actor->Server" ON "Account->Actor->Server"."id" = "Account->Actor"."serverId" ' +
    getAvatarsJSONJoin({
      attributes: avatarAttributes,
      base: 'Account->Actor->',
      on: '"Account->Actor"."id"'
    })
}

export function getUserNotificationSettingJoin () {
  return ' INNER JOIN "userNotificationSetting" AS "NotificationSetting" ON "NotificationSetting"."userId" = "UserModel"."id" '
}

// ---------------------------------------------------------------------------

// Only the max resolution of each video is taken into account, plus all its additional audio tracks
export function getUserQuotaSQL (options: {
  userId: string
  daily: boolean
}) {
  const { userId, daily } = options

  return 'SELECT COALESCE(SUM("maxSize"), 0) AS "videoQuotaUsed" FROM (' +
    `  SELECT MAX("size") AS "maxSize" FROM ` +
    `  (${getUserVideoFilesSQL({ userId, daily, union: 'UNION ALL' })}) AS "files" GROUP BY "videoId" ` +
    `  UNION ALL SELECT "size" AS "maxSize" FROM (${getUserAudioTracksSQL({ userId, daily })}) AS "audioTracks"` +
    ') AS "videos"'
}

export function getUserFileSizesJoin () {
  return ' LEFT JOIN LATERAL (' +
    '  SELECT COALESCE(SUM("maxSize"), 0) AS "videoQuotaUsed", ' +
    `  COALESCE(SUM("maxSize") FILTER (WHERE "createdAt" > now() - interval '24 hours'), 0) AS "videoQuotaUsedDaily", ` +
    '  COALESCE(SUM("totalSize"), 0) AS "totalVideoFileSize" ' +
    '  FROM (' +
    '    SELECT "createdAt", MAX("size") AS "maxSize", SUM("size") AS "totalSize" ' +
    `    FROM (${getUserVideoFilesSQL({ userId: '"UserModel"."id"', daily: false, union: 'UNION' })}) AS "files" ` +
    '    GROUP BY "videoId", "createdAt" ' +
    '    UNION ALL SELECT "createdAt", "size" AS "maxSize", "size" AS "totalSize" ' +
    `    FROM (${getUserAudioTracksSQL({ userId: '"UserModel"."id"', daily: false })}) AS "audioTracks"` +
    ') AS "videos"' +
    ') AS "FileSizes" ON TRUE '
}

export function getUserFileSizesAttributes () {
  return [
    '"FileSizes"."videoQuotaUsed" AS "videoQuotaUsed"',
    '"FileSizes"."videoQuotaUsedDaily" AS "videoQuotaUsedDaily"',
    '"FileSizes"."totalVideoFileSize" AS "totalVideoFileSize"'
  ]
}

function getUserVideoFilesSQL (options: {
  userId: string
  daily: boolean
  union: 'UNION' | 'UNION ALL'
}) {
  const { userId, daily, union } = options

  const select = 'SELECT "videoFile"."size" AS "size", "video"."id" AS "videoId", "video"."createdAt" AS "createdAt" ' +
    'FROM "account" ' +
    'INNER JOIN "videoChannel" ON "videoChannel"."accountId" = "account"."id" ' +
    'INNER JOIN "video" ON "video"."channelId" = "videoChannel"."id" AND "video"."isLive" IS FALSE '

  const where = `WHERE "account"."userId" = ${userId}` +
    (daily ? ` AND "video"."createdAt" > now() - interval '24 hours'` : '')

  const webVideoFiles = `${select} INNER JOIN "videoFile" ON "videoFile"."videoId" = "video"."id" ${where}`

  const hlsFiles = `${select} ` +
    'INNER JOIN "videoStreamingPlaylist" ON "videoStreamingPlaylist"."videoId" = "video"."id" ' +
    `INNER JOIN "videoFile" ON "videoFile"."videoStreamingPlaylistId" = "videoStreamingPlaylist"."id" ${where}`

  return `${webVideoFiles} ${union} ${hlsFiles}`
}

// A track can be added or replaced a long time after the upload of the video, so it has its own date
function getUserAudioTracksSQL (options: {
  userId: string
  daily: boolean
}) {
  const { userId, daily } = options

  return 'SELECT "videoAudioTrack"."size" + "videoAudioTrack"."inputFileSize" AS "size", ' +
    '"videoAudioTrack"."updatedAt" AS "createdAt" ' +
    'FROM "account" ' +
    'INNER JOIN "videoChannel" ON "videoChannel"."accountId" = "account"."id" ' +
    'INNER JOIN "video" ON "video"."channelId" = "videoChannel"."id" AND "video"."isLive" IS FALSE ' +
    'INNER JOIN "videoStreamingPlaylist" ON "videoStreamingPlaylist"."videoId" = "video"."id" ' +
    'INNER JOIN "videoAudioTrack" ON "videoAudioTrack"."videoStreamingPlaylistId" = "videoStreamingPlaylist"."id" ' +
    `WHERE "account"."userId" = ${userId}` +
    (daily ? ` AND "videoAudioTrack"."updatedAt" > now() - interval '24 hours'` : '')
}

// ---------------------------------------------------------------------------

export function getUserStatsAttributes () {
  const whereAccount = 'WHERE "account"."userId" = "UserModel"."id"'

  return [
    '(' +
    '  SELECT COUNT(*) FROM "video" ' +
    '  INNER JOIN "videoChannel" ON "videoChannel"."id" = "video"."channelId" ' +
    `  INNER JOIN "account" ON "account"."id" = "videoChannel"."accountId" ${whereAccount}` +
    ') AS "videosCount"',

    // Format is "total:accepted"
    '(' +
    `  SELECT concat_ws(':', COUNT(*), COUNT(*) FILTER (WHERE "abuse"."state" = ${AbuseState.ACCEPTED})) FROM "abuse" ` +
    `  INNER JOIN "account" ON "account"."id" = "abuse"."flaggedAccountId" ${whereAccount}` +
    ') AS "abusesCount"',

    '(' +
    '  SELECT COUNT(*) FROM "abuse" ' +
    `  INNER JOIN "account" ON "account"."id" = "abuse"."reporterAccountId" ${whereAccount}` +
    ') AS "abusesCreatedCount"',

    '(' +
    '  SELECT COUNT(*) FROM "videoComment" ' +
    `  INNER JOIN "account" ON "account"."id" = "videoComment"."accountId" ${whereAccount}` +
    ') AS "videoCommentsCount"'
  ]
}
