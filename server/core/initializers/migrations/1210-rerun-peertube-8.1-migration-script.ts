import * as Sequelize from 'sequelize'

async function up (utils: {
  transaction: Sequelize.Transaction
  queryInterface: Sequelize.QueryInterface
  sequelize: Sequelize.Sequelize
}): Promise<void> {
  const { transaction } = utils

  // Migration 1120 assumed the manual peertube-8.1 migration script had been run, which is not always the case
  // The script is now automatic and idempotent: un-mark it so the server runs it in the background
  await utils.sequelize.query(
    `UPDATE "application" SET "manualMigrationScriptsRun" = array_remove("manualMigrationScriptsRun", 'peertube-8.1')`,
    { transaction }
  )
}

function down () {
  throw new Error('Not implemented.')
}

export {
  down,
  up
}
