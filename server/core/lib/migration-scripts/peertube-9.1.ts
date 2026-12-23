import { retryTransactionWrapper, runInReadCommittedTransaction } from '@server/helpers/database-utils.js'
import { sequelizeTypescript } from '@server/initializers/database.js'
import { QueryTypes } from 'sequelize'
import { MigrationScriptLogger } from './shared.js'

const CHUNK_SIZE = 1000

export async function runPeerTube91MigrationScript (logger: MigrationScriptLogger) {
  await fixLocalVideoRatesCounters(logger)
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

// Counters of local videos were not updated when a rating account was deleted
// They are now served as the total of the AP likes/dislikes collections
async function fixLocalVideoRatesCounters (logger: MigrationScriptLogger) {
  logger.info('Fixing likes/dislikes counters of local videos...')

  let lastId = 0
  let total = 0
  let fixed = 0

  while (true) {
    const { ids, updated } = await retryTransactionWrapper(() => fixChunk(lastId))

    total += ids.length
    fixed += updated

    if (ids.length < CHUNK_SIZE) break

    lastId = ids[ids.length - 1]
  }

  logger.info(`Likes/dislikes counters of local videos fixed (${fixed}/${total} videos updated).`)
}

function fixChunk (lastId: number) {
  // Read committed so each statement has its own snapshot, and a concurrent update makes us wait instead of failing
  return runInReadCommittedTransaction(async transaction => {
    // The server is running: lock the videos so a concurrent like/dislike waits, and then increments the recomputed counter
    const rows = await sequelizeTypescript.query<{ id: number }>(
      'SELECT "id" FROM "video" WHERE "remote" = false AND "id" > :lastId ORDER BY "id" ASC LIMIT :limit FOR UPDATE',
      { type: QueryTypes.SELECT, replacements: { lastId, limit: CHUNK_SIZE }, transaction }
    )

    const ids = rows.map(r => r.id)
    if (ids.length === 0) return { ids, updated: 0 }

    // In a new statement, so its snapshot includes the rates of transactions that updated these videos before the lock
    const [ , updated ] = await sequelizeTypescript.query(
      'UPDATE "video" SET "likes" = "counts"."likes", "dislikes" = "counts"."dislikes" ' +
        'FROM (' +
        '  SELECT "v"."id", ' +
        `  COUNT("r"."id") FILTER (WHERE "r"."type" = 'like') AS "likes", ` +
        `  COUNT("r"."id") FILTER (WHERE "r"."type" = 'dislike') AS "dislikes" ` +
        '  FROM "video" "v" LEFT JOIN "accountVideoRate" "r" ON "r"."videoId" = "v"."id" ' +
        '  WHERE "v"."id" IN (:ids) ' +
        '  GROUP BY "v"."id"' +
        ') AS "counts" ' +
        'WHERE "video"."id" = "counts"."id" ' +
        'AND ("video"."likes" != "counts"."likes" OR "video"."dislikes" != "counts"."dislikes")',
      { type: QueryTypes.UPDATE, replacements: { ids }, transaction }
    )

    return { ids, updated }
  })
}
