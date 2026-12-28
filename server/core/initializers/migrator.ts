import { sortBy } from '@peertube/peertube-core-utils'
import { currentDir } from '@peertube/peertube-node-utils'
import { readdir } from 'fs/promises'
import { join } from 'path'
import { QueryTypes } from 'sequelize'
import { createLogger } from '../helpers/logger.js'
import { LAST_MIGRATION_VERSION, MIN_MIGRATION_VERSION } from './constants.js'
import { runTransaction } from '../helpers/database-utils.js'
import { sequelizeTypescript } from './database.js'

const logger = createLogger()

async function migrate () {
  const tables = await sequelizeTypescript.getQueryInterface().showAllTables()

  // No tables, we don't need to migrate anything
  // The installer will do that
  if (tables.length === 0) return

  let actualVersion: number | null = null

  const query = 'SELECT "migrationVersion" FROM "application"'
  const options = {
    type: QueryTypes.SELECT as QueryTypes.SELECT
  }

  const rows = await sequelizeTypescript.query<{ migrationVersion: number }>(query, options)
  if (rows?.[0]?.migrationVersion) {
    actualVersion = rows[0].migrationVersion
  }

  if (actualVersion === null) {
    logger.error(
      'Cannot find migration version. The database is corrupted or incomplete. ' +
        ' If it is a new install, the first run of PeerTube may have resulted in an error: check your previous logs to find it. ' +
        ' Then, restart PeerTube with an empty database'
    )
    process.exit(-1)
  }

  if (actualVersion < MIN_MIGRATION_VERSION.SCHEMA) {
    logger.error(
      `Cannot migrate the database: its schema version (${actualVersion}) is too old. ` +
        `This PeerTube version can only upgrade from PeerTube >= ${MIN_MIGRATION_VERSION.PEERTUBE} ` +
        `(schema version ${MIN_MIGRATION_VERSION.SCHEMA}). ` +
        `Upgrade to PeerTube ${MIN_MIGRATION_VERSION.INTERMEDIATE_PEERTUBE} and start it first, then upgrade to this version. ` +
        `The database has not been modified.`
    )
    process.exit(-1)
  }

  // No need migrations, abort
  if (actualVersion >= LAST_MIGRATION_VERSION) return

  // If there are a new migration scripts
  logger.info('Begin migrations.')

  const migrationScripts = await getMigrationScripts()

  for (const migrationScript of migrationScripts) {
    try {
      await executeMigration(actualVersion, migrationScript)
    } catch (err) {
      logger.error('Cannot execute migration %s.', migrationScript.version, { err })
      process.exit(-1)
    }
  }

  logger.info('Migrations finished. New migration version schema: %s', LAST_MIGRATION_VERSION)
}

// ---------------------------------------------------------------------------

export {
  migrate
}

// ---------------------------------------------------------------------------

async function getMigrationScripts () {
  const files = await readdir(join(currentDir(import.meta.url), 'migrations'))
  const filesToMigrate: {
    version: string
    script: string
  }[] = []

  files
    .filter(file => file.endsWith('.js'))
    .forEach(file => {
      // Filename is something like 'version-blabla.js'
      const version = file.split('-')[0]
      filesToMigrate.push({
        version,
        script: file
      })
    })

  return sortBy(filesToMigrate, 'version')
}

async function executeMigration (actualVersion: number, entity: { version: string, script: string }) {
  const versionScript = parseInt(entity.version, 10)

  // Do not execute old migration scripts
  if (versionScript <= actualVersion) return undefined

  // Load the migration module and run it
  const migrationScriptName = entity.script
  logger.info('Executing %s migration script.', migrationScriptName)

  const migrationScript = await import(join(currentDir(import.meta.url), 'migrations', migrationScriptName))

  return runTransaction(async t => {
    const options = {
      transaction: t,
      queryInterface: sequelizeTypescript.getQueryInterface(),
      sequelize: sequelizeTypescript
    }

    await migrationScript.up(options)

    // Update the new migration version
    await sequelizeTypescript.query('UPDATE "application" SET "migrationVersion" = ' + versionScript, { transaction: t })
  })
}
