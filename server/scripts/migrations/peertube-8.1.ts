import { initDatabaseModels } from '@server/initializers/database.js'
import { runAutomaticMigrationScript } from '@server/lib/migration-scripts/migration-scripts.js'

// PeerTube runs this script automatically in the background after the upgrade
// This CLI is kept for admins that prefer to run it themselves
run()
  .then(() => process.exit(0))
  .catch(err => {
    console.error(err)
    process.exit(-1)
  })

async function run () {
  await initDatabaseModels(true)

  const logger = { info: (message: string) => console.log(message), warn: (message: string) => console.warn(message) }

  const result = await runAutomaticMigrationScript('peertube-8.1', logger, { waitForLock: true })

  if (result === 'already-run') console.log('Migration script peertube-8.1 has already been run.')
  else console.log('Done!')
}
