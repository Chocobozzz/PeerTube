/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { getAllFiles, getHLS } from '@peertube/peertube-core-utils'
import { HttpStatusCode, VideoDetails } from '@peertube/peertube-models'
import { areMockObjectStorageTestsDisabled } from '@peertube/peertube-node-utils'
import {
  cleanupTests,
  createMultipleServers,
  createSingleServer,
  doubleFollow,
  killallServers,
  makeRawRequest,
  ObjectStorageCommand,
  PeerTubeServer,
  setAccessTokensToServers,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expectStartWith } from '@tests/shared/checks.js'
import { checkTmpIsEmpty } from '@tests/shared/directories.js'
import { generateHighBitrateVideo } from '@tests/shared/generate.js'
import { MockObjectStorageProxy } from '@tests/shared/mock-servers/mock-object-storage.js'
import { checkWebTorrentWorks } from '@tests/shared/p2p.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { checkPlaylistInfohash } from '@tests/shared/streaming-playlists.js'
import bytes from 'bytes'
import { expect } from 'chai'
import { readFile, stat } from 'fs/promises'
import { join } from 'path'
import merge from 'lodash-es/merge.js'

function buildBaseUrl (options: {
  baseMockUrl: string
  bucket: string
  pathStyle: boolean
}) {
  const { baseMockUrl, bucket, pathStyle } = options

  if (baseMockUrl) return `${baseMockUrl}/${bucket}/`

  if (pathStyle) return `http://${ObjectStorageCommand.getMockEndpointHost()}/${bucket}/`

  return `http://${bucket}.${ObjectStorageCommand.getMockEndpointHost()}/`
}

async function checkFiles (options: {
  server: PeerTubeServer
  originServer: PeerTubeServer
  originSQLCommand: SQLCommand

  video: VideoDetails

  pathStyle: boolean

  baseMockUrl?: string

  playlistBucket: string
  playlistPrefix?: string

  webVideoBucket: string
  webVideoPrefix?: string
}) {
  const {
    server,
    originServer,
    originSQLCommand,
    video,
    playlistBucket,
    webVideoBucket,
    baseMockUrl,
    playlistPrefix,
    webVideoPrefix,
    pathStyle
  } = options

  for (const file of video.files) {
    const baseUrl = buildBaseUrl({ baseMockUrl, bucket: webVideoBucket, pathStyle })

    const prefix = webVideoPrefix || ''
    const start = baseUrl + prefix

    expectStartWith(file.fileUrl, start)

    const res = await makeRawRequest({ url: file.fileDownloadUrl, expectedStatus: HttpStatusCode.FOUND_302 })
    const location = res.headers['location']
    expectStartWith(location, start)

    await makeRawRequest({ url: location, expectedStatus: HttpStatusCode.OK_200 })
  }

  const hls = video.streamingPlaylists[0]

  if (hls) {
    const baseUrl = buildBaseUrl({ baseMockUrl, bucket: playlistBucket, pathStyle })

    const prefix = playlistPrefix || ''
    const start = baseUrl + prefix

    expectStartWith(hls.playlistUrl, start)
    expectStartWith(hls.segmentsSha256Url, start)

    await makeRawRequest({ url: hls.playlistUrl, expectedStatus: HttpStatusCode.OK_200 })

    const resSha = await makeRawRequest({ url: hls.segmentsSha256Url, expectedStatus: HttpStatusCode.OK_200 })
    // Maps each segment filename to its SHA256
    expect(resSha.body).to.be.an('object')
    expect(Object.keys(resSha.body)).to.have.length.above(0)

    for (const file of hls.files) {
      expectStartWith(file.fileUrl, start)

      const res = await makeRawRequest({ url: file.fileDownloadUrl, expectedStatus: HttpStatusCode.FOUND_302 })
      const location = res.headers['location']
      expectStartWith(location, start)

      await makeRawRequest({ url: location, expectedStatus: HttpStatusCode.OK_200 })
    }

    if (originServer.internalServerNumber === server.internalServerNumber) {
      await checkPlaylistInfohash({ video, files: hls.files, sqlCommand: originSQLCommand })
    }
  }

  const allFiles = getAllFiles(video)
  for (const file of allFiles) {
    await checkWebTorrentWorks(file.magnetUri)

    const res = await makeRawRequest({ url: file.fileUrl, expectedStatus: HttpStatusCode.OK_200 })
    expect(res.body).to.have.length.above(100)
  }

  return allFiles.map(f => f.fileUrl)
}

function runTestSuite (options: {
  pathStyle: boolean

  fixture?: string

  maxUploadPart?: string

  playlistBucket: string
  playlistPrefix?: string

  webVideoBucket: string
  webVideoPrefix?: string

  useMockBaseUrl?: boolean
}) {
  const { fixture, pathStyle, useMockBaseUrl } = options

  const mockObjectStorageProxy = new MockObjectStorageProxy()
  let baseMockUrl: string

  let servers: PeerTubeServer[]
  let sqlCommands: SQLCommand[] = []
  const objectStorage = new ObjectStorageCommand()

  let keptUrls: string[] = []

  const uuidsToDelete: string[] = []
  let deletedUrls: string[] = []

  function getConfig () {
    // The default config stores the other kinds of files in their own buckets
    return merge(objectStorage.getDefaultMockConfig(), {
      object_storage: {
        force_path_style: pathStyle,

        max_upload_part: options.maxUploadPart || '5MB',

        streaming_playlists: {
          bucket_name: options.playlistBucket,
          prefix: options.playlistPrefix,
          base_url: baseMockUrl
            ? `${baseMockUrl}/${options.playlistBucket}`
            : undefined
        },

        web_videos: {
          bucket_name: options.webVideoBucket,
          prefix: options.webVideoPrefix,
          base_url: baseMockUrl
            ? `${baseMockUrl}/${options.webVideoBucket}`
            : undefined
        }
      }
    })
  }

  before(async function () {
    this.timeout(240000)

    const port = await mockObjectStorageProxy.initialize()
    baseMockUrl = useMockBaseUrl
      ? `http://127.0.0.1:${port}`
      : undefined

    await objectStorage.prepareDefaultMockBuckets()
    await objectStorage.createMockBucket(options.playlistBucket)
    await objectStorage.createMockBucket(options.webVideoBucket)

    servers = await createMultipleServers(2, getConfig())

    await setAccessTokensToServers(servers)
    await doubleFollow(servers[0], servers[1])

    for (const server of servers) {
      const { uuid } = await server.videos.quickUpload({ name: 'video to keep' })
      await waitJobs(servers)

      const files = await server.videos.listFiles({ id: uuid })
      keptUrls = keptUrls.concat(files.map(f => f.fileUrl))
    }

    sqlCommands = servers.map(s => new SQLCommand(s))
  })

  it('Should upload a video and move it to the object storage without transcoding', async function () {
    this.timeout(40000)

    const { uuid } = await servers[0].videos.quickUpload({ name: 'video 1', fixture })
    uuidsToDelete.push(uuid)

    await waitJobs(servers)

    for (const server of servers) {
      const video = await server.videos.get({ id: uuid })
      const files = await checkFiles({ ...options, server, originServer: servers[0], originSQLCommand: sqlCommands[0], video, baseMockUrl })

      deletedUrls = deletedUrls.concat(files)
    }
  })

  it('Should upload a video and move it to the object storage with transcoding', async function () {
    this.timeout(120000)

    const { uuid } = await servers[1].videos.quickUpload({ name: 'video 2', fixture })
    uuidsToDelete.push(uuid)

    await waitJobs(servers)

    for (const server of servers) {
      const video = await server.videos.get({ id: uuid })
      const files = await checkFiles({ ...options, server, originServer: servers[0], originSQLCommand: sqlCommands[0], video, baseMockUrl })

      deletedUrls = deletedUrls.concat(files)
    }
  })

  if (options.useMockBaseUrl) {
    it('Should update streaming playlist infohash if object storage base url changed', async function () {
      const newBaseMockUrl = `http://example.com`

      await waitJobs(servers)

      await servers[1].kill()

      await servers[1].run(
        merge(getConfig(), {
          object_storage: {
            streaming_playlists: {
              base_url: `${newBaseMockUrl}/${options.playlistBucket}`
            }
          }
        })
      )

      const { uuid } = await servers[1].videos.find({ name: 'video 2' })
      const video = await servers[1].videos.get({ id: uuid })

      await checkPlaylistInfohash({ video, files: getHLS(video).files, sqlCommand: sqlCommands[1] })
    })
  }

  it('Should fetch correctly all the files', async function () {
    for (const url of deletedUrls.concat(keptUrls)) {
      await makeRawRequest({ url, expectedStatus: HttpStatusCode.OK_200 })
    }
  })

  it('Should correctly delete the files', async function () {
    await servers[0].videos.remove({ id: uuidsToDelete[0] })
    await servers[1].videos.remove({ id: uuidsToDelete[1] })

    await waitJobs(servers)

    for (const url of deletedUrls) {
      await makeRawRequest({ url, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    }
  })

  it('Should have kept other files', async function () {
    for (const url of keptUrls) {
      await makeRawRequest({ url, expectedStatus: HttpStatusCode.OK_200 })
    }
  })

  it('Should have an empty tmp directory', async function () {
    for (const server of servers) {
      await checkTmpIsEmpty(server)
    }
  })

  after(async function () {
    await mockObjectStorageProxy.terminate()
    await objectStorage.cleanupMock()

    for (const sqlCommand of sqlCommands) {
      await sqlCommand.cleanup()
    }

    await cleanupTests(servers)
  })
}

describe('Object storage for videos', function () {
  if (areMockObjectStorageTestsDisabled()) return

  const objectStorage = new ObjectStorageCommand()

  describe('Test config', function () {
    let server: PeerTubeServer

    const baseConfig = objectStorage.getDefaultMockConfig()

    const badCredentials = {
      access_key_id: 'AKIAIOSFODNN7EXAMPLE',
      secret_access_key: 'aJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
    }

    it('Should exit at startup with a bucket that does not exist', async function () {
      this.timeout(60000)

      await objectStorage.prepareDefaultMockBuckets()

      const missingBucket = objectStorage.getMockBucketName('missing')

      const config = merge({}, baseConfig, {
        object_storage: {
          avatars: { bucket_name: missingBucket },
          thumbnails: { bucket_name: missingBucket }
        }
      })

      const failing = new PeerTubeServer({ serverNumber: 1 })
      let startError: Error

      try {
        await failing.flushAndRun(config)
      } catch (err) {
        startError = err as Error
      }

      // The check doesn't delay the startup: the process may exit after listening
      if (startError) {
        expect(startError.message).to.contain('Process exited')
      } else {
        const app = failing.app

        if (app.exitCode === null && app.signalCode === null) {
          await new Promise(res => app.once('exit', res))
        }

        expect(app.exitCode).to.equal(1)
      }

      const logs = await readFile(failing.servers.buildDirectory(join('logs', 'peertube.log')), 'utf8')
      expect(logs).to.contain('object storage buckets do not exist')
      expect(logs).to.contain(`${missingBucket}, used by object_storage.avatars.bucket_name, object_storage.thumbnails.bucket_name`)
    })

    it('Should start but warn with same bucket names without prefix', async function () {
      this.timeout(60000)

      await objectStorage.prepareDefaultMockBuckets()

      const sharedBucket = objectStorage.getMockBucketName('shared')
      await objectStorage.createMockBucket(sharedBucket)

      const config = merge({}, baseConfig, {
        object_storage: {
          streaming_playlists: {
            bucket_name: sharedBucket
          },

          web_videos: {
            bucket_name: sharedBucket
          }
        }
      })

      server = await createSingleServer(1, config)

      await server.servers.waitUntilLog(
        `object_storage.web_videos and object_storage.streaming_playlists use the same bucket ${sharedBucket} without prefix`
      )

      await killallServers([ server ])
    })

    it('Should fail with bad credentials', async function () {
      this.timeout(60000)

      await objectStorage.prepareDefaultMockBuckets()

      const config = merge({}, baseConfig, {
        object_storage: {
          credentials: badCredentials
        }
      })

      server = await createSingleServer(1, config)
      await setAccessTokensToServers([ server ])

      await server.videos.upload({
        attributes: { name: 'video' },
        expectedStatus: HttpStatusCode.INTERNAL_SERVER_ERROR_500
      })

      const { total } = await server.videos.list()
      expect(total).to.equal(0)

      await checkTmpIsEmpty(server)

      await killallServers([ server ])
    })

    it('Should succeed with credentials from env', async function () {
      this.timeout(60000)

      await objectStorage.prepareDefaultMockBuckets()

      const config = merge({}, baseConfig, {
        object_storage: {
          credentials: {
            access_key_id: '',
            secret_access_key: ''
          }
        }
      })

      const goodCredentials = ObjectStorageCommand.getMockCredentialsConfig()

      server = await createSingleServer(1, config, {
        env: {
          AWS_ACCESS_KEY_ID: goodCredentials.access_key_id,
          AWS_SECRET_ACCESS_KEY: goodCredentials.secret_access_key
        }
      })

      await setAccessTokensToServers([ server ])

      const { uuid } = await server.videos.quickUpload({ name: 'video' })

      await waitJobs([ server ], { skipDelayed: true })
      const video = await server.videos.get({ id: uuid })

      expectStartWith(video.files[0].fileUrl, objectStorage.getMockWebVideosBaseUrl({ pathStyle: false }))
    })

    after(async function () {
      await objectStorage.cleanupMock()

      await cleanupTests([ server ])
    })
  })

  describe('Host style', function () {
    describe('Test simple object storage', function () {
      runTestSuite({
        playlistBucket: objectStorage.getMockBucketName('streaming-playlists'),
        webVideoBucket: objectStorage.getMockBucketName('web-videos'),
        pathStyle: false
      })
    })

    describe('Test object storage with prefix', function () {
      runTestSuite({
        playlistBucket: objectStorage.getMockBucketName('mybucket'),
        webVideoBucket: objectStorage.getMockBucketName('mybucket'),

        playlistPrefix: 'streaming-playlists_',
        webVideoPrefix: 'webvideo_',

        pathStyle: false
      })
    })

    describe('Test object storage with prefix and base URL', function () {
      runTestSuite({
        playlistBucket: objectStorage.getMockBucketName('mybucket'),
        webVideoBucket: objectStorage.getMockBucketName('mybucket'),

        playlistPrefix: 'streaming-playlists/',
        webVideoPrefix: 'webvideo/',

        useMockBaseUrl: true,

        pathStyle: false
      })
    })
  })

  describe('Path style', function () {
    describe('Test simple object storage', function () {
      runTestSuite({
        playlistBucket: objectStorage.getMockBucketName('streaming-playlists'),
        webVideoBucket: objectStorage.getMockBucketName('web-videos'),
        pathStyle: true
      })
    })

    describe('Test object storage with prefix', function () {
      runTestSuite({
        playlistBucket: objectStorage.getMockBucketName('mybucket'),
        webVideoBucket: objectStorage.getMockBucketName('mybucket'),

        playlistPrefix: 'streaming-playlists_',
        webVideoPrefix: 'webvideo_',

        pathStyle: true
      })
    })

    describe('Test object storage with prefix and base URL', function () {
      runTestSuite({
        playlistBucket: objectStorage.getMockBucketName('mybucket'),
        webVideoBucket: objectStorage.getMockBucketName('mybucket'),

        playlistPrefix: 'streaming-playlists/',
        webVideoPrefix: 'webvideo/',

        useMockBaseUrl: true,

        pathStyle: true
      })
    })
  })

  describe('Test object storage with file bigger than upload part', function () {
    let fixture: string
    const maxUploadPart = '5MB'

    before(async function () {
      this.timeout(120000)

      fixture = await generateHighBitrateVideo()

      const { size } = await stat(fixture)

      if (bytes.parse(maxUploadPart) > size) {
        throw Error(`Fixture file is too small (${size}) to make sense for this test.`)
      }
    })

    runTestSuite({
      maxUploadPart,
      playlistBucket: objectStorage.getMockBucketName('streaming-playlists'),
      webVideoBucket: objectStorage.getMockBucketName('web-videos'),
      fixture,
      pathStyle: false
    })
  })
})
