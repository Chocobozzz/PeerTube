/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import {
  cleanupTests,
  createSingleServer,
  killallServers,
  PeerTubeServer,
  setAccessTokensToServers,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expectLogDoesNotContain } from '@tests/shared/checks.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'
import { pathExists } from 'fs-extra/esm'
import { writeFile } from 'fs/promises'
import { join } from 'path'

describe('Test automatic migration scripts', function () {
  let server: PeerTubeServer
  let sqlCommand: SQLCommand

  let videoUUID: string
  let magnetUri: string

  let remoteVideoId: number
  let remoteCaptionFilename: string
  let remoteAvatarFilename: string

  async function getScriptsRun () {
    const rows = await sqlCommand.selectQuery<{ manualMigrationScriptsRun: string[] }>(
      `SELECT "manualMigrationScriptsRun" FROM "application"`
    )

    return rows[0].manualMigrationScriptsRun
  }

  // Only in the description, so the video can only be found using the "videoSearch" table (not with a trigram search on the name)
  async function searchVideos () {
    const { total } = await server.search.searchVideos({ search: 'quokkamigration' })

    return total
  }

  before(async function () {
    this.timeout(120000)

    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])

    sqlCommand = new SQLCommand(server)

    const { uuid } = await server.videos.upload({ attributes: { name: 'my video', description: 'a description about quokkamigration' } })
    videoUUID = uuid

    await waitJobs([ server ])

    const video = await server.videos.get({ id: videoUUID })
    magnetUri = video.files[0].magnetUri
    expect(magnetUri).to.exist
  })

  it('Should have marked all migration scripts as run on a fresh install', async function () {
    // Let the scheduler do its first run (1 second after startup in tests)
    await wait(2000)

    expect(await getScriptsRun()).to.include.members([ 'peertube-8.1', 'peertube-8.3', 'peertube-9.1' ])

    // Marked by the installer, not by the scheduler
    await expectLogDoesNotContain(server, 'Running migration script peertube-8.3')
  })

  it('Should run the peertube-8.3 migration script in the background on startup', async function () {
    this.timeout(120000)

    await sqlCommand.updateQuery(
      `UPDATE "application" SET "manualMigrationScriptsRun" = array_remove("manualMigrationScriptsRun", 'peertube-8.3')`
    )
    await sqlCommand.deleteAll('videoSearch')

    await sqlCommand.updateQuery(`ALTER TABLE "videoFile" ADD COLUMN "infoHash" VARCHAR(255)`)
    await sqlCommand.updateQuery(
      `UPDATE "videoFile" SET "infoHash" = ` +
        `(SELECT ENCODE("infohash", 'hex') FROM "videoInfohash" WHERE "videoInfohash"."videoFileId" = "videoFile"."id")`
    )
    await sqlCommand.updateQuery(`DELETE FROM "videoInfohash" WHERE "videoFileId" IS NOT NULL`)

    expect(await searchVideos()).to.equal(0)

    await killallServers([ server ])
    await server.run()

    await server.servers.waitUntilLog('Migration script peertube-8.3 finished')

    expect(await getScriptsRun()).to.include('peertube-8.3')
  })

  it('Should have filled the search table', async function () {
    expect(await searchVideos()).to.equal(1)
  })

  it('Should have migrated the video file infohashes', async function () {
    const columns = await sqlCommand.selectQuery<{ column_name: string }>(
      `SELECT "column_name" FROM "information_schema"."columns" WHERE "table_name" = 'videoFile' AND "column_name" = 'infoHash'`
    )
    expect(columns).to.have.lengthOf(0)

    const video = await server.videos.get({ id: videoUUID })
    expect(video.files[0].magnetUri).to.equal(magnetUri)
  })

  it('Should run the peertube-8.1 migration script in the background on startup', async function () {
    this.timeout(120000)

    await sqlCommand.updateQuery(
      `UPDATE "application" SET "manualMigrationScriptsRun" = array_remove("manualMigrationScriptsRun", 'peertube-8.1')`
    )

    // Local URLs that must be reset
    await sqlCommand.updateQuery(`UPDATE "videoFile" SET "fileUrl" = 'https://example.com/file.mp4'`)
    await sqlCommand.setStreamingPlaylistUrlOf(videoUUID, 'https://example.com/master.m3u8')
    await sqlCommand.updateQuery(`UPDATE "videoStreamingPlaylist" SET "segmentsSha256Url" = 'https://example.com/segments-sha256.json'`)

    await server.captions.add({ videoId: videoUUID, language: 'fr' })
    await sqlCommand.updateQuery(
      `UPDATE "videoCaption" SET "fileUrl" = 'https://example.com/caption.vtt', "m3u8Url" = 'https://example.com/caption.m3u8'`
    )

    // Remote caption without a file URL, with a cached copy, that must be removed
    {
      const { uuid } = await server.videos.quickUpload({ name: 'remote video' })
      await waitJobs([ server ])

      const video = await server.videos.get({ id: uuid })
      remoteVideoId = video.id

      await server.captions.add({ videoId: uuid, language: 'en' })

      await sqlCommand.updateQuery(`UPDATE "video" SET "remote" = TRUE WHERE "id" = :id`, { id: remoteVideoId })
      await sqlCommand.updateQuery(
        `UPDATE "videoFile" SET "fileUrl" = 'https://example.com/remote-file.mp4' WHERE "videoId" = :id OR "videoStreamingPlaylistId" IN ` +
          `(SELECT "id" FROM "videoStreamingPlaylist" WHERE "videoId" = :id)`,
        { id: remoteVideoId }
      )

      const [ caption ] = await sqlCommand.selectQuery<{ filename: string }>(
        `UPDATE "videoCaption" SET "fileUrl" = NULL, "cached" = TRUE, "storage" = 0 WHERE "videoId" = :id RETURNING "filename"`,
        { id: remoteVideoId }
      )
      remoteCaptionFilename = caption.filename

      await writeFile(server.servers.buildDirectory(join('cache', 'video-captions', remoteCaptionFilename)), 'caption')
    }

    // Remote actor image without a file URL, with a cached copy, that must be removed
    {
      const token = await server.users.generateUserAndToken('remote_user_migration')
      await server.users.updateMyAvatar({ token, fixture: 'avatar.png' })

      const [ remoteServer ] = await sqlCommand.selectQuery<{ id: number }>(
        `INSERT INTO "server" ("host", "redundancyAllowed", "createdAt", "updatedAt") ` +
          `VALUES ('remote-migration.example.com', FALSE, NOW(), NOW()) RETURNING "id"`
      )
      await sqlCommand.updateQuery(
        `UPDATE "actor" SET "serverId" = :serverId WHERE "preferredUsername" = 'remote_user_migration'`,
        { serverId: remoteServer.id }
      )

      const [ image ] = await sqlCommand.selectQuery<{ filename: string }>(
        `UPDATE "actorImage" SET "fileUrl" = NULL, "cached" = TRUE, "storage" = 0 WHERE "actorId" IN ` +
          `(SELECT "id" FROM "actor" WHERE "preferredUsername" = 'remote_user_migration') RETURNING "filename"`
      )
      remoteAvatarFilename = image.filename

      await writeFile(server.servers.buildDirectory(join('cache', 'avatars', remoteAvatarFilename)), 'avatar')
    }

    await writeFile(server.servers.buildDirectory(join('previews', 'migration-preview.jpg')), 'preview')

    await killallServers([ server ])
    await server.run()

    await server.servers.waitUntilLog('Migration script peertube-8.1 finished')

    expect(await getScriptsRun()).to.include('peertube-8.1')
  })

  it('Should have reset local URLs and moved previews', async function () {
    const files = await sqlCommand.selectQuery<{ fileUrl: string }>(
      `SELECT "videoFile"."fileUrl" FROM "videoFile" ` +
        `LEFT JOIN "videoStreamingPlaylist" ON "videoStreamingPlaylist"."id" = "videoFile"."videoStreamingPlaylistId" ` +
        `INNER JOIN "video" ON "video"."id" = COALESCE("videoFile"."videoId", "videoStreamingPlaylist"."videoId") ` +
        `WHERE "videoFile"."fileUrl" IS NOT NULL AND "video"."remote" IS FALSE`
    )
    expect(files).to.have.lengthOf(0)

    const playlists = await sqlCommand.selectQuery<{ id: number }>(
      `SELECT "id" FROM "videoStreamingPlaylist" WHERE "playlistUrl" IS NOT NULL OR "segmentsSha256Url" IS NOT NULL`
    )
    expect(playlists).to.have.lengthOf(0)

    const captions = await sqlCommand.selectQuery<{ id: number }>(
      `SELECT "id" FROM "videoCaption" WHERE "fileUrl" IS NOT NULL OR "m3u8Url" IS NOT NULL`
    )
    expect(captions).to.have.lengthOf(0)

    expect(await pathExists(server.servers.buildDirectory(join('previews', 'migration-preview.jpg')))).to.be.false
    expect(await pathExists(server.servers.buildDirectory(join('thumbnails', 'migration-preview.jpg')))).to.be.true

    const video = await server.videos.get({ id: videoUUID })
    expect(video.files[0].magnetUri).to.equal(magnetUri)
  })

  it('Should not have reset remote URLs', async function () {
    const files = await sqlCommand.selectQuery<{ fileUrl: string }>(
      `SELECT "fileUrl" FROM "videoFile" WHERE "videoId" = :id OR "videoStreamingPlaylistId" IN ` +
        `(SELECT "id" FROM "videoStreamingPlaylist" WHERE "videoId" = :id)`,
      { id: remoteVideoId }
    )

    expect(files).to.have.length.above(0)

    for (const file of files) {
      expect(file.fileUrl).to.equal('https://example.com/remote-file.mp4')
    }
  })

  it('Should have removed invalid remote captions and actor images, with their cached files', async function () {
    const captions = await sqlCommand.selectQuery<{ id: number }>(`SELECT "id" FROM "videoCaption" WHERE "videoId" = :id`, {
      id: remoteVideoId
    })
    expect(captions).to.have.lengthOf(0)

    const images = await sqlCommand.selectQuery<{ id: number }>(
      `SELECT "id" FROM "actorImage" WHERE "filename" = :filename`,
      { filename: remoteAvatarFilename }
    )
    expect(images).to.have.lengthOf(0)

    expect(await pathExists(server.servers.buildDirectory(join('cache', 'video-captions', remoteCaptionFilename)))).to.be.false
    expect(await pathExists(server.servers.buildDirectory(join('cache', 'avatars', remoteAvatarFilename)))).to.be.false
  })

  it('Should refuse to start if the database is too old to be migrated', async function () {
    this.timeout(120000)

    const getVersion = async () => {
      const rows = await sqlCommand.selectQuery<{ migrationVersion: number }>(`SELECT "migrationVersion" FROM "application"`)

      return rows[0].migrationVersion
    }

    const currentVersion = await getVersion()

    await killallServers([ server ])
    await sqlCommand.updateQuery(`UPDATE "application" SET "migrationVersion" = 860`)

    let error: Error
    try {
      await server.run()
    } catch (err) {
      error = err
    }

    expect(error?.message).to.include('its schema version (860) is too old')
    expect(await getVersion()).to.equal(860)

    await sqlCommand.updateQuery(`UPDATE "application" SET "migrationVersion" = :currentVersion`, { currentVersion })
    await server.run()
  })

  after(async function () {
    await sqlCommand.cleanup()

    await cleanupTests([ server ])
  })
})
