import { ResultList, VideoPassword } from '@peertube/peertube-models'
import { isPasswordValid } from '@server/helpers/custom-validators/videos.js'
import { MVideoPassword } from '@server/types/models/index.js'
import { Op, Transaction } from 'sequelize'
import { AllowNull, BelongsTo, Column, CreatedAt, ForeignKey, Is, Table, UpdatedAt } from 'sequelize-typescript'
import { SequelizeModel, buildSortDirectionAndField, getSort, throwIfNotValid } from '../shared/index.js'
import { VideoModel } from './video.js'

@Table({
  tableName: 'videoPassword',
  indexes: [
    {
      fields: [ 'videoId', 'password' ],
      unique: true
    }
  ]
})
export class VideoPasswordModel extends SequelizeModel<VideoPasswordModel> {
  @AllowNull(false)
  @Is('VideoPassword', value => throwIfNotValid(value, isPasswordValid, 'videoPassword'))
  @Column
  declare password: string

  @CreatedAt
  declare createdAt: Date

  @UpdatedAt
  declare updatedAt: Date

  @ForeignKey(() => VideoModel)
  @Column
  declare videoId: number

  @BelongsTo(() => VideoModel, {
    foreignKey: {
      allowNull: false
    },
    onDelete: 'cascade'
  })
  declare Video: Awaited<VideoModel>

  static async countByVideoId (videoId: number, t?: Transaction) {
    const query = {
      where: {
        videoId
      },
      transaction: t
    }

    return VideoPasswordModel.count(query)
  }

  static async loadByIdAndVideo (options: { id: number, videoId: number, t?: Transaction }): Promise<MVideoPassword> {
    const { id, videoId, t } = options
    const query = {
      where: {
        id,
        videoId
      },
      transaction: t
    }

    return VideoPasswordModel.findOne(query)
  }

  static async listPasswords (options: {
    start: number
    count: number
    sort: string
    videoId: number
  }): Promise<ResultList<MVideoPassword>> {
    const { start, count, sort, videoId } = options

    const { count: total, rows: data } = await VideoPasswordModel.findAndCountAll({
      where: { videoId },
      order: getSort(sort, [ 'id', buildSortDirectionAndField(sort).direction ]),
      offset: start,
      limit: count
    })

    return { total, data }
  }

  static async addPasswords (passwords: string[], videoId: number, transaction?: Transaction): Promise<void> {
    await VideoPasswordModel.bulkCreate(passwords.map(password => ({ password, videoId })), { validate: true, transaction })
  }

  static async addPassword (password: string, videoId: number, transaction?: Transaction): Promise<VideoPasswordModel> {
    return await VideoPasswordModel.create({
      password,
      videoId
    }, { transaction })
  }

  // Returns true if the passwords of the video changed: a password the video had before may not be valid anymore
  static async replacePasswords (passwords: string[], videoId: number, transaction?: Transaction): Promise<boolean> {
    const oldPasswords = await VideoPasswordModel.findAll({
      attributes: [ 'password' ],
      where: { videoId },
      transaction
    })

    await VideoPasswordModel.deleteAllPasswords(videoId, transaction)
    await VideoPasswordModel.addPasswords(passwords, videoId, transaction)

    const newPasswords = new Set(passwords)

    return oldPasswords.some(p => !newPasswords.has(p.password))
  }

  static async deleteAllPasswords (videoId: number, transaction?: Transaction) {
    await VideoPasswordModel.destroy({
      where: { videoId },
      transaction
    })
  }

  static async deletePassword (passwordId: number, transaction?: Transaction) {
    await VideoPasswordModel.destroy({
      where: { id: passwordId },
      transaction
    })
  }

  static async isACorrectPassword (options: {
    videoId: number
    passwords: string[]
  }) {
    const query = {
      where: {
        videoId: options.videoId,
        password: { [Op.in]: options.passwords }
      }
    }
    return VideoPasswordModel.findOne(query)
  }

  toFormattedJSON (): VideoPassword {
    return {
      id: this.id,
      password: this.password,
      videoId: this.videoId,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt
    }
  }
}
