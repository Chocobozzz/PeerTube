import { isTestOrDevInstance } from '@peertube/peertube-node-utils'
import { ActorCustomPageModel } from '@server/models/account/actor-custom-page.js'
import { ActorReservedModel } from '@server/models/actor/actor-reserved.js'
import { UploadImageModel } from '@server/models/application/upload-image.js'
import { AccountAutomaticTagPolicyModel } from '@server/models/automatic-tag/account-automatic-tag-policy.js'
import { AutomaticTagModel } from '@server/models/automatic-tag/automatic-tag.js'
import { CommentAutomaticTagModel } from '@server/models/automatic-tag/comment-automatic-tag.js'
import { VideoAutomaticTagModel } from '@server/models/automatic-tag/video-automatic-tag.js'
import { RunnerJobModel } from '@server/models/runner/runner-job.js'
import { RunnerRegistrationTokenModel } from '@server/models/runner/runner-registration-token.js'
import { RunnerModel } from '@server/models/runner/runner.js'
import { AuditLogModel } from '@server/models/server/audit-log.js'
import { TrackerModel } from '@server/models/server/tracker.js'
import { VideoTrackerModel } from '@server/models/server/video-tracker.js'
import { LocalVideoViewerWatchSectionModel } from '@server/models/stat/local-video-viewer-watch-section.js'
import { LocalVideoViewerModel } from '@server/models/stat/local-video-viewer.js'
import { UserExportModel } from '@server/models/user/user-export.js'
import { UserImportModel } from '@server/models/user/user-import.js'
import { UserNotificationModel } from '@server/models/user/user-notification.js'
import { UserRegistrationModel } from '@server/models/user/user-registration.js'
import { UserVideoHistoryModel } from '@server/models/user/user-video-history.js'
import { UserModel } from '@server/models/user/user.js'
import { PlayerSettingModel } from '@server/models/video/player-setting.js'
import { StoryboardModel } from '@server/models/video/storyboard.js'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import { VideoChannelCollaboratorModel } from '@server/models/video/video-channel-collaborator.js'
import { VideoChannelSyncModel } from '@server/models/video/video-channel-sync.js'
import { VideoChapterModel } from '@server/models/video/video-chapter.js'
import { VideoEmbedPrivacyDomainModel } from '@server/models/video/video-embed-privacy-domain.js'
import { VideoJobInfoModel } from '@server/models/video/video-job-info.js'
import { VideoLiveReplaySettingModel } from '@server/models/video/video-live-replay-setting.js'
import { VideoLiveScheduleModel } from '@server/models/video/video-live-schedule.js'
import { VideoLiveSessionModel } from '@server/models/video/video-live-session.js'
import { VideoPasswordModel } from '@server/models/video/video-password.js'
import { VideoSourceModel } from '@server/models/video/video-source.js'
import { WatchedWordsListModel } from '@server/models/watched-words/watched-words-list.js'
import { WatchedWordsSubscriptionModel } from '@server/models/watched-words/watched-words-subscription.js'
import { readFileSync } from 'fs'
import pg from 'pg'
import { QueryTypes, Transaction } from 'sequelize'
import { Sequelize as SequelizeTypescript } from 'sequelize-typescript'
import { runSequelizeTransaction, trackInstancesSavedInTransactions } from '../helpers/database-transaction.js'
import { createLogger } from '../helpers/logger.js'
import { AbuseMessageModel } from '../models/abuse/abuse-message.js'
import { AbuseModel } from '../models/abuse/abuse.js'
import { VideoAbuseModel } from '../models/abuse/video-abuse.js'
import { VideoCommentAbuseModel } from '../models/abuse/video-comment-abuse.js'
import { AccountVideoRateModel } from '../models/account/account-video-rate.js'
import { AccountModel } from '../models/account/account.js'
import { ActorFollowModel } from '../models/actor/actor-follow.js'
import { ActorImageModel } from '../models/actor/actor-image.js'
import { ActorModel } from '../models/actor/actor.js'
import { ApplicationModel } from '../models/application/application.js'
import { AccountBlocklistModel } from '../models/blocklist/account-blocklist.js'
import { BlocklistLogModel } from '../models/blocklist/blocklist-log.js'
import { BlocklistSubscriptionModel } from '../models/blocklist/blocklist-subscription.js'
import { ServerBlocklistModel } from '../models/blocklist/server-blocklist.js'
import { OAuthClientModel } from '../models/oauth/oauth-client.js'
import { OAuthTokenModel } from '../models/oauth/oauth-token.js'
import { VideoRedundancyModel } from '../models/redundancy/video-redundancy.js'
import { PluginModel } from '../models/server/plugin.js'
import { ServerModel } from '../models/server/server.js'
import { VideoStatModel } from '../models/stat/video-stat.js'
import { UserLoginDeviceModel } from '../models/user/user-login-device.js'
import { UserNotificationSettingModel } from '../models/user/user-notification-setting.js'
import { ChangeOwnershipModel } from '../models/video/change-ownership.js'
import { ScheduleVideoUpdateModel } from '../models/video/schedule-video-update.js'
import { TagModel } from '../models/video/tag.js'
import { ThumbnailModel } from '../models/video/thumbnail.js'
import { VideoAudioTrackModel } from '../models/video/video-audio-track.js'
import { VideoBlacklistModel } from '../models/video/video-blacklist.js'
import { VideoCaptionModel } from '../models/video/video-caption.js'
import { VideoChannelModel } from '../models/video/video-channel.js'
import { VideoCommentModel } from '../models/video/video-comment.js'
import { VideoFileModel } from '../models/video/video-file.js'
import { VideoImportModel } from '../models/video/video-import.js'
import { VideoInfohashModel } from '../models/video/video-infohash.js'
import { VideoLiveModel } from '../models/video/video-live.js'
import { VideoPlaylistElementModel } from '../models/video/video-playlist-element.js'
import { VideoPlaylistModel } from '../models/video/video-playlist.js'
import { VideoSearchModel } from '../models/video/video-search.js'
import { VideoShareModel } from '../models/video/video-share.js'
import { VideoStreamingPlaylistModel } from '../models/video/video-streaming-playlist.js'
import { VideoTagModel } from '../models/video/video-tag.js'
import { VideoModel } from '../models/video/video.js'
import { CONFIG } from './config.js'
import { VIDEO_SEARCH_INDEXED_DESCRIPTION_LENGTH } from './constants.js'
import { isSecondaryProcess } from './process-role.js'

const logger = createLogger()

pg.defaults.parseInt8 = true // Avoid BIGINT to be converted to string

const dbname = CONFIG.DATABASE.DBNAME
const username = CONFIG.DATABASE.USERNAME
const password = CONFIG.DATABASE.PASSWORD
const host = CONFIG.DATABASE.HOSTNAME
const port = CONFIG.DATABASE.PORT
const poolMax = CONFIG.DATABASE.POOL.MAX

let dialectOptions: any = {}

if (CONFIG.DATABASE.SSL) {
  // For reference: https://node-postgres.com/features/ssl
  dialectOptions = {
    ssl: {
      rejectUnauthorized: CONFIG.DATABASE.SSL_SETTINGS.REJECT_UNAUTHORIZED
    }
  }

  if (CONFIG.DATABASE.SSL_SETTINGS.CA) {
    dialectOptions.ssl.ca = readFileSync(CONFIG.DATABASE.SSL_SETTINGS.CA, { encoding: 'utf-8' })
  }

  if (CONFIG.DATABASE.SSL_SETTINGS.CERT) {
    dialectOptions.ssl.cert = readFileSync(CONFIG.DATABASE.SSL_SETTINGS.CERT, { encoding: 'utf-8' })
  }

  if (CONFIG.DATABASE.SSL_SETTINGS.KEY) {
    dialectOptions.ssl.key = readFileSync(CONFIG.DATABASE.SSL_SETTINGS.KEY, { encoding: 'utf-8' })
  }
}

export const sequelizeTypescript = new SequelizeTypescript({
  database: dbname,
  dialect: 'postgres',
  dialectOptions,
  host,
  port,
  username,
  password,
  pool: {
    max: poolMax
  },
  benchmark: isTestOrDevInstance(),
  isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE,
  logging: (message: string, executionTimeMs: number) => {
    if (process.env.NODE_DB_LOG === 'false') return

    let newMessage = 'Executed SQL request'
    if (isTestOrDevInstance() && executionTimeMs !== undefined) {
      newMessage += ' in ' + executionTimeMs + 'ms'
    }

    logger.debug(newMessage, { sql: message, tags: [ 'sql' ] })
  }
})

trackInstancesSavedInTransactions(sequelizeTypescript)

export function checkDatabaseConnectionOrDie () {
  sequelizeTypescript.authenticate()
    .then(() => logger.debug('Connection to PostgreSQL has been established successfully.'))
    .catch(err => {
      logger.error('Unable to connect to PostgreSQL database.', { err })
      process.exit(-1)
    })
}

export async function initDatabaseModels (silent: boolean) {
  sequelizeTypescript.addModels([
    ApplicationModel,
    ActorModel,
    ActorFollowModel,
    ActorImageModel,
    AccountModel,
    OAuthClientModel,
    OAuthTokenModel,
    ServerModel,
    TagModel,
    AccountVideoRateModel,
    UserModel,
    AbuseMessageModel,
    AbuseModel,
    VideoCommentAbuseModel,
    VideoAbuseModel,
    VideoModel,
    ChangeOwnershipModel,
    VideoChannelModel,
    VideoShareModel,
    VideoFileModel,
    VideoSourceModel,
    VideoChannelActivityModel,
    VideoChapterModel,
    VideoCaptionModel,
    VideoAudioTrackModel,
    VideoBlacklistModel,
    VideoTagModel,
    VideoCommentModel,
    ScheduleVideoUpdateModel,
    VideoImportModel,
    VideoStatModel,
    VideoRedundancyModel,
    UserVideoHistoryModel,
    VideoLiveModel,
    VideoLiveSessionModel,
    VideoLiveReplaySettingModel,
    AccountBlocklistModel,
    ServerBlocklistModel,
    BlocklistSubscriptionModel,
    BlocklistLogModel,
    AuditLogModel,
    UserNotificationModel,
    UserNotificationSettingModel,
    UserLoginDeviceModel,
    VideoStreamingPlaylistModel,
    VideoInfohashModel,
    VideoPlaylistModel,
    VideoPlaylistElementModel,
    LocalVideoViewerModel,
    LocalVideoViewerWatchSectionModel,
    ThumbnailModel,
    TrackerModel,
    VideoTrackerModel,
    PluginModel,
    ActorCustomPageModel,
    UserImportModel,
    VideoJobInfoModel,
    VideoChannelSyncModel,
    UserRegistrationModel,
    VideoPasswordModel,
    RunnerRegistrationTokenModel,
    RunnerModel,
    RunnerJobModel,
    StoryboardModel,
    UserExportModel,
    VideoAutomaticTagModel,
    CommentAutomaticTagModel,
    AutomaticTagModel,
    WatchedWordsListModel,
    WatchedWordsSubscriptionModel,
    AccountAutomaticTagPolicyModel,
    UploadImageModel,
    VideoLiveScheduleModel,
    PlayerSettingModel,
    VideoChannelCollaboratorModel,
    ActorReservedModel,
    VideoEmbedPrivacyDomainModel,
    VideoSearchModel
  ])

  // Check extensions exist in the database
  await checkPostgresExtensions()

  if (!isSecondaryProcess()) await createFunctions()

  if (!silent) logger.info('Database %s is ready.', dbname)
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function checkPostgresExtensions () {
  const promises = [
    checkPostgresExtension('pg_trgm'),
    checkPostgresExtension('unaccent')
  ]

  return Promise.all(promises)
}

async function checkPostgresExtension (extension: 'pg_trgm' | 'unaccent') {
  const query = `SELECT 1 FROM pg_available_extensions WHERE name = '${extension}' AND installed_version IS NOT NULL;`
  const options = {
    type: QueryTypes.SELECT as QueryTypes.SELECT,
    raw: true
  }

  const res = await sequelizeTypescript.query<object>(query, options)

  if (!res || res.length === 0) {
    // Try to create the extension ourselves
    try {
      await sequelizeTypescript.query(`CREATE EXTENSION ${extension};`, { raw: true })
    } catch (err) {
      const errorMessage = `You need to enable ${extension} extension in PostgreSQL. ` +
        `You can do so by running 'CREATE EXTENSION ${extension};' as a PostgreSQL super user in ${CONFIG.DATABASE.DBNAME} database.`

      throw new Error(errorMessage, { cause: err })
    }
  }
}

// Arbitrary key, shared by all processes (primary, secondaries, CLI scripts) using this database
const CREATE_FUNCTIONS_ADVISORY_LOCK_KEY = 4814262342

async function createFunctions () {
  const unaccentQuery = `CREATE OR REPLACE FUNCTION immutable_unaccent(text)
  RETURNS text AS
$func$
SELECT public.unaccent('public.unaccent', $1::text)
$func$  LANGUAGE sql IMMUTABLE;`

  const searchVectorQuery = `CREATE OR REPLACE FUNCTION video_search_vector(name text, description text)
  RETURNS tsvector AS
$func$
SELECT setweight(to_tsvector('simple', immutable_unaccent(coalesce(name, ''))), 'A') ||
       setweight(to_tsvector('simple', immutable_unaccent(left(coalesce(description, ''), ${VIDEO_SEARCH_INDEXED_DESCRIPTION_LENGTH}))), 'B')
$func$  LANGUAGE sql IMMUTABLE;`

  await runSequelizeTransaction(sequelizeTypescript, {}, async transaction => {
    await sequelizeTypescript.query(`SELECT pg_advisory_xact_lock(${CREATE_FUNCTIONS_ADVISORY_LOCK_KEY})`, {
      type: QueryTypes.RAW,
      transaction
    })

    await sequelizeTypescript.query(unaccentQuery, { raw: true, transaction })
    await sequelizeTypescript.query(searchVectorQuery, { raw: true, transaction })
  })
}
