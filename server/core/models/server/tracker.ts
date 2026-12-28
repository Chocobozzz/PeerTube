import { CONSTRAINTS_FIELDS } from '@server/initializers/constants.js'
import { MTracker } from '@server/types/models/server/tracker.js'
import { Transaction } from 'sequelize'
import { AllowNull, BelongsToMany, Column, CreatedAt, DataType, Table, UpdatedAt } from 'sequelize-typescript'
import { findOrCreateMultiple } from '../shared/bulk.js'
import { SequelizeModel } from '../shared/sequelize-type.js'
import { VideoModel } from '../video/video.js'
import { VideoTrackerModel } from './video-tracker.js'

@Table({
  tableName: 'tracker',
  indexes: [
    {
      fields: [ 'url' ],
      unique: true
    }
  ]
})
export class TrackerModel extends SequelizeModel<TrackerModel> {
  @AllowNull(false)
  @Column(DataType.STRING(CONSTRAINTS_FIELDS.COMMONS.URL.max))
  declare url: string

  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @BelongsToMany(() => VideoModel, {
    foreignKey: 'trackerId',
    through: () => VideoTrackerModel,
    onDelete: 'CASCADE'
  })
  declare Videos: Awaited<VideoModel>[]

  static findOrCreateTrackers (trackers: string[], transaction: Transaction): Promise<MTracker[]> {
    return findOrCreateMultiple({ model: TrackerModel, uniqueColumn: 'url', values: trackers ?? [], transaction })
  }
}
