import { CONSTRAINTS_FIELDS } from '@server/initializers/constants.js'
import { MTracker } from '@server/types/models/server/tracker.js'
import { Transaction } from 'sequelize'
import { AllowNull, BelongsToMany, Column, CreatedAt, DataType, Table, UpdatedAt } from 'sequelize-typescript'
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

  static listUrlsByVideoId (videoId: number) {
    const query = {
      include: [
        {
          attributes: [ 'id' ],
          model: VideoModel.unscoped(),
          required: true,
          where: { id: videoId }
        }
      ]
    }

    return TrackerModel.findAll(query)
      .then(rows => rows.map(rows => rows.url))
  }

  static async findOrCreateTrackers (trackers: string[], transaction: Transaction): Promise<MTracker[]> {
    if (trackers === null) return []

    const result: MTracker[] = []

    for (const tracker of new Set(trackers)) {
      // Sequentially: concurrent queries are not supported in a transaction
      const [ trackerInstance ] = await TrackerModel.findOrCreate<MTracker>({
        where: {
          url: tracker
        },
        defaults: {
          url: tracker
        },
        transaction
      })

      result.push(trackerInstance)
    }

    return result
  }
}
