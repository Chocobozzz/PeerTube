import * as Sequelize from 'sequelize'

async function up (utils: {
  transaction: Sequelize.Transaction
  queryInterface: Sequelize.QueryInterface
  sequelize: Sequelize.Sequelize
}): Promise<void> {
  const { transaction } = utils

  // Only the latest source of a video can have an original file, but previous versions didn't update the sources of replaced files
  // If the file still exists, it will be removed by the prune storage script
  await utils.sequelize.query(
    'UPDATE "videoSource" "old" SET "keptOriginalFilename" = NULL, "storage" = NULL ' +
      'WHERE "old"."keptOriginalFilename" IS NOT NULL AND EXISTS (' +
      '  SELECT 1 FROM "videoSource" "new" WHERE "new"."videoId" = "old"."videoId" ' +
      '  AND ("new"."createdAt", "new"."id") > ("old"."createdAt", "old"."id")' +
      ')',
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
