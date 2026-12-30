import { TokenSession } from '@peertube/peertube-models'
import { afterCommitIfTransaction } from '@server/helpers/database-utils.js'
import { TokensCache } from '@server/lib/auth/tokens-cache.js'
import { hashVideoTokenAccessToken, Redis } from '@server/lib/redis/index.js'
import { MOAuthTokenUser } from '@server/types/models/oauth/oauth-token.js'
import { Op, QueryTypes, Transaction } from 'sequelize'
import {
  AfterDestroy,
  AfterUpdate,
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  ForeignKey,
  Table,
  UpdatedAt
} from 'sequelize-typescript'
import { CONSTRAINTS_FIELDS, MAX_SQL_DELETE_ITEMS } from '../../initializers/constants.js'
import { getSort, safeBulkDestroy, SequelizeModel } from '../shared/index.js'
import { UserModel } from '../user/user.js'
import { OAuthClientModel } from './oauth-client.js'

@Table({
  tableName: 'oAuthToken',
  indexes: [
    {
      fields: [ 'refreshToken' ],
      unique: true
    },
    {
      fields: [ 'accessToken' ],
      unique: true
    },
    {
      fields: [ 'userId' ]
    },
    {
      fields: [ 'oAuthClientId' ]
    }
  ]
})
export class OAuthTokenModel extends SequelizeModel<OAuthTokenModel> {
  @AllowNull(false)
  @Column
  declare accessToken: string

  @AllowNull(false)
  @Column
  declare accessTokenExpiresAt: Date

  @AllowNull(false)
  @Column
  declare refreshToken: string

  @AllowNull(false)
  @Column
  declare refreshTokenExpiresAt: Date

  @Column
  declare authName: string

  @Column(DataType.STRING(CONSTRAINTS_FIELDS.USERS.SESSION_DEVICE.max))
  declare loginDevice: string

  @Column
  declare loginIP: string

  @Column
  declare loginDate: Date

  @Column(DataType.STRING(CONSTRAINTS_FIELDS.USERS.SESSION_DEVICE.max))
  declare lastActivityDevice: string

  @Column
  declare lastActivityIP: string

  @Column
  declare lastActivityDate: Date

  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @ForeignKey(() => UserModel)
  @Column
  declare userId: number

  @BelongsTo(() => UserModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'cascade'
  })
  declare User: Awaited<UserModel>

  @ForeignKey(() => OAuthClientModel)
  @Column
  declare oAuthClientId: number

  @BelongsTo(() => OAuthClientModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'cascade'
  })
  declare OAuthClients: Awaited<OAuthClientModel>[]

  @AfterUpdate
  @AfterDestroy
  static removeTokenCache (token: OAuthTokenModel) {
    return TokensCache.Instance.deleteToken(token.accessToken)
  }

  static updateSessionActivities (activities: {
    id: number
    lastActivityDate: Date
    lastActivityIP: string
    lastActivityDevice: string
  }[]) {
    // The device is a raw user agent: a too long value would reject the update of all the sessions
    const sanitizedActivities = activities.map(a => ({
      ...a,

      lastActivityDevice: a.lastActivityDevice?.slice(0, CONSTRAINTS_FIELDS.USERS.SESSION_DEVICE.max)
    }))

    // Lock tokens in the same order to prevent deadlocks: secondaries may update the same tokens at the same time
    const query = 'WITH "locked" AS (SELECT "id" FROM "oAuthToken" WHERE "id" IN (:ids) ORDER BY "id" FOR UPDATE) ' +
      'UPDATE "oAuthToken" SET ' +
      '"lastActivityDate" = "activity"."lastActivityDate", ' +
      '"lastActivityIP" = COALESCE("activity"."lastActivityIP", "oAuthToken"."lastActivityIP"), ' +
      '"lastActivityDevice" = COALESCE("activity"."lastActivityDevice", "oAuthToken"."lastActivityDevice"), ' +
      '"updatedAt" = :now ' +
      'FROM json_to_recordset(:activities) AS "activity"(' +
      '"id" integer, "lastActivityDate" timestamptz, "lastActivityIP" varchar, "lastActivityDevice" varchar' +
      ') ' +
      'INNER JOIN "locked" ON "locked"."id" = "activity"."id" ' +
      'WHERE "oAuthToken"."id" = "activity"."id"'

    return this.sequelize.query(query, {
      replacements: { now: new Date(), ids: activities.map(a => a.id), activities: JSON.stringify(sanitizedActivities) },
      type: QueryTypes.UPDATE
    })
  }

  static loadByRefreshToken (refreshToken: string) {
    const query = {
      where: { refreshToken }
    }

    return OAuthTokenModel.findOne(query)
  }

  // ---------------------------------------------------------------------------

  static async getByRefreshTokenAndPopulateClient (refreshToken: string) {
    const token = await this.loadWithUser({ refreshToken })
    if (!token) return null

    return {
      refreshToken: token.refreshToken,
      refreshTokenExpiresAt: token.refreshTokenExpiresAt,
      client: {
        id: token.oAuthClientId,
        grants: []
      },
      user: token.User,
      token
    }
  }

  static getByTokenAndPopulateUser (accessToken: string): Promise<MOAuthTokenUser> {
    return this.loadWithUser({ accessToken })
  }

  static getByRefreshTokenAndPopulateUser (refreshToken: string): Promise<MOAuthTokenUser> {
    return this.loadWithUser({ refreshToken })
  }

  private static async loadWithUser (where: { accessToken: string } | { refreshToken: string }) {
    const token = await OAuthTokenModel.findOne({ where })
    if (!token) return null

    const user = await UserModel.loadByIdWithAccountUrl(token.userId)
    if (!user) return null

    return Object.assign(token, { User: user, user })
  }

  // ---------------------------------------------------------------------------

  static loadSessionOf (options: {
    id: number
    userId: number
  }) {
    const now = new Date()

    return OAuthTokenModel.findOne({
      where: {
        id: options.id,
        userId: options.userId,
        accessTokenExpiresAt: {
          [Op.gt]: now
        },
        refreshTokenExpiresAt: {
          [Op.gt]: now
        }
      }
    })
  }

  static async listSessionsOf (options: {
    start: number
    count: number
    sort: string
    userId: number
  }) {
    const now = new Date()

    const { count, rows } = await OAuthTokenModel.findAndCountAll({
      offset: options.start,
      limit: options.count,
      order: getSort(options.sort),
      where: {
        userId: options.userId,
        accessTokenExpiresAt: {
          [Op.gt]: now
        },
        refreshTokenExpiresAt: {
          [Op.gt]: now
        }
      }
    })

    return {
      total: count,
      data: rows
    }
  }

  // ---------------------------------------------------------------------------

  static removeExpiredTokens (expiredBefore: string) {
    return safeBulkDestroy(() => {
      return OAuthTokenModel.destroy({
        where: {
          // Admins can configure an access token lifetime longer than the refresh token one
          accessTokenExpiresAt: {
            [Op.lt]: expiredBefore
          },
          refreshTokenExpiresAt: {
            [Op.lt]: expiredBefore
          }
        },
        limit: MAX_SQL_DELETE_ITEMS
      })
    })
  }

  static async deleteUserToken (options: {
    userId: number
    accessTokenException?: string
    transaction?: Transaction
  }) {
    const { userId, accessTokenException, transaction } = options

    const where = accessTokenException
      ? { userId, accessToken: { [Op.ne]: accessTokenException } }
      : { userId }

    // Video file tokens generated by the revoked sessions are revoked too
    await Redis.Instance.setUserVideoTokensRevocation(userId, {
      revokedAt: Date.now(),
      keptAccessTokenHash: hashVideoTokenAccessToken(accessTokenException)
    })

    // Bulk destroy does not run the afterDestroy hook, so we have to invalidate the cache ourselves
    // It has to be done once the rows are gone
    const destroyed = await OAuthTokenModel.destroy({ where, transaction })

    afterCommitIfTransaction(transaction, () => {
      TokensCache.Instance.deleteUserTokens(userId, accessTokenException)
    })

    return destroyed
  }

  toSessionFormattedJSON (activeToken: string): TokenSession {
    return {
      id: this.id,

      loginIP: this.loginIP,
      loginDevice: this.loginDevice,
      loginDate: this.loginDate,

      lastActivityIP: this.lastActivityIP,
      lastActivityDevice: this.lastActivityDevice,
      lastActivityDate: this.lastActivityDate,

      currentSession: this.accessToken === activeToken,

      createdAt: this.createdAt
    }
  }
}
