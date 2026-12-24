import * as Sequelize from 'sequelize'

async function up (utils: {
  transaction: Sequelize.Transaction
  queryInterface: Sequelize.QueryInterface
  sequelize: Sequelize.Sequelize
}): Promise<void> {
  const { transaction } = utils

  const query = `
CREATE TABLE IF NOT EXISTS "videoAudioTrack" (
  "id" SERIAL,
  "language" VARCHAR(255) NOT NULL,
  "label" VARCHAR(255) NOT NULL,
  "state" INTEGER NOT NULL,
  "filename" VARCHAR(255),
  "size" BIGINT NOT NULL DEFAULT 0,
  "inputFileSize" BIGINT NOT NULL DEFAULT 0,
  "fileUrl" VARCHAR(2000),
  "playlistUrl" VARCHAR(2000),
  "videoStreamingPlaylistId" INTEGER NOT NULL REFERENCES "videoStreamingPlaylist" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
  PRIMARY KEY ("id")
);`

  await utils.sequelize.query(query, { transaction })
}

function down () {
  throw new Error('Not implemented.')
}

export {
  down,
  up
}
