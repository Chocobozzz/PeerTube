import { MAutomaticTag } from '@server/types/models/index.js'
import { Transaction, col, fn } from 'sequelize'
import { AllowNull, Column, HasMany, Table } from 'sequelize-typescript'
import { findOrCreateMultiple, SequelizeModel } from '../shared/index.js'
import { AccountAutomaticTagPolicyModel } from './account-automatic-tag-policy.js'
import { CommentAutomaticTagModel } from './comment-automatic-tag.js'
import { VideoAutomaticTagModel } from './video-automatic-tag.js'

@Table({
  tableName: 'automaticTag',
  timestamps: false,
  indexes: [
    {
      fields: [ 'name' ],
      unique: true
    },
    {
      name: 'automatic_tag_lower_name',
      fields: [ fn('lower', col('name')) ]
    }
  ]
})
export class AutomaticTagModel extends SequelizeModel<AutomaticTagModel> {
  @AllowNull(false)
  @Column
  declare name: string

  @HasMany(() => CommentAutomaticTagModel, {
    foreignKey: 'automaticTagId',
    onDelete: 'CASCADE'
  })
  declare CommentAutomaticTags: Awaited<CommentAutomaticTagModel>[]

  @HasMany(() => VideoAutomaticTagModel, {
    foreignKey: 'automaticTagId',
    onDelete: 'CASCADE'
  })
  declare VideoAutomaticTags: Awaited<VideoAutomaticTagModel>[]

  @HasMany(() => AccountAutomaticTagPolicyModel, {
    foreignKey: {
      name: 'automaticTagId',
      allowNull: false
    },
    onDelete: 'cascade'
  })
  declare AccountAutomaticTagPolicies: Awaited<AccountAutomaticTagPolicyModel>[]

  static findOrCreateMultiple (options: {
    tags: string[]
    transaction?: Transaction
  }): Promise<MAutomaticTag[]> {
    const { tags, transaction } = options

    return findOrCreateMultiple({ model: AutomaticTagModel, uniqueColumn: 'name', values: tags, transaction })
  }
}
