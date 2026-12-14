/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { HttpStatusCode, StreamSyncState } from '@peertube/peertube-models'
import {
  cleanupTests,
  createSingleServer,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'
import { ensureDir, remove } from 'fs-extra/esm'
import { mkdtemp, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

const fakeYoutubeDL = `#!/bin/sh
for arg do url="$arg"; done

case "$*" in
  *--playlist-reverse*) list=1 ;;
esac

case "$url" in
  *list-rate-limited*)
    echo "ERROR: [youtube:tab] list: Sign in to confirm you’re not a bot. Use --cookies-from-browser for the authentication" >&2
    exit 1
    ;;
esac

if [ -n "$list" ]; then
  case "$url" in
    *list-too-many-requests*) echo '{ "webpage_url": "https://example.com/video-too-many-requests", "upload_date": "20240101" }' ;;
    *) echo '{ "webpage_url": "https://example.com/video-rate-limited", "upload_date": "20240101" }' ;;
  esac

  exit 0
fi

case "$url" in
  *video-too-many-requests*)
    echo "ERROR: [youtube] abc: Unable to download webpage: HTTP Error 429: Too Many Requests (caused by <HTTPError 429: Too Many Requests>)" >&2
    exit 1
    ;;
  *video-rate-limited*)
    echo "WARNING: [youtube] abc: a warning" >&2
    echo "ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser for the authentication" >&2
    exit 1
    ;;
esac

echo "ERROR: Unsupported URL: $url" >&2
exit 1
`

describe('Test channel synchronizations with a rate limit', function () {
  let server: PeerTubeServer
  let sqlCommand: SQLCommand
  let fakeYoutubeDLDir: string

  async function createSyncAndImport (externalChannelUrl: string) {
    const { videoChannelSync } = await server.channelSyncs.create({
      attributes: {
        externalChannelUrl,
        videoChannelId: server.store.channel.id
      }
    })

    await server.channels.importVideos({
      channelName: server.store.channel.name,
      externalChannelUrl,
      videoChannelSyncId: videoChannelSync.id
    })

    await waitJobs([ server ])

    return videoChannelSync.id
  }

  async function getSync (id: number) {
    const { data } = await server.channelSyncs.listByAccount({ accountName: 'root' })

    return data.find(s => s.id === id)
  }

  async function getFullSyncCutoffAt (id: number) {
    const [ row ] = await sqlCommand.selectQuery<{ fullSyncCutoffAt: Date }>(
      `SELECT "fullSyncCutoffAt" FROM "videoChannelSync" WHERE "id" = :id`,
      { id }
    )

    return row.fullSyncCutoffAt
  }

  before(async function () {
    this.timeout(120_000)

    fakeYoutubeDLDir = await mkdtemp(join(tmpdir(), 'peertube-fake-youtube-dl-'))
    const fakeYoutubeDLPath = join(fakeYoutubeDLDir, 'fake-youtube-dl.sh')
    await writeFile(fakeYoutubeDLPath, fakeYoutubeDL, { mode: 0o755 })

    server = await createSingleServer(1, {
      import: {
        videos: {
          http: {
            youtube_dl_release: {
              python_path: fakeYoutubeDLPath
            }
          }
        }
      }
    })

    // Prevent PeerTube from downloading the real binary: it is ignored by our fake script
    await ensureDir(server.getDirectoryPath('bin'))
    await writeFile(join(server.getDirectoryPath('bin'), 'yt-dlp'), '')

    await setAccessTokensToServers([ server ])
    await setDefaultVideoChannel([ server ])

    await server.config.enableChannelSync()

    sqlCommand = new SQLCommand(server)
  })

  describe('Video import', function () {
    it('Should display the youtube-dl error', async function () {
      const body = await server.videoImports.importVideo({
        attributes: { targetUrl: 'https://example.com/unsupported' },
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      }) as unknown as { detail: string }

      expect(body.detail).to.equal(
        'Cannot get info from https://example.com/unsupported (ERROR: Unsupported URL: https://example.com/unsupported)'
      )
    })

    it('Should display a rate limit error', async function () {
      const body = await server.videoImports.importVideo({
        attributes: { targetUrl: 'https://example.com/video-rate-limited' },
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      }) as unknown as { detail: string }

      expect(body.detail).to.equal(
        'https://example.com/video-rate-limited refuses requests from this PeerTube instance for now (rate limited). ' +
          'Please try again later.'
      )
    })
    it('Should display a rate limit error on HTTP 429', async function () {
      const body = await server.videoImports.importVideo({
        attributes: { targetUrl: 'https://example.com/video-too-many-requests' },
        expectedStatus: HttpStatusCode.BAD_REQUEST_400
      }) as unknown as { detail: string }

      expect(body.detail).to.equal(
        'https://example.com/video-too-many-requests refuses requests from this PeerTube instance for now (rate limited). ' +
          'Please try again later.'
      )
    })
  })

  describe('Channel synchronization', function () {
    let listSyncId: number
    let videoSyncId: number

    it('Should set the rate limited state when the platform refuses to list the videos', async function () {
      this.timeout(60_000)

      listSyncId = await createSyncAndImport('https://example.com/list-rate-limited')

      const sync = await getSync(listSyncId)
      expect(sync.state.id).to.equal(StreamSyncState.RATE_LIMITED)
      expect(sync.state.label).to.equal('Rate limited, will retry')

      // The next synchronization must import all the videos
      expect(new Date(await getFullSyncCutoffAt(listSyncId)).getTime()).to.equal(0)
    })

    it('Should set the rate limited state when the platform refuses to give video info', async function () {
      this.timeout(60_000)

      videoSyncId = await createSyncAndImport('https://example.com/channel')

      const sync = await getSync(videoSyncId)
      expect(sync.state.id).to.equal(StreamSyncState.RATE_LIMITED)

      expect(new Date(await getFullSyncCutoffAt(videoSyncId)).getTime()).to.equal(0)

      const { total } = await server.videoImports.listMyVideoImports({ videoChannelSyncId: videoSyncId })
      expect(total).to.equal(0)
    })

    it('Should set the rate limited state on HTTP 429', async function () {
      this.timeout(60_000)

      const id = await createSyncAndImport('https://example.com/list-too-many-requests')

      const sync = await getSync(id)
      expect(sync.state.id).to.equal(StreamSyncState.RATE_LIMITED)

      await server.channelSyncs.delete({ channelSyncId: id })
    })

    it('Should continue the synchronization on the next run', async function () {
      this.timeout(60_000)

      await server.debug.sendCommand({ body: { command: 'process-video-channel-sync-latest' } })
      await waitJobs([ server ])

      for (const id of [ listSyncId, videoSyncId ]) {
        const sync = await getSync(id)
        expect(sync.state.id).to.equal(StreamSyncState.RATE_LIMITED)

        expect(new Date(await getFullSyncCutoffAt(id)).getTime()).to.equal(0)
      }
    })
  })

  after(async function () {
    await sqlCommand?.cleanup()
    await cleanupTests([ server ])

    if (fakeYoutubeDLDir) await remove(fakeYoutubeDLDir)
  })
})
