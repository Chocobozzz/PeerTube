import { createLogger } from '@server/helpers/logger.js'
import { remove } from 'fs-extra'
import { join } from 'path'
import * as Sequelize from 'sequelize'
import { QueryTypes } from 'sequelize'
import { CONFIG } from '../config.js'

const logger = createLogger()

async function up (utils: {
  transaction: Sequelize.Transaction
  queryInterface: Sequelize.QueryInterface
  sequelize: Sequelize.Sequelize
}): Promise<void> {
  const { transaction } = utils

  {
    const query = 'SELECT "videoFile"."filename" FROM "videoRedundancy" ' +
      'INNER JOIN "videoFile" ON "videoFile"."id" = "videoRedundancy"."videoFileId" ' +
      'WHERE "videoRedundancy"."strategy" IS NOT NULL'

    const rows = await utils.sequelize.query<{ filename: string }>(query, {
      transaction,
      type: QueryTypes.SELECT
    })

    for (const { filename } of rows) {
      try {
        await remove(join(CONFIG.STORAGE.REDUNDANCY_DIR, filename))
      } catch (err) {
        logger.error(`Cannot delete redundancy file ${filename}.`, { err })
      }
    }
  }

  {
    const query = 'DELETE FROM "videoRedundancy" WHERE "videoFileId" IS NOT NULL'

    await utils.sequelize.query(query, { transaction })
  }

  {
    await utils.sequelize.query('DROP INDEX IF EXISTS video_redundancy_video_file_id', { transaction })
  }

  {
    await utils.queryInterface.removeColumn('videoRedundancy', 'videoFileId', { transaction })
  }

  {
    const data = {
      type: Sequelize.INTEGER,
      defaultValue: null,
      allowNull: false
    }

    await utils.queryInterface.changeColumn('videoRedundancy', 'videoStreamingPlaylistId', data, { transaction })
  }
}

function down (options) {
  throw new Error('Not implemented.')
}

export {
  down,
  up
}
