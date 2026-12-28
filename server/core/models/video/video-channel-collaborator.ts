import {
  VideoChannelCollaboratorState,
  type VideoChannelCollaborator,
  type VideoChannelCollaboratorStateType
} from '@peertube/peertube-models'
import { CHANNEL_COLLABORATOR_STATE } from '@server/initializers/constants.js'
import { MChannelCollaboratorAccount, MChannelId, MUserId } from '@server/types/models/index.js'
import { Transaction } from 'sequelize'
import { AllowNull, BelongsTo, Column, CreatedAt, ForeignKey, Table, UpdatedAt } from 'sequelize-typescript'
import { AccountModel } from '../account/account.js'
import { SequelizeModel, buildSQLAttributes, doesExist } from '../shared/index.js'
import { VideoChannelCollaboratorListQueryBuilder } from './sql/channel/video-channel-collaborator-list-query-builder.js'
import { VideoChannelModel } from './video-channel.js'

@Table({
  tableName: 'videoChannelCollaborator',
  indexes: [
    {
      fields: [ 'channelId', 'accountId' ],
      unique: true
    }
  ]
})
export class VideoChannelCollaboratorModel extends SequelizeModel<VideoChannelCollaboratorModel> {
  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @AllowNull(false)
  @Column
  declare state: VideoChannelCollaboratorStateType

  @ForeignKey(() => AccountModel)
  @Column
  declare accountId: number

  @BelongsTo(() => AccountModel, {
    foreignKey: {
      name: 'accountId',
      allowNull: false
    },
    onDelete: 'cascade'
  })
  declare Account: Awaited<AccountModel>

  @ForeignKey(() => AccountModel)
  @Column
  declare channelId: number

  @BelongsTo(() => VideoChannelModel, {
    foreignKey: {
      name: 'channelId',
      allowNull: false
    },
    onDelete: 'cascade'
  })
  declare Channel: Awaited<VideoChannelModel>

  // ---------------------------------------------------------------------------

  static getSQLAttributes (tableName: string, aliasPrefix = '') {
    return buildSQLAttributes({
      model: this,
      tableName,
      aliasPrefix
    })
  }

  // ---------------------------------------------------------------------------

  static listForApi (options: {
    channelId: number
    start: number
    count: number
    sort: string
  }) {
    const queryOptions = { ...options, excludeRejected: true }

    return Promise.all([
      new VideoChannelCollaboratorListQueryBuilder(this.sequelize, queryOptions).count(),
      new VideoChannelCollaboratorListQueryBuilder(this.sequelize, queryOptions).list<MChannelCollaboratorAccount>()
    ]).then(([ total, data ]) => ({ total, data }))
  }

  static countByChannel (channelId: number): Promise<number> {
    const query = {
      where: {
        channelId
      }
    }

    return VideoChannelCollaboratorModel.count(query)
  }

  static loadByIdAndChannel (options: {
    id: number
    channelId: number
  }): Promise<MChannelCollaboratorAccount> {
    return new VideoChannelCollaboratorListQueryBuilder(this.sequelize, options).get<MChannelCollaboratorAccount>()
  }

  static loadByAccountAndChannel (options: {
    accountId: number
    channelId: number
    transaction?: Transaction
  }): Promise<MChannelCollaboratorAccount> {
    return new VideoChannelCollaboratorListQueryBuilder(this.sequelize, options).get<MChannelCollaboratorAccount>()
  }

  static async isCollaborator (options: {
    user: MUserId
    channel: MChannelId
  }): Promise<boolean> {
    const { user, channel } = options

    const query = `SELECT 1 FROM "videoChannelCollaborator" ` +
      `INNER JOIN "account" ON "account"."id" = "videoChannelCollaborator"."accountId" AND account."userId" = $userId ` +
      `WHERE "videoChannelCollaborator"."channelId" = $channelId AND "state" = $state ` +
      `LIMIT 1`

    return doesExist({
      sequelize: this.sequelize,
      query,
      bind: { userId: user.id, channelId: channel.id, state: VideoChannelCollaboratorState.ACCEPTED }
    })
  }

  // ---------------------------------------------------------------------------

  static getStateLabel (state: VideoChannelCollaboratorStateType) {
    return CHANNEL_COLLABORATOR_STATE[state]
  }

  toFormattedJSON (this: MChannelCollaboratorAccount): VideoChannelCollaborator {
    return {
      id: this.id,

      state: {
        id: this.state,
        label: VideoChannelCollaboratorModel.getStateLabel(this.state)
      },

      account: this.Account.toFormattedJSON(),
      updatedAt: this.updatedAt.toISOString(),
      createdAt: this.createdAt.toISOString()
    }
  }
}
