import { forceNumber, wait } from '@peertube/peertube-core-utils'
import { FileStorageType, RunnerJobPayload, VideoImportStateType, VideoState } from '@peertube/peertube-models'
import { PeerTubeServer } from '@peertube/peertube-server-commands'
import { QueryTypes, Sequelize } from 'sequelize'

export class SQLCommand {
  private sequelize: Sequelize

  constructor (private readonly server: PeerTubeServer) {
  }

  deleteAll (table: string) {
    const seq = this.getSequelize()

    const options = { type: QueryTypes.DELETE }

    return seq.query(`DELETE FROM "${table}"`, options)
  }

  async getVideoShareCount () {
    const [ { total } ] = await this.selectQuery<{ total: string }>(`SELECT COUNT(*) as total FROM "videoShare"`)
    if (total === null) return 0

    return parseInt(total, 10)
  }

  async getVideoField (uuid: string, field: string) {
    const rows = await this.selectQuery<{ value: any }>(
      `SELECT ${this.escapeColumnName(field)} AS value FROM "video" WHERE uuid = :uuid`,
      { uuid }
    )

    return rows[0]?.value
  }

  getVideoSources (uuid: string) {
    return this.selectQuery<{ id: number, keptOriginalFilename: string | null, storage: FileStorageType | null }>(
      `SELECT "videoSource".id, "videoSource"."keptOriginalFilename", "videoSource".storage ` +
        `FROM "videoSource" INNER JOIN video ON video.id = "videoSource"."videoId" ` +
        `WHERE video.uuid = :uuid ORDER BY "videoSource".id ASC`,
      { uuid }
    )
  }

  async getInternalFileUrl (fileId: number) {
    return this.selectQuery<{ fileUrl: string }>(`SELECT "fileUrl" FROM "videoFile" WHERE id = :fileId`, { fileId })
      .then(rows => rows[0].fileUrl)
  }

  async countActorsByUrl (url: string) {
    const [ { total } ] = await this.selectQuery<{ total: string }>(`SELECT COUNT(*) AS total FROM "actor" WHERE "url" = :url`, { url })

    return parseInt(total, 10)
  }

  async getActorPrivateKey (actorUrl: string) {
    const rows = await this.selectQuery<{ privateKey: string }>(`SELECT "privateKey" FROM "actor" WHERE "url" = :actorUrl`, { actorUrl })

    return rows[0]?.privateKey
  }

  // ---------------------------------------------------------------------------

  listVideoRates () {
    return this.selectQuery<{ url: string, accountId: number }>(`SELECT "url", "accountId" FROM "accountVideoRate"`)
  }

  async listVideoRedundancyUrls () {
    const rows = await this.selectQuery<{ url: string }>(`SELECT "url" FROM "videoRedundancy"`)

    return rows.map(r => r.url)
  }

  async listLocalVideoViewerUrls () {
    const rows = await this.selectQuery<{ url: string }>(`SELECT "url" FROM "localVideoViewer" ORDER BY "id" ASC`)

    return rows.map(r => r.url)
  }

  // ---------------------------------------------------------------------------

  async listVideoShareUrlsOf (uuid: string) {
    const rows = await this.selectQuery<{ url: string }>(
      `SELECT "videoShare"."url" FROM "videoShare" INNER JOIN "video" ON "video"."id" = "videoShare"."videoId" ` +
        `WHERE "video"."uuid" = :uuid`,
      { uuid }
    )

    return rows.map(r => r.url)
  }

  async countVideoSharesByUrl (url: string) {
    const [ { total } ] = await this.selectQuery<{ total: string }>(`SELECT COUNT(*) AS total FROM "videoShare" WHERE "url" = :url`, {
      url
    })

    return parseInt(total, 10)
  }

  createVideoShare (options: {
    url: string
    actorUrl: string
    videoUUID: string
  }) {
    const { url, actorUrl, videoUUID } = options

    return this.updateQuery(
      `INSERT INTO "videoShare" ("url", "actorId", "videoId", "createdAt", "updatedAt") VALUES (` +
        `:url, (SELECT "id" FROM "actor" WHERE "url" = :actorUrl), (SELECT "id" FROM "video" WHERE "uuid" = :videoUUID), NOW(), NOW())`,
      { url, actorUrl, videoUUID }
    )
  }

  createActorFollow (options: {
    followerActorUrl: string
    targetActorUrl: string
  }) {
    const { followerActorUrl, targetActorUrl } = options

    return this.updateQuery(
      `INSERT INTO "actorFollow" ("state", "score", "actorId", "targetActorId", "createdAt", "updatedAt") VALUES (` +
        `'accepted', 5000, (SELECT "id" FROM "actor" WHERE "url" = :followerActorUrl), ` +
        `(SELECT "id" FROM "actor" WHERE "url" = :targetActorUrl), NOW(), NOW())`,
      { followerActorUrl, targetActorUrl }
    )
  }

  setActorField (to: string, field: string, value: string | null) {
    return this.updateQuery(`UPDATE actor SET ${this.escapeColumnName(field)} = :value WHERE url = :to`, { value, to })
  }

  setVideoField (uuid: string, field: string, value: string) {
    return this.updateQuery(`UPDATE video SET ${this.escapeColumnName(field)} = :value WHERE uuid = :uuid`, { value, uuid })
  }

  createVideoStat (options: {
    uuid: string
    views: number
    startDate: string
    downloads?: number
  }) {
    const { uuid, views, startDate, downloads = 0 } = options

    return this.updateQuery(
      `INSERT INTO "videoStat" ("startDate", "endDate", "views", "downloads", "videoId", "createdAt") ` +
        `SELECT :startDate, :startDate, :views, :downloads, video.id, NOW() FROM video WHERE video.uuid = :uuid`,
      { startDate, views, downloads, uuid }
    )
  }

  setPlaylistField (uuid: string, field: string, value: string) {
    return this.updateQuery(`UPDATE "videoPlaylist" SET ${this.escapeColumnName(field)} = :value WHERE uuid = :uuid`, { value, uuid })
  }

  async countPlaylistsByUUID (uuid: string) {
    const [ { total } ] = await this.selectQuery<{ total: string }>(
      `SELECT COUNT(*) AS total FROM "videoPlaylist" WHERE "uuid" = :uuid`,
      { uuid }
    )

    return parseInt(total, 10)
  }

  async countVideoCommentsByText (text: string) {
    const [ { total } ] = await this.selectQuery<{ total: string }>(
      `SELECT COUNT(*) AS total FROM "videoComment" WHERE "text" = :text`,
      { text }
    )

    return parseInt(total, 10)
  }

  async countVideoViewsOf (uuid: string) {
    const query = 'SELECT SUM("videoStat"."views") AS "total" FROM "videoStat" ' +
      `INNER JOIN "video" ON "video"."id" = "videoStat"."videoId" WHERE "video"."uuid" = :uuid`

    const [ { total } ] = await this.selectQuery<{ total: number }>(query, { uuid })
    if (!total) return 0

    return forceNumber(total)
  }

  getActorImage (filename: string) {
    return this.selectQuery<{ width: number, height: number }>(`SELECT * FROM "actorImage" WHERE filename = :filename`, { filename })
      .then(rows => rows[0])
  }

  // ---------------------------------------------------------------------------

  async setVideoFileStorageOf (uuid: string, storage: FileStorageType) {
    await this.updateQuery(
      `UPDATE "videoFile" SET storage = :storage ` +
        `WHERE "videoId" IN (SELECT id FROM "video" WHERE uuid = :uuid) OR ` +
        `"videoStreamingPlaylistId" IN (` +
        `SELECT "videoStreamingPlaylist".id FROM "videoStreamingPlaylist" ` +
        `INNER JOIN video ON video.id = "videoStreamingPlaylist"."videoId" AND "video".uuid = :uuid` +
        `)`,
      { storage, uuid }
    )

    await this.updateQuery(
      `UPDATE "videoStreamingPlaylist" SET storage = :storage ` +
        `WHERE "videoId" IN (SELECT id FROM "video" WHERE uuid = :uuid)`,
      { storage, uuid }
    )

    await this.updateQuery(
      `UPDATE "videoSource" SET storage = :storage WHERE "videoId" IN (SELECT id FROM "video" WHERE uuid = :uuid)`,
      { storage, uuid }
    )
  }

  async removeVideoFilesOf (uuid: string) {
    await this.updateQuery(
      `DELETE FROM "videoFile" ` +
        `WHERE "videoId" IN (SELECT id FROM "video" WHERE uuid = :uuid) OR ` +
        `"videoStreamingPlaylistId" IN (` +
        `SELECT "videoStreamingPlaylist".id FROM "videoStreamingPlaylist" ` +
        `INNER JOIN video ON video.id = "videoStreamingPlaylist"."videoId" AND "video".uuid = :uuid` +
        `)`,
      { uuid }
    )

    await this.updateQuery(
      `DELETE FROM "videoStreamingPlaylist" WHERE "videoId" IN (SELECT id FROM "video" WHERE uuid = :uuid)`,
      { uuid }
    )

    await this.setVideoField(uuid, 'state', VideoState.TRANSCODING_FAILED + '')
  }

  async setUserExportStorageOf (userId: number, storage: FileStorageType) {
    await this.updateQuery(`UPDATE "userExport" SET storage = :storage WHERE "userId" = :userId`, { storage, userId })
  }

  async setCaptionStorageOf (videoId: number, language: string, storage: FileStorageType) {
    await this.updateQuery(
      `UPDATE "videoCaption" SET storage = :storage WHERE "videoId" = :videoId AND language = :language`,
      { storage, videoId, language }
    )
  }

  async setImageStorageOf (table: 'actorImage' | 'thumbnail' | 'storyboard' | 'uploadImage', filename: string, storage: FileStorageType) {
    await this.updateQuery(`UPDATE "${table}" SET storage = :storage WHERE filename = :filename`, { storage, filename })
  }

  async setVideoFileTorrentUrlOf (uuid: string, torrentUrl: string) {
    await this.updateQuery(
      `UPDATE "videoFile" SET "torrentUrl" = :torrentUrl ` +
        `WHERE "videoId" IN (SELECT id FROM "video" WHERE uuid = :uuid) OR ` +
        `"videoStreamingPlaylistId" IN (` +
        `SELECT "videoStreamingPlaylist".id FROM "videoStreamingPlaylist" ` +
        `INNER JOIN video ON video.id = "videoStreamingPlaylist"."videoId" AND "video".uuid = :uuid` +
        `)`,
      { torrentUrl, uuid }
    )
  }

  async setVideoCaptionFileUrlOf (uuid: string, fileUrl: string) {
    await this.updateQuery(
      `UPDATE "videoCaption" SET "fileUrl" = :fileUrl, "cached" = false ` +
        `WHERE "videoId" IN (SELECT id FROM "video" WHERE uuid = :uuid)`,
      { fileUrl, uuid }
    )
  }

  async setStreamingPlaylistUrlOf (uuid: string, playlistUrl: string) {
    await this.updateQuery(
      `UPDATE "videoStreamingPlaylist" SET "playlistUrl" = :playlistUrl ` +
        `WHERE "videoId" IN (SELECT id FROM "video" WHERE uuid = :uuid)`,
      { playlistUrl, uuid }
    )
  }

  async setTorrentStorageOf (torrentFilename: string, storage: FileStorageType) {
    await this.updateQuery(
      `UPDATE "videoFile" SET "torrentStorage" = :storage WHERE "torrentFilename" = :torrentFilename`,
      { storage, torrentFilename }
    )
  }

  // ---------------------------------------------------------------------------

  async setUserEmail (username: string, email: string) {
    await this.updateQuery(`UPDATE "user" SET email = :email WHERE "username" = :username`, { email, username })
  }

  async getUserExternalId (username: string) {
    const rows = await this.selectQuery<{ pluginAuthExternalId: string }>(
      `SELECT "pluginAuthExternalId" FROM "user" WHERE "username" = :username`,
      { username }
    )

    return rows[0]?.pluginAuthExternalId
  }

  // ---------------------------------------------------------------------------

  async setImportUrl (videoImportId: number, importUrl: string) {
    await this.updateQuery(
      `UPDATE "videoImport" SET "targetUrl" = :importUrl WHERE id = :videoImportId`,
      { importUrl, videoImportId }
    )
  }

  async setImportAttempts (videoImportId: number, attempts: number) {
    await this.updateQuery(
      `UPDATE "videoImport" SET "attempts" = :attempts WHERE id = :videoImportId`,
      { attempts, videoImportId }
    )
  }

  async setImportState (videoImportId: number, state: VideoImportStateType) {
    await this.updateQuery(
      `UPDATE "videoImport" SET "state" = :state WHERE id = :videoImportId`,
      { state, videoImportId }
    )
  }

  // ---------------------------------------------------------------------------

  setPluginVersion (pluginName: string, newVersion: string) {
    return this.setPluginField(pluginName, 'version', newVersion)
  }

  setPluginLatestVersion (pluginName: string, newVersion: string) {
    return this.setPluginField(pluginName, 'latestVersion', newVersion)
  }

  setPluginField (pluginName: string, field: string, value: string) {
    return this.updateQuery(
      `UPDATE "plugin" SET ${this.escapeColumnName(field)} = :value WHERE "name" = :pluginName`,
      { pluginName, value }
    )
  }

  // ---------------------------------------------------------------------------

  selectQuery<T extends object> (query: string, replacements: { [id: string]: string | number } = {}) {
    const seq = this.getSequelize()
    const options = {
      type: QueryTypes.SELECT as QueryTypes.SELECT,
      replacements
    }

    return seq.query<T>(query, options)
  }

  updateQuery (query: string, replacements: { [id: string]: string | number } = {}) {
    const seq = this.getSequelize()
    const options = { type: QueryTypes.UPDATE as QueryTypes.UPDATE, replacements }

    return seq.query(query, options)
  }

  // The queries of the server that use this table wait until the end of `fn`
  runWithLockedTable (table: string, fn: () => Promise<void>) {
    const seq = this.getSequelize()

    return seq.transaction(async transaction => {
      await seq.query(`LOCK TABLE "${table}" IN ACCESS EXCLUSIVE MODE`, { transaction })

      await fn()
    })
  }

  async waitForQueriesBlockedByTableLock (table: string, expected: number) {
    const query = `SELECT COUNT(*) AS "total" FROM "pg_locks" ` +
      `INNER JOIN "pg_class" ON "pg_class"."oid" = "pg_locks"."relation" ` +
      `INNER JOIN "pg_database" ON "pg_database"."oid" = "pg_locks"."database" AND "pg_database"."datname" = CURRENT_DATABASE() ` +
      `WHERE "pg_class"."relname" = :table AND "pg_locks"."granted" IS FALSE`

    for (let i = 0; i < 300; i++) {
      const [ { total } ] = await this.selectQuery<{ total: string }>(query, { table })
      if (parseInt(total, 10) >= expected) return

      await wait(100)
    }

    throw new Error(`Less than ${expected} queries are blocked by the lock of table ${table}`)
  }

  // ---------------------------------------------------------------------------

  async getPlaylistInfohash (playlistId: number) {
    const query = `SELECT CONVERT_FROM("infohash", 'SQL_ASCII') AS "infohash" ` +
      `FROM "videoInfohash" WHERE "videoStreamingPlaylistId" = :playlistId`

    const result = await this.selectQuery<{ infohash: string }>(query, { playlistId })
    if (!result || result.length === 0) return []

    return result.map(r => r.infohash)
  }

  // ---------------------------------------------------------------------------

  setActorFollowScores (newScore: number) {
    return this.updateQuery(`UPDATE "actorFollow" SET "score" = :newScore`, { newScore })
  }

  setActorFollowUpdatedAt (updatedAt: string) {
    return this.updateQuery(`UPDATE "actorFollow" SET "updatedAt" = :updatedAt`, { updatedAt })
  }

  async getFirstActorFollowUpdatedAt () {
    const rows = await this.selectQuery<{ updatedAt: string }>(
      `SELECT "updatedAt" FROM "actorFollow" ORDER BY "id" ASC LIMIT 1`
    )

    return rows[0]?.updatedAt
  }

  // ---------------------------------------------------------------------------

  setTokenField (accessToken: string, field: string, value: string) {
    return this.updateQuery(
      `UPDATE "oAuthToken" SET ${this.escapeColumnName(field)} = :value WHERE "accessToken" = :accessToken`,
      { value, accessToken }
    )
  }

  // ---------------------------------------------------------------------------

  setRunnerJobPayload (uuid: string, payload: RunnerJobPayload) {
    return this.updateQuery(
      `UPDATE "runnerJob" SET "payload" = :payload WHERE "uuid" = :uuid`,
      { uuid, payload: JSON.stringify(payload) }
    )
  }

  // ---------------------------------------------------------------------------

  async cleanup () {
    if (!this.sequelize) return

    await this.sequelize.close()
    this.sequelize = undefined
  }

  private getSequelize () {
    if (this.sequelize) return this.sequelize

    const dbname = 'peertube_test' + this.server.internalServerNumber
    const username = 'peertube'
    const password = 'peertube'
    const host = '127.0.0.1'
    const port = 5432

    this.sequelize = new Sequelize(dbname, username, password, {
      dialect: 'postgres',
      host,
      port,
      logging: false
    })

    return this.sequelize
  }

  private escapeColumnName (columnName: string) {
    return this.getSequelize().escape(columnName)
      .replace(/^'/, '"')
      .replace(/'$/, '"')
  }
}
