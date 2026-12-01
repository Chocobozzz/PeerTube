import { sequelizeTypescript } from '@server/initializers/database.js'
import { QueryTypes } from 'sequelize'

export interface MigrationScriptLogger {
  info(message: string): void
  warn(message: string): void
}

const CHUNK_SIZE = 1000

export async function processInChunks<T = unknown> (options: {
  table: string
  columns: string[]
  buildQuery: (batch: string) => string
  onWritten?: (rows: T[]) => Promise<void> | void
}) {
  const { table, columns, buildQuery, onWritten } = options

  const select = [ 'id', ...columns ].map(c => `"${c}"`).join(', ')
  const writtenSelect = onWritten
    ? `, (SELECT COALESCE(json_agg("w"), '[]'::json) FROM "written" "w") AS "written"`
    : ''

  let lastId = 0
  let total = 0

  while (true) {
    const [ rows ] = await sequelizeTypescript.query(
      `WITH "batch" AS (SELECT ${select} FROM "${table}" WHERE "id" > :lastId ORDER BY "id" ASC LIMIT :limit), ` +
        `"written" AS (${buildQuery('"batch"')}) ` +
        `SELECT (SELECT MAX("id") FROM "batch") AS "lastId", (SELECT COUNT(*) FROM "batch") AS "count"${writtenSelect}`,
      { type: QueryTypes.RAW, replacements: { lastId, limit: CHUNK_SIZE } }
    ) as [{ lastId: number, count: string, written?: T[] }[], unknown]

    if (onWritten && rows[0].written.length !== 0) await onWritten(rows[0].written)

    const count = parseInt(rows[0].count, 10)
    total += count

    if (count < CHUNK_SIZE) return total

    lastId = rows[0].lastId
  }
}
