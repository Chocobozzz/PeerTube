import { forceNumber, omit } from '@peertube/peertube-core-utils'
import {
  UserRegistration,
  UserRegistrationPreviousRejection,
  UserRegistrationState,
  type UserRegistrationStateType
} from '@peertube/peertube-models'
import {
  isRegistrationModerationCommentValid,
  isRegistrationModerationResponseValid,
  isRegistrationReasonValid,
  isRegistrationStateValid
} from '@server/helpers/custom-validators/user-registration.js'
import { isVideoChannelDisplayNameValid } from '@server/helpers/custom-validators/video-channels.js'
import { comparePassword, cryptPassword } from '@server/helpers/peertube-crypto.js'
import { USER_REGISTRATION_STATES } from '@server/initializers/constants.js'
import { buildLikeSearch } from '@server/models/shared/query.js'
import { MRegistration, MRegistrationFormattable } from '@server/types/models/index.js'
import { col, FindOptions, fn, Op, OrderItem, QueryTypes, Transaction, where, WhereOptions } from 'sequelize'
import {
  AllowNull,
  BeforeCreate,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  ForeignKey,
  Is,
  IsEmail,
  Table,
  UpdatedAt
} from 'sequelize-typescript'
import { isUserDisplayNameValid, isUserEmailVerifiedValid } from '../../helpers/custom-validators/users.js'
import { buildSortDirectionAndField, getSort, parseAggregateResult, SequelizeModel, throwIfNotValid } from '../shared/index.js'
import { UserModel } from './user.js'

@Table({
  tableName: 'userRegistration',
  indexes: [
    {
      fields: [ 'username' ],
      unique: true
    },
    {
      fields: [ 'email' ],
      unique: true
    },
    {
      fields: [ 'channelHandle' ],
      unique: true
    },
    {
      fields: [ 'userId' ],
      unique: true
    }
  ]
})
export class UserRegistrationModel extends SequelizeModel<UserRegistrationModel> {
  @AllowNull(false)
  @Is('RegistrationState', value => throwIfNotValid(value, isRegistrationStateValid, 'state'))
  @Column
  declare state: UserRegistrationStateType

  @AllowNull(false)
  @Is('RegistrationReason', value => throwIfNotValid(value, isRegistrationReasonValid, 'registration reason'))
  @Column(DataType.TEXT)
  declare registrationReason: string

  @AllowNull(true)
  @Is('RegistrationModerationResponse', value => throwIfNotValid(value, isRegistrationModerationResponseValid, 'moderation response', true))
  @Column(DataType.TEXT)
  declare moderationResponse: string

  @AllowNull(true)
  @Is('RegistrationModerationComment', value => throwIfNotValid(value, isRegistrationModerationCommentValid, 'moderation comment', true))
  @Column(DataType.TEXT)
  declare moderationComment: string

  // Rejected registrations of the same user
  @AllowNull(true)
  @Column(DataType.JSONB)
  declare previousRejections: UserRegistrationPreviousRejection[]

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
  @Is('RegistrationEmailVerified', value => throwIfNotValid(value, isUserEmailVerifiedValid, 'email verified boolean', true))
  @Column
  declare emailVerified: boolean

  @AllowNull(true)
  @Is('RegistrationAccountDisplayName', value => throwIfNotValid(value, isUserDisplayNameValid, 'account display name', true))
  @Column
  declare accountDisplayName: string

  @AllowNull(true)
  @Is('ChannelHandle', value => throwIfNotValid(value, isVideoChannelDisplayNameValid, 'channel handle', true))
  @Column
  declare channelHandle: string

  @AllowNull(true)
  @Is('ChannelDisplayName', value => throwIfNotValid(value, isVideoChannelDisplayNameValid, 'channel display name', true))
  @Column
  declare channelDisplayName: string

  @AllowNull(true)
  @Column
  declare processedAt: Date

  // null if the registration has not been processed yet
  @AllowNull(true)
  @Column
  declare moderationEmailSent: boolean

  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @ForeignKey(() => UserModel)
  @Column
  declare userId: number

  @BelongsTo(() => UserModel, {
    foreignKey: {
      allowNull: true
    },
    onDelete: 'SET NULL'
  })
  declare User: Awaited<UserModel>

  @BeforeCreate
  static async cryptPasswordIfNeeded (instance: UserRegistrationModel) {
    instance.password = await cryptPassword(instance.password)
  }

  static load (id: number): Promise<MRegistration> {
    return UserRegistrationModel.findByPk(id)
  }

  static listByEmailCaseInsensitive (email: string): Promise<MRegistration[]> {
    const query = {
      where: where(
        fn('LOWER', col('email')),
        '=',
        email.toLowerCase()
      )
    }

    return UserRegistrationModel.findAll(query)
  }

  static listByEmailCaseInsensitiveOrUsername (emailOrUsername: string): Promise<MRegistration[]> {
    const query = {
      where: {
        [Op.or]: [
          where(
            fn('LOWER', col('email')),
            '=',
            emailOrUsername.toLowerCase()
          ),

          { username: emailOrUsername }
        ]
      }
    }

    return UserRegistrationModel.findAll(query)
  }

  static listByEmailCaseInsensitiveOrHandle (options: {
    email: string
    username: string
    channelHandle?: string
    transaction?: Transaction
  }): Promise<MRegistration[]> {
    const { email, username, channelHandle, transaction } = options

    let or: WhereOptions = [
      where(
        fn('LOWER', col('email')),
        '=',
        email.toLowerCase()
      ),
      { channelHandle: username },
      { username }
    ]

    if (channelHandle) {
      or = or.concat([
        { username: channelHandle },
        { channelHandle }
      ])
    }

    const query = {
      where: {
        [Op.or]: or
      },
      transaction
    }

    return UserRegistrationModel.findAll(query)
  }

  // ---------------------------------------------------------------------------

  static listForApi (options: {
    start: number
    count: number
    sort: string
    search?: string
    stateOneOf?: UserRegistrationStateType[]
    emailVerified?: boolean
  }) {
    const { start, count, sort, search, stateOneOf, emailVerified } = options

    const where: WhereOptions = {}

    if (search) {
      Object.assign(where, {
        [Op.or]: [
          {
            email: {
              [Op.iLike]: buildLikeSearch(search)
            }
          },
          {
            username: {
              [Op.iLike]: buildLikeSearch(search)
            }
          }
        ]
      })
    }

    if (Array.isArray(stateOneOf) && stateOneOf.length !== 0) {
      Object.assign(where, {
        state: {
          [Op.in]: stateOneOf
        }
      })
    }

    if (emailVerified !== undefined) {
      Object.assign(where, {
        // emailVerified is null when the registration was requested without email verification
        emailVerified: emailVerified === true
          ? { [Op.is]: true }
          : { [Op.not]: true }
      })
    }

    const query: FindOptions = {
      offset: start,
      limit: count,
      order: UserRegistrationModel.getListSort(sort),
      where,
      include: [
        {
          model: UserModel.unscoped(),
          required: false
        }
      ]
    }

    return Promise.all([
      UserRegistrationModel.count(query),
      UserRegistrationModel.findAll<MRegistrationFormattable>(query)
    ]).then(([ total, data ]) => ({ total, data }))
  }

  private static getListSort (sort: string): OrderItem[] {
    const { direction, field } = buildSortDirectionAndField(sort)

    // Pending registrations have not been processed: always display them last
    if (field === 'processedAt') return [ [ field, direction + ' NULLS LAST' ], [ 'id', 'ASC' ] ]

    return getSort(sort)
  }

  // ---------------------------------------------------------------------------

  static getStats () {
    const query = `SELECT ` +
      `AVG(EXTRACT(EPOCH FROM ("processedAt" - "createdAt") * 1000)) ` +
      `FILTER (WHERE "processedAt" IS NOT NULL AND "createdAt" > CURRENT_DATE - INTERVAL '3 months')` +
      `AS "avgResponseTime", ` +
      // "processedAt" has been introduced in PeerTube 6.1 so also check the abuse state to check processed abuses
      `COUNT(*) FILTER (WHERE "processedAt" IS NOT NULL OR "state" != ${UserRegistrationState.PENDING}) AS "processedRequests", ` +
      `COUNT(*) AS "totalRequests" ` +
      `FROM "userRegistration"`

    return UserRegistrationModel.sequelize.query<any>(query, {
      type: QueryTypes.SELECT,
      raw: true
    }).then(([ row ]) => {
      return {
        totalRegistrationRequests: parseAggregateResult(row.totalRequests),

        totalRegistrationRequestsProcessed: parseAggregateResult(row.processedRequests),

        averageRegistrationRequestResponseTimeMs: row?.avgResponseTime
          ? forceNumber(row.avgResponseTime)
          : null
      }
    })
  }

  // ---------------------------------------------------------------------------

  isPasswordMatch (password: string) {
    if (!password || !this.password) return false

    return comparePassword(password, this.password)
  }

  toPreviousRejections (this: MRegistration): UserRegistrationPreviousRejection[] {
    return [
      {
        username: this.username,
        email: this.email,
        channelHandle: this.channelHandle,

        registrationReason: this.registrationReason,

        moderationResponse: this.moderationResponse,
        moderationComment: this.moderationComment,
        moderationEmailSent: this.moderationEmailSent,

        createdAt: this.createdAt,
        processedAt: this.processedAt
      },

      ...(this.previousRejections || [])
    ]
  }

  // Don't include moderator data
  toRequesterFormattedJSON (this: MRegistrationFormattable): Omit<UserRegistration, 'moderationComment' | 'previousRejections'> {
    return omit(this.toFormattedJSON(), [ 'moderationComment', 'previousRejections' ])
  }

  toFormattedJSON (this: MRegistrationFormattable): UserRegistration {
    return {
      id: this.id,

      state: {
        id: this.state,
        label: USER_REGISTRATION_STATES[this.state]
      },

      registrationReason: this.registrationReason,
      moderationResponse: this.moderationResponse,
      moderationComment: this.moderationComment,

      username: this.username,
      email: this.email,
      emailVerified: this.emailVerified,

      accountDisplayName: this.accountDisplayName,

      channelHandle: this.channelHandle,
      channelDisplayName: this.channelDisplayName,

      moderationEmailSent: this.moderationEmailSent,

      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      processedAt: this.processedAt,

      previousRejections: this.previousRejections || [],

      user: this.User
        ? { id: this.User.id }
        : null
    }
  }
}
