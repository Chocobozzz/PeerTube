import { promiseMap } from '@peertube/peertube-core-utils'
import { FileStorageType } from '@peertube/peertube-models'
import { readdirNonHidden } from '@server/helpers/fs.js'
import { CONFIG } from '@server/initializers/config.js'
import { FILES_CACHE } from '@server/initializers/constants.js'
import { FilesCacheType, removeCachedFile } from '@server/lib/object-storage/cache.js'
import { move, pathExists } from 'fs-extra/esm'
import { join, resolve } from 'path'
import { MigrationScriptLogger, processInChunks } from './shared.js'

type DeletedRemoteFileRow = { filename: string, storage: FileStorageType, cached: boolean }

// Every step is idempotent: the script is run again on instances that upgraded to v8.3+ without running it
export async function runPeerTube81MigrationScript (logger: MigrationScriptLogger) {
  const steps: { name: string, run: (logger: MigrationScriptLogger) => Promise<void> }[] = [
    { name: 'move preview files to thumbnail directory', run: movePreviewsToThumbnails },
    { name: 'remove invalid remote captions', run: removeInvalidRemoteCaptions },
    { name: 'remove invalid remote actor images', run: deleteInvalidRemoteAvatars },
    { name: 'update local video file URLs', run: updateLocalVideoFileUrls },
    { name: 'update local video streaming playlist URLs', run: updateLocalVideoStreamingPlaylistUrls },
    { name: 'update local video caption URLs', run: updateLocalVideoCaptionUrls }
  ]

  // Steps are independent: run all of them even if one fails
  // Then fail the script so it is not marked as run, and is retried later
  const failed: string[] = []

  for (const step of steps) {
    try {
      await step.run(logger)
    } catch (err) {
      failed.push(step.name)
      logger.warn(`Cannot ${step.name}: ${err.message}`)
    }
  }

  if (failed.length !== 0) {
    throw new Error(`Some steps of the peertube-8.1 migration script failed: ${failed.join(', ')}`)
  }
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function movePreviewsToThumbnails (logger: MigrationScriptLogger) {
  const thumbnailDir = CONFIG.STORAGE.THUMBNAILS_DIR
  const previewDir = CONFIG.STORAGE.PREVIEWS_DIR

  if (resolve(previewDir) === resolve(thumbnailDir)) return
  if (!await pathExists(previewDir)) return

  const toMove = await readdirNonHidden(previewDir)
  if (toMove.length === 0) return

  logger.info(`Moving ${toMove.length} files from ${previewDir} directory to ${thumbnailDir} directory...`)

  let failed = 0

  await promiseMap(toMove, async previewFilename => {
    try {
      await move(join(previewDir, previewFilename), join(thumbnailDir, previewFilename), { overwrite: true })
    } catch (err) {
      failed++
      logger.warn(`Failed to move file ${previewFilename} from ${previewDir} to ${thumbnailDir}: ${err.message}`)
    }
  }, { concurrency: 10 })

  // Don't fail the script: a file that cannot be moved (permissions etc.) would fail again on every retry
  if (failed !== 0) {
    logger.warn(`Preview files moved, but ${failed} files could not be moved: move them manually from ${previewDir} to ${thumbnailDir}.`)
    return
  }

  logger.info(`Preview files moved.`)
}

async function removeInvalidRemoteCaptions (logger: MigrationScriptLogger) {
  let count = 0

  await processInChunks<DeletedRemoteFileRow>({
    table: 'videoCaption',
    columns: [ 'videoId', 'fileUrl' ],
    buildQuery: batch =>
      `DELETE FROM "videoCaption" WHERE "id" IN (` +
      `SELECT "b"."id" FROM ${batch} "b" INNER JOIN "video" ON "video"."id" = "b"."videoId" ` +
      `WHERE "b"."fileUrl" IS NULL AND "video"."remote" IS TRUE` +
      `) RETURNING "filename", "storage", "cached"`,
    onWritten: async rows => {
      count += rows.length

      await removeDeletedRemoteFiles({ type: 'VIDEO_CAPTIONS', rows, logger })
    }
  })

  logger.info(`${count} invalid remote captions removed.`)
}

async function deleteInvalidRemoteAvatars (logger: MigrationScriptLogger) {
  let count = 0

  await processInChunks<DeletedRemoteFileRow>({
    table: 'actorImage',
    columns: [ 'actorId', 'fileUrl' ],
    buildQuery: batch =>
      `DELETE FROM "actorImage" WHERE "id" IN (` +
      `SELECT "b"."id" FROM ${batch} "b" INNER JOIN "actor" ON "actor"."id" = "b"."actorId" ` +
      `WHERE "actor"."serverId" IS NOT NULL AND "b"."fileUrl" IS NULL` +
      `) RETURNING "filename", "storage", "cached"`,
    onWritten: async rows => {
      count += rows.length

      await removeDeletedRemoteFiles({ type: 'AVATARS', rows, logger })
    }
  })

  logger.info(`${count} invalid remote actor images removed.`)
}

async function updateLocalVideoFileUrls (logger: MigrationScriptLogger) {
  let count = 0

  // Web video files are linked to the video, HLS files to the streaming playlist
  await processInChunks({
    table: 'videoFile',
    columns: [ 'videoId', 'videoStreamingPlaylistId', 'fileUrl' ],
    buildQuery: batch =>
      `UPDATE "videoFile" SET "fileUrl" = NULL WHERE "id" IN (` +
      `SELECT "b"."id" FROM ${batch} "b" ` +
      `LEFT JOIN "videoStreamingPlaylist" ON "videoStreamingPlaylist"."id" = "b"."videoStreamingPlaylistId" ` +
      `INNER JOIN "video" ON "video"."id" = COALESCE("b"."videoId", "videoStreamingPlaylist"."videoId") ` +
      `WHERE "b"."fileUrl" IS NOT NULL AND "video"."remote" IS FALSE` +
      `) RETURNING "id"`,
    onWritten: rows => {
      count += rows.length
    }
  })

  logger.info(`${count} local video file URLs updated.`)
}

async function updateLocalVideoCaptionUrls (logger: MigrationScriptLogger) {
  let count = 0

  await processInChunks({
    table: 'videoCaption',
    columns: [ 'videoId', 'fileUrl', 'm3u8Url' ],
    buildQuery: batch =>
      `UPDATE "videoCaption" SET "fileUrl" = NULL, "m3u8Url" = NULL WHERE "id" IN (` +
      `SELECT "b"."id" FROM ${batch} "b" INNER JOIN "video" ON "video"."id" = "b"."videoId" ` +
      `WHERE ("b"."fileUrl" IS NOT NULL OR "b"."m3u8Url" IS NOT NULL) AND "video"."remote" IS FALSE` +
      `) RETURNING "id"`,
    onWritten: rows => {
      count += rows.length
    }
  })

  logger.info(`${count} local video caption URLs updated.`)
}

async function updateLocalVideoStreamingPlaylistUrls (logger: MigrationScriptLogger) {
  let count = 0

  await processInChunks({
    table: 'videoStreamingPlaylist',
    columns: [ 'videoId', 'playlistUrl', 'segmentsSha256Url' ],
    buildQuery: batch =>
      `UPDATE "videoStreamingPlaylist" SET "playlistUrl" = NULL, "segmentsSha256Url" = NULL WHERE "id" IN (` +
      `SELECT "b"."id" FROM ${batch} "b" INNER JOIN "video" ON "video"."id" = "b"."videoId" ` +
      `WHERE ("b"."playlistUrl" IS NOT NULL OR "b"."segmentsSha256Url" IS NOT NULL) AND "video"."remote" IS FALSE` +
      `) RETURNING "id"`,
    onWritten: rows => {
      count += rows.length
    }
  })

  logger.info(`${count} local video streaming playlist URLs updated.`)
}

// ---------------------------------------------------------------------------

// Raw SQL deletions skip the model hooks: remove the cached copies of the deleted remote files ourselves
async function removeDeletedRemoteFiles (options: {
  type: Extract<FilesCacheType, 'VIDEO_CAPTIONS' | 'AVATARS'>
  rows: DeletedRemoteFileRow[]
  logger: MigrationScriptLogger
}) {
  const { type, rows, logger } = options

  await promiseMap(rows.filter(r => r.cached), async ({ filename, storage }) => {
    try {
      await removeCachedFile({ type, filename, storage, fsPath: join(FILES_CACHE[type].DIRECTORY, filename) })
    } catch (err) {
      logger.warn(`Cannot remove cached file ${filename}: ${err.message}`)
    }
  }, { concurrency: 10 })
}
