import { MLocalVideoViewerWatchSection } from '@server/types/models/index.js'
import { Transaction } from 'sequelize'
import { AllowNull, BelongsTo, Column, CreatedAt, ForeignKey, Table } from 'sequelize-typescript'
import { SequelizeModel } from '../shared/index.js'
import { LocalVideoViewerModel } from './local-video-viewer.js'

@Table({
  tableName: 'localVideoViewerWatchSection',
  updatedAt: false,
  indexes: [
    {
      fields: [ 'localVideoViewerId' ]
    }
  ]
})
export class LocalVideoViewerWatchSectionModel extends SequelizeModel<LocalVideoViewerWatchSectionModel> {
  @CreatedAt
  declare createdAt: Date

  @AllowNull(false)
  @Column
  declare watchStart: number

  @AllowNull(false)
  @Column
  declare watchEnd: number

  @ForeignKey(() => LocalVideoViewerModel)
  @Column
  declare localVideoViewerId: number

  @BelongsTo(() => LocalVideoViewerModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'CASCADE'
  })
  declare LocalVideoViewer: Awaited<LocalVideoViewerModel>

  static bulkCreateSections (options: {
    localVideoViewerId: number
    watchSections: {
      start: number
      end: number
    }[]
    transaction?: Transaction
  }): Promise<MLocalVideoViewerWatchSection[]> {
    const { localVideoViewerId, watchSections, transaction } = options

    const sections = watchSections
      .map(s => ({ watchStart: s.start || 0, watchEnd: s.end || 0, localVideoViewerId }))
      .filter(s => s.watchStart !== s.watchEnd)

    return this.bulkCreate(sections, { transaction })
  }
}
