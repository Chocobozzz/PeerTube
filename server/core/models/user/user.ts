import { buildLikeSearch } from '@server/models/shared/query.js'
import { forceNumber, hasUserRight, sortBy, USER_ROLE_LABELS } from '@peertube/peertube-core-utils'
import {
  MyUser,
  NSFWFlag,
  User,
  UserAdminFlag,
  UserRightType,
  UserRole,
  type BooleanBothQuery,
  type NSFWPolicyType,
  type UserAdminFlagType,
  type UserNewFeatureInfoType,
  type UserRoleType,
  type VideoAIUsageType
} from '@peertube/peertube-models'
import { isNSFWFlagsValid, isVideoAIUsageArrayValid } from '@server/helpers/custom-validators/videos.js'
import { englishLanguage } from '@server/helpers/i18n.js'
import { CONFIG } from '@server/initializers/config.js'
import { TokensCache } from '@server/lib/auth/tokens-cache.js'
import { LiveQuotaStore } from '@server/lib/live/index.js'
import {
  MChannelFormattable,
  MMyUserFormattable,
  MUser,
  MUserAccountUrl,
  MUserDefault,
  MUserFormattable,
  MUserNotifSettingChannelDefault,
  MUserWithNotificationSetting
} from '@server/types/models/index.js'
import { col, fn, Op, QueryTypes, Transaction } from 'sequelize'
import {
  AfterDestroy,
  AfterUpdate,
  AllowNull,
  BeforeCreate,
  BeforeUpdate,
  Column,
  CreatedAt,
  DataType,
  Default,
  HasMany,
  HasOne,
  Is,
  IsEmail,
  IsUUID,
  Table,
  UpdatedAt
} from 'sequelize-typescript'
import { isThemeNameValid } from '../../helpers/custom-validators/plugins.js'
import {
  isUserAdminFlagsValid,
  isUserAutoPlayNextVideoPlaylistValid,
  isUserAutoPlayNextVideoValid,
  isUserAutoPlayVideoValid,
  isUserBlockedReasonValid,
  isUserBlockedValid,
  isUserEmailVerifiedValid,
  isUserMaxVideoChannelsValid,
  isUserNoModal,
  isUserNSFWPolicyValid,
  isUserP2PEnabledValid,
  isUserRoleValid,
  isUserVideoCategories,
  isUserVideoLanguages,
  isUserVideoLive,
  isUserVideoQuotaDailyValid,
  isUserVideoQuotaValid,
  isUserVideosHistoryEnabledValid
} from '../../helpers/custom-validators/users.js'
import { comparePassword, cryptPassword } from '../../helpers/peertube-crypto.js'
import { DEFAULT_INSTANCE_THEME_NAME, NSFW_POLICY_TYPES } from '../../initializers/constants.js'
import { getThemeOrDefault } from '../../lib/plugins/theme-utils.js'
import { AccountModel } from '../account/account.js'
import { OAuthTokenModel } from '../oauth/oauth-token.js'
import { buildSQLAttributes, parseAggregateResult, SequelizeModel, throwIfNotValid } from '../shared/index.js'
import { VideoImportModel } from '../video/video-import.js'
import { ListAdminUsersOptions, UserAdminListQueryBuilder } from './sql/user/user-admin-list-query-builder.js'
import { UserListQueryBuilder } from './sql/user/user-list-query-builder.js'
import { UserLoadQueryBuilder } from './sql/user/user-load-query-builder.js'
import { getUserQuotaSQL } from './sql/user/user-sql-helpers.js'
import { UserExportModel } from './user-export.js'
import { UserNotificationSettingModel } from './user-notification-setting.js'

@Table({
  tableName: 'user',
  indexes: [
    {
      name: 'user_lower_username',
      fields: [ fn('lower', col('username')) ]
    },
    {
      name: 'user_lower_email',
      fields: [ fn('lower', col('email')) ]
    },
    {
      fields: [ 'username' ],
      unique: true
    },
    {
      fields: [ 'email' ],
      unique: true
    },
    {
      fields: [ 'pluginAuth', 'pluginAuthExternalId' ],
      unique: true,
      where: {
        pluginAuthExternalId: {
          [Op.ne]: null
        }
      }
    }
  ]
})
export class UserModel extends SequelizeModel<UserModel> {
  @AllowNull(true)
  @Column
  declare password: string

  @AllowNull(false)
  @Column
  declare username: string

  @AllowNull(false)
  @IsEmail
  @Column(DataType.STRING(400))
  declare email: string

  @AllowNull(true)
  @IsEmail
  @Column(DataType.STRING(400))
  declare pendingEmail: string

  @AllowNull(true)
  @Default(null)
  @Is('UserEmailVerified', value => throwIfNotValid(value, isUserEmailVerifiedValid, 'email verified boolean', true))
  @Column
  declare emailVerified: boolean

  @AllowNull(false)
  @Is('UserNSFWPolicy', value => throwIfNotValid(value, isUserNSFWPolicyValid, 'NSFW policy'))
  @Column(DataType.ENUM(...Object.values(NSFW_POLICY_TYPES)))
  declare nsfwPolicy: NSFWPolicyType

  @AllowNull(false)
  @Default(0)
  @Is('UserNSFWFlagsDisplayed', value => throwIfNotValid(value, isNSFWFlagsValid, 'NSFW flags'))
  @Column
  declare nsfwFlagsDisplayed: number

  @AllowNull(false)
  @Default(0)
  @Is('UserNSFWFlagsHidden', value => throwIfNotValid(value, isNSFWFlagsValid, 'NSFW flags'))
  @Column
  declare nsfwFlagsHidden: number

  @AllowNull(false)
  @Default(0)
  @Is('nsfwFlagsBlurred', value => throwIfNotValid(value, isNSFWFlagsValid, 'NSFW flags'))
  @Column
  declare nsfwFlagsBlurred: number

  @AllowNull(false)
  @Default(0)
  @Is('UserNSFWFlagsWarned', value => throwIfNotValid(value, isNSFWFlagsValid, 'NSFW flags'))
  @Column
  declare nsfwFlagsWarned: number

  @AllowNull(false)
  @Default([])
  @Is('UserAIUsagesHidden', value => throwIfNotValid(value, isVideoAIUsageArrayValid, 'AI usages hidden'))
  @Column(DataType.ARRAY(DataType.INTEGER))
  declare aiUsagesHidden: VideoAIUsageType[]

  @AllowNull(false)
  @Is('p2pEnabled', value => throwIfNotValid(value, isUserP2PEnabledValid, 'P2P enabled'))
  @Column
  declare p2pEnabled: boolean

  @AllowNull(false)
  @Default(true)
  @Is('UserVideosHistoryEnabled', value => throwIfNotValid(value, isUserVideosHistoryEnabledValid, 'Videos history enabled'))
  @Column
  declare videosHistoryEnabled: boolean

  @AllowNull(false)
  @Default(true)
  @Is('UserAutoPlayVideo', value => throwIfNotValid(value, isUserAutoPlayVideoValid, 'auto play video boolean'))
  @Column
  declare autoPlayVideo: boolean

  @AllowNull(false)
  @Default(false)
  @Is('UserAutoPlayNextVideo', value => throwIfNotValid(value, isUserAutoPlayNextVideoValid, 'auto play next video boolean'))
  @Column
  declare autoPlayNextVideo: boolean

  @AllowNull(false)
  @Default(true)
  @Is(
    'UserAutoPlayNextVideoPlaylist',
    value => throwIfNotValid(value, isUserAutoPlayNextVideoPlaylistValid, 'auto play next video for playlists boolean')
  )
  @Column
  declare autoPlayNextVideoPlaylist: boolean

  @AllowNull(true)
  @Column(DataType.STRING)
  declare language: string

  @AllowNull(true)
  @Default(null)
  @Is('UserVideoLanguages', value => throwIfNotValid(value, isUserVideoLanguages, 'video languages'))
  @Column(DataType.ARRAY(DataType.STRING))
  declare videoLanguages: string[]

  @AllowNull(true)
  @Default(null)
  @Is('UserVideoCategories', value => throwIfNotValid(value, isUserVideoCategories, 'video categories'))
  @Column(DataType.ARRAY(DataType.INTEGER))
  declare videoCategories: number[]

  @AllowNull(false)
  @Default('both')
  @Is('UserVideoLive', value => throwIfNotValid(value, isUserVideoLive, 'video live'))
  @Column(DataType.STRING)
  declare videoLive: BooleanBothQuery

  @AllowNull(false)
  @Default(UserAdminFlag.NONE)
  @Is('UserAdminFlags', value => throwIfNotValid(value, isUserAdminFlagsValid, 'user admin flags'))
  @Column
  declare adminFlags: UserAdminFlagType

  @AllowNull(false)
  @Default(false)
  @Is('UserBlocked', value => throwIfNotValid(value, isUserBlockedValid, 'blocked boolean'))
  @Column
  declare blocked: boolean

  @AllowNull(true)
  @Default(null)
  @Is('UserBlockedReason', value => throwIfNotValid(value, isUserBlockedReasonValid, 'blocked reason', true))
  @Column
  declare blockedReason: string

  @AllowNull(false)
  @Is('UserRole', value => throwIfNotValid(value, isUserRoleValid, 'role'))
  @Column
  declare role: UserRoleType

  @AllowNull(false)
  @Is('UserVideoQuota', value => throwIfNotValid(value, isUserVideoQuotaValid, 'video quota'))
  @Column(DataType.BIGINT)
  declare videoQuota: number

  @AllowNull(false)
  @Is('UserVideoQuotaDaily', value => throwIfNotValid(value, isUserVideoQuotaDailyValid, 'video quota daily'))
  @Column(DataType.BIGINT)
  declare videoQuotaDaily: number

  @AllowNull(true)
  @Default(null)
  @Is('UserMaxVideoChannels', value => throwIfNotValid(value, isUserMaxVideoChannelsValid, 'max video channels', true))
  @Column(DataType.INTEGER)
  declare maxVideoChannels: number | null

  @AllowNull(false)
  @Default(DEFAULT_INSTANCE_THEME_NAME)
  @Is('UserTheme', value => throwIfNotValid(value, isThemeNameValid, 'theme'))
  @Column
  declare theme: string

  @AllowNull(false)
  @Default(false)
  @Is(
    'UserNoInstanceConfigWarningModal',
    value => throwIfNotValid(value, isUserNoModal, 'no instance config warning modal')
  )
  @Column
  declare noInstanceConfigWarningModal: boolean

  @AllowNull(false)
  @Default(false)
  @Is(
    'UserNoWelcomeModal',
    value => throwIfNotValid(value, isUserNoModal, 'no welcome modal')
  )
  @Column
  declare noWelcomeModal: boolean

  @AllowNull(false)
  @Default(false)
  @Is(
    'UserNoAccountSetupWarningModal',
    value => throwIfNotValid(value, isUserNoModal, 'no account setup warning modal')
  )
  @Column
  declare noAccountSetupWarningModal: boolean

  @AllowNull(false)
  @Column
  declare newFeaturesInfoRead: UserNewFeatureInfoType

  @AllowNull(true)
  @Default(null)
  @Column
  declare pluginAuth: string

  // Stable identifier of this user at the plugin's identity provider (OIDC `sub` claim, SAML `NameID`...)
  // Scoped by `pluginAuth`. Nullable so it can stay unset for local accounts and for plugins that don't send it
  @AllowNull(true)
  @Default(null)
  @Column(DataType.STRING(255))
  declare pluginAuthExternalId: string

  @AllowNull(false)
  @Default(DataType.UUIDV4)
  @IsUUID(4)
  @Column(DataType.UUID)
  declare feedToken: string

  @AllowNull(true)
  @Default(null)
  @Column
  declare lastLoginDate: Date

  @AllowNull(true)
  @Default(null)
  @Column
  declare otpSecret: string

  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @HasOne(() => AccountModel, {
    foreignKey: 'userId',
    onDelete: 'cascade',
    hooks: true
  })
  declare Account: Awaited<AccountModel>

  @HasOne(() => UserNotificationSettingModel, {
    foreignKey: 'userId',
    onDelete: 'cascade',
    hooks: true
  })
  declare NotificationSetting: Awaited<UserNotificationSettingModel>

  @HasMany(() => VideoImportModel, {
    foreignKey: 'userId',
    onDelete: 'cascade'
  })
  declare VideoImports: Awaited<VideoImportModel>[]

  @HasMany(() => OAuthTokenModel, {
    foreignKey: 'userId',
    onDelete: 'cascade'
  })
  declare OAuthTokens: Awaited<OAuthTokenModel>[]

  @HasMany(() => UserExportModel, {
    foreignKey: 'userId',
    onDelete: 'cascade',
    hooks: true
  })
  declare UserExports: Awaited<UserExportModel>[]

  // Used if we already set an encrypted password in user model
  skipPasswordEncryption = false

  @BeforeCreate
  @BeforeUpdate
  static async cryptPasswordIfNeeded (instance: UserModel) {
    if (instance.skipPasswordEncryption) return
    if (!instance.changed('password')) return
    if (!instance.password) return

    instance.password = await cryptPassword(instance.password)
  }

  @AfterUpdate
  @AfterDestroy
  static removeTokenCache (instance: UserModel) {
    return TokensCache.Instance.deleteUserTokens(instance.id)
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

  static async countTotal () {
    const [ row ] = await UserModel.sequelize.query<{ total: string }>('SELECT COUNT(*) AS "total" FROM "user"', {
      type: QueryTypes.SELECT
    })

    return parseAggregateResult(row.total)
  }

  static listForAdminApi (options: ListAdminUsersOptions) {
    return Promise.all([
      new UserAdminListQueryBuilder(UserModel.sequelize, options).count(),
      new UserAdminListQueryBuilder(UserModel.sequelize, options).list<UserModel>()
    ]).then(([ total, data ]) => ({ total, data }))
  }

  static listWithRight (right: UserRightType): Promise<MUserDefault[]> {
    const roles = Object.keys(USER_ROLE_LABELS)
      .map(k => parseInt(k, 10) as UserRoleType)
      .filter(role => hasUserRight(role, right))

    return new UserLoadQueryBuilder(UserModel.sequelize).queryAll({ roles, type: 'default' })
  }

  static listUserSubscribersOf (actorId: number): Promise<MUserWithNotificationSetting[]> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryAll({ subscribedToActorId: actorId, type: 'notification-setting' })
  }

  static listOwnerAndAcceptedCollaboratorsOfChannel (channelId: number): Promise<MUserWithNotificationSetting[]> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryAll({
      ownerOrCollaboratorOfChannelId: channelId,
      type: 'notification-setting'
    })
  }

  static async listByUsernames (usernames: string[]): Promise<MUserDefault[]> {
    if (usernames.length === 0) return []

    return new UserLoadQueryBuilder(UserModel.sequelize).queryAll({ usernames, type: 'default' })
  }

  static loadById (id: number): Promise<MUser> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ id, type: 'user' })
  }

  static loadByIdFull (id: number): Promise<MUserDefault> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ id, type: 'default' })
  }

  static loadByIdWithAccountUrl (id: number): Promise<MUserAccountUrl> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ id, type: 'account-url' })
  }

  static loadByIdWithChannels (id: number, withStats = false): Promise<MUserDefault> {
    return new UserListQueryBuilder(UserModel.sequelize, { userId: id, type: 'channels', withStats }).get<UserModel>()
  }

  static loadByUsername (username: string): Promise<MUserDefault> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ username, type: 'default' })
  }

  static loadForMeAPI (id: number) {
    return new UserListQueryBuilder(UserModel.sequelize, { userId: id, type: 'me' }).get<MUserNotifSettingChannelDefault>()
  }

  static loadByEmailCaseInsensitive (email: string): Promise<MUserDefault[]> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryAll({ lowerEmail: email.toLowerCase(), type: 'default' })
  }

  static loadByPluginAuthExternalId (pluginAuth: string, pluginAuthExternalId: string): Promise<MUserDefault> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ pluginAuth, pluginAuthExternalId, type: 'default' })
  }

  static loadByPendingEmailCaseInsensitive (pendingEmail: string): Promise<MUserDefault[]> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryAll({ lowerPendingEmail: pendingEmail.toLowerCase(), type: 'default' })
  }

  static listByUsernameOrEmailCaseInsensitive (usernameOrEmail: string): Promise<MUserDefault[]> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryAll({ usernameOrEmail, type: 'default' })
  }

  // ---------------------------------------------------------------------------

  static loadByVideoId (videoId: number): Promise<MUserDefault> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ videoId, type: 'default' })
  }

  static loadByVideoImportId (videoImportId: number): Promise<MUserDefault> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ videoImportId, type: 'default' })
  }

  static loadByChannelActorId (videoChannelActorId: number): Promise<MUserDefault> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ channelActorId: videoChannelActorId, type: 'default' })
  }

  static loadByAccountId (accountId: number, transaction?: Transaction): Promise<MUserDefault> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ accountId, type: 'default', transaction })
  }

  static loadByAccountActorId (accountActorId: number): Promise<MUserDefault> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ accountActorId, type: 'default' })
  }

  static loadByLiveId (liveId: number): Promise<MUser> {
    return new UserLoadQueryBuilder(UserModel.sequelize).queryOne({ liveId, type: 'user' })
  }

  static async loadForEmail (id: number) {
    const user = await UserModel.loadById(id)

    if (!user) return undefined

    return { email: user.email, language: user.getLanguage() }
  }

  // ---------------------------------------------------------------------------

  static async getUserQuota (options: {
    userId: number
    daily: boolean
  }) {
    const { daily, userId } = options

    const [ row ] = await UserModel.sequelize.query<{ videoQuotaUsed: string }>(getUserQuotaSQL({ userId: ':userId', daily }), {
      type: QueryTypes.SELECT,
      replacements: { userId }
    })

    return parseAggregateResult(row.videoQuotaUsed)
  }

  static getStats () {
    const query = `SELECT ` +
      `COUNT(*) AS "totalUsers", ` +
      `COUNT(*) FILTER (WHERE "lastLoginDate" > NOW() - INTERVAL '1d') AS "totalDailyActiveUsers", ` +
      `COUNT(*) FILTER (WHERE "lastLoginDate" > NOW() - INTERVAL '7d') AS "totalWeeklyActiveUsers", ` +
      `COUNT(*) FILTER (WHERE "lastLoginDate" > NOW() - INTERVAL '30d') AS "totalMonthlyActiveUsers", ` +
      `COUNT(*) FILTER (WHERE "lastLoginDate" > NOW() - INTERVAL '180d') AS "totalHalfYearActiveUsers", ` +
      `COUNT(*) FILTER (WHERE "role" = ${UserRole.MODERATOR}) AS "totalModerators", ` +
      `COUNT(*) FILTER (WHERE "role" = ${UserRole.ADMINISTRATOR}) AS "totalAdmins" ` +
      `FROM "user"`

    return UserModel.sequelize.query<any>(query, {
      type: QueryTypes.SELECT,
      raw: true
    }).then(([ row ]) => {
      return {
        totalUsers: parseAggregateResult(row.totalUsers),
        totalDailyActiveUsers: parseAggregateResult(row.totalDailyActiveUsers),
        totalWeeklyActiveUsers: parseAggregateResult(row.totalWeeklyActiveUsers),
        totalMonthlyActiveUsers: parseAggregateResult(row.totalMonthlyActiveUsers),
        totalHalfYearActiveUsers: parseAggregateResult(row.totalHalfYearActiveUsers),
        totalModerators: parseAggregateResult(row.totalModerators),
        totalAdmins: parseAggregateResult(row.totalAdmins)
      }
    })
  }

  static async autoComplete (search: string) {
    const query = 'SELECT "user"."username" FROM "user" ' +
      'INNER JOIN "account" ON "account"."userId" = "user"."id" ' +
      'WHERE "user"."username" LIKE :search ' +
      'LIMIT 10'

    const rows = await UserModel.sequelize.query<{ username: string }>(query, {
      type: QueryTypes.SELECT,
      replacements: { search: buildLikeSearch(search) }
    })

    return rows.map(r => r.username)
  }

  hasRight (right: UserRightType) {
    return hasUserRight(this.role, right)
  }

  hasAdminFlag (flag: UserAdminFlagType) {
    return this.adminFlags & flag
  }

  isPasswordMatch (password: string) {
    if (!password || !this.password) return false

    return comparePassword(password, this.password)
  }

  getLanguage () {
    return this.language || CONFIG.INSTANCE.DEFAULT_LANGUAGE || englishLanguage
  }

  getMaxVideoChannels () {
    return this.maxVideoChannels ?? CONFIG.VIDEO_CHANNELS.MAX_PER_USER
  }

  toFormattedJSON (this: MUserFormattable, parameters: { withAdminFlags?: boolean } = {}): User {
    const videoQuotaUsed = this.get('videoQuotaUsed')
    const videoQuotaUsedDaily = this.get('videoQuotaUsedDaily')
    const videosCount = this.get('videosCount')
    const [ abusesCount, abusesAcceptedCount ] = (this.get('abusesCount') as string || ':').split(':')
    const abusesCreatedCount = this.get('abusesCreatedCount')
    const videoCommentsCount = this.get('videoCommentsCount')
    const totalVideoFileSize = this.get('totalVideoFileSize')

    const json: User = {
      id: this.id,
      username: this.username,
      email: this.email,
      theme: getThemeOrDefault(this.theme, DEFAULT_INSTANCE_THEME_NAME),

      pendingEmail: this.pendingEmail,
      emailVerified: this.emailVerified,

      nsfwPolicy: this.nsfwPolicy,

      nsfwFlagsDisplayed: CONFIG.NSFW_FLAGS_SETTINGS.ENABLED
        ? this.nsfwFlagsDisplayed
        : NSFWFlag.NONE,

      nsfwFlagsHidden: CONFIG.NSFW_FLAGS_SETTINGS.ENABLED
        ? this.nsfwFlagsHidden
        : NSFWFlag.NONE,

      nsfwFlagsWarned: CONFIG.NSFW_FLAGS_SETTINGS.ENABLED
        ? this.nsfwFlagsWarned
        : NSFWFlag.NONE,

      nsfwFlagsBlurred: CONFIG.NSFW_FLAGS_SETTINGS.ENABLED
        ? this.nsfwFlagsBlurred
        : NSFWFlag.NONE,

      aiUsagesHidden: this.aiUsagesHidden,

      p2pEnabled: this.p2pEnabled,

      videosHistoryEnabled: this.videosHistoryEnabled,
      autoPlayVideo: this.autoPlayVideo,
      autoPlayNextVideo: this.autoPlayNextVideo,
      autoPlayNextVideoPlaylist: this.autoPlayNextVideoPlaylist,
      videoLanguages: this.videoLanguages,
      videoCategories: this.videoCategories,
      videoLive: this.videoLive,

      language: this.language,

      role: {
        id: this.role,
        label: USER_ROLE_LABELS[this.role]
      },

      videoQuota: this.videoQuota,
      videoQuotaDaily: this.videoQuotaDaily,
      maxVideoChannels: this.maxVideoChannels,

      totalVideoFileSize: totalVideoFileSize !== undefined
        ? forceNumber(totalVideoFileSize)
        : undefined,

      videoQuotaUsed: videoQuotaUsed !== undefined
        ? forceNumber(videoQuotaUsed) + LiveQuotaStore.Instance.getLiveQuotaOfUser(this.id)
        : undefined,

      videoQuotaUsedDaily: videoQuotaUsedDaily !== undefined
        ? forceNumber(videoQuotaUsedDaily) + LiveQuotaStore.Instance.getLiveQuotaOfUser(this.id)
        : undefined,

      videosCount: videosCount !== undefined
        ? forceNumber(videosCount)
        : undefined,
      abusesCount: abusesCount
        ? forceNumber(abusesCount)
        : undefined,
      abusesAcceptedCount: abusesAcceptedCount
        ? forceNumber(abusesAcceptedCount)
        : undefined,
      abusesCreatedCount: abusesCreatedCount !== undefined
        ? forceNumber(abusesCreatedCount)
        : undefined,
      videoCommentsCount: videoCommentsCount !== undefined
        ? forceNumber(videoCommentsCount)
        : undefined,

      noInstanceConfigWarningModal: this.noInstanceConfigWarningModal,
      noWelcomeModal: this.noWelcomeModal,
      noAccountSetupWarningModal: this.noAccountSetupWarningModal,

      blocked: this.blocked,
      blockedReason: this.blockedReason,

      account: this.Account.toFormattedJSON(),

      notificationSettings: this.NotificationSetting
        ? this.NotificationSetting.toFormattedJSON()
        : undefined,

      videoChannels: Array.isArray(this.Account.VideoChannels)
        ? sortBy(this.Account.VideoChannels.map(c => this.formatChannel(c)), 'createdAt')
        : [],

      createdAt: this.createdAt,

      pluginAuth: this.pluginAuth,

      lastLoginDate: this.lastLoginDate,

      twoFactorEnabled: !!this.otpSecret,

      newFeaturesInfoRead: this.newFeaturesInfoRead
    }

    if (parameters.withAdminFlags) {
      Object.assign(json, { adminFlags: this.adminFlags })
    }

    return json
  }

  toMeFormattedJSON (this: MMyUserFormattable): MyUser {
    const formatted = this.toFormattedJSON({ withAdminFlags: true })

    const specialPlaylists = this.Account.VideoPlaylists
      .map(p => ({ id: p.id, name: p.name, type: p.type }))

    const videoChannelCollaborations = Array.isArray(this.Account.VideoChannelCollaborators)
      ? sortBy(
        this.Account.VideoChannelCollaborators.map(c => this.formatChannel(c.Channel)),
        'createdAt'
      )
      : []

    return Object.assign(formatted, { videoChannelCollaborations, specialPlaylists })
  }

  formatChannel (channel: MChannelFormattable) {
    return {
      ...channel.toFormattedJSON(),

      ownerAccountId: channel.Account?.id ?? null,
      ownerAccountName: channel.Account?.Actor.preferredUsername ?? null
    }
  }
}
