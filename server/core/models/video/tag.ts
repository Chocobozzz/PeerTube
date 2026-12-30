import { VideoPrivacy, VideoState } from '@peertube/peertube-models'
import { runTransaction } from '@server/helpers/database-utils.js'
import { MAX_SQL_DELETE_UNUSED_TAGS } from '@server/initializers/constants.js'
import { MTag } from '@server/types/models/video/tag.js'
import { col, fn, QueryTypes, Transaction } from 'sequelize'
import { AllowNull, BelongsToMany, Column, Is, Table } from 'sequelize-typescript'
import { isVideoTagValid } from '../../helpers/custom-validators/videos.js'
import { buildSQLAttributes, findOrCreateMultiple, SequelizeModel, throwIfNotValid } from '../shared/index.js'
import { VideoTagModel } from './video-tag.js'
import { VideoModel } from './video.js'

@Table({
  tableName: 'tag',
  timestamps: false,
  indexes: [
    {
      fields: [ 'name' ],
      unique: true
    },
    {
      name: 'tag_lower_name',
      fields: [ fn('lower', col('name')) ]
    }
  ]
})
export class TagModel extends SequelizeModel<TagModel> {
  @AllowNull(false)
  @Is('VideoTag', value => throwIfNotValid(value, isVideoTagValid, 'tag'))
  @Column
  declare name: string

  @BelongsToMany(() => VideoModel, {
    foreignKey: 'tagId',
    through: () => VideoTagModel,
    onDelete: 'CASCADE'
  })
  declare Videos: Awaited<VideoModel>[]

  // ---------------------------------------------------------------------------

  static getSQLAttributes (tableName: string, aliasPrefix = '') {
    return buildSQLAttributes({
      model: this,
      tableName,
      aliasPrefix
    })
  }

  static getSQLAttributesJSON () {
    return buildSQLAttributes({
      model: this,
      tableName: '',
      aliasPrefix: '',
      jsonMode: true
    })
  }

  // ---------------------------------------------------------------------------

  // threshold corresponds to how many video the field should have to be returned
  static getRandomSamples (threshold: number, count: number): Promise<string[]> {
    const query = 'SELECT tag.name FROM tag ' +
      'INNER JOIN "videoTag" ON "videoTag"."tagId" = tag.id ' +
      'INNER JOIN video ON video.id = "videoTag"."videoId" ' +
      'WHERE video.privacy = $videoPrivacy AND video.state = $videoState ' +
      'GROUP BY tag.name HAVING COUNT(tag.name) >= $threshold ' +
      'ORDER BY random() ' +
      'LIMIT $count'

    const options = {
      bind: { threshold, count, videoPrivacy: VideoPrivacy.PUBLIC, videoState: VideoState.PUBLISHED },
      type: QueryTypes.SELECT as QueryTypes.SELECT
    }

    return TagModel.sequelize.query<{ name: string }>(query, options)
      .then(data => data.map(d => d.name))
  }

  static listNamesOfVideo (videoId: number): Promise<string[]> {
    const query = 'SELECT tag.name FROM tag ' +
      'INNER JOIN "videoTag" ON "videoTag"."tagId" = tag.id ' +
      'WHERE "videoTag"."videoId" = $videoId'

    const options = {
      bind: { videoId },
      type: QueryTypes.SELECT as QueryTypes.SELECT
    }

    return TagModel.sequelize.query<{ name: string }>(query, options)
      .then(data => data.map(d => d.name))
  }

  static findOrCreateMultiple (options: {
    tags: string[]
    transaction?: Transaction
  }): Promise<MTag[]> {
    const { tags, transaction } = options

    return findOrCreateMultiple({ model: TagModel, uniqueColumn: 'name', values: tags ?? [], transaction })
  }

  // ---------------------------------------------------------------------------

  static async removeUnusedTags () {
    let lockedTags: number

    do {
      lockedTags = await this.removeUnusedTagsBatch()
    } while (lockedTags === MAX_SQL_DELETE_UNUSED_TAGS)
  }

  private static removeUnusedTagsBatch () {
    const unusedWhere = `NOT EXISTS (SELECT 1 FROM "videoTag" WHERE "videoTag"."tagId" = "tag"."id")`

    // READ COMMITTED so the DELETE has a newer snapshot than the SELECT
    return runTransaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async transaction => {
      // FOR UPDATE so the tags cannot be assigned to a video anymore
      // SKIP LOCKED to skip the ones that are currently being assigned
      const rows = await TagModel.sequelize.query<{ id: number }>(
        `SELECT "id" FROM "tag" WHERE ${unusedWhere} LIMIT $limit FOR UPDATE SKIP LOCKED`,
        { bind: { limit: MAX_SQL_DELETE_UNUSED_TAGS }, type: QueryTypes.SELECT, transaction }
      )

      if (rows.length === 0) return 0

      await TagModel.sequelize.query(
        `DELETE FROM "tag" WHERE "id" = ANY($ids) AND ${unusedWhere}`,
        { bind: { ids: rows.map(r => r.id) }, type: QueryTypes.BULKDELETE, transaction }
      )

      return rows.length
    })
  }
}
