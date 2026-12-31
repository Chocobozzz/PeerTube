/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { VideoDetails, VideoPrivacy, VideoResolution } from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import { cleanupTests, killallServers, PeerTubeServer, waitJobs } from '@peertube/peertube-server-commands'
import {
  check0PlaylistRedundancies,
  check1PlaylistRedundancies,
  checkStatsWith1Redundancy,
  checkStatsWithoutRedundancy,
  createRedundancyServers,
  enableRedundancyOnServer1,
  prepareRedundancyServers
} from '@tests/shared/redundancy.js'
import { checkVideoFilesWereRemoved } from '@tests/shared/videos.js'
import { expect } from 'chai'
import { ensureDir, pathExists, remove } from 'fs-extra/esm'
import { readdir, utimes, writeFile } from 'fs/promises'
import { basename, join } from 'path'

describe('Test videos redundancy lifecycle', function () {
  let servers: PeerTubeServer[] = []
  let video1Server2: VideoDetails

  describe('With manual strategy', function () {
    before(async function () {
      this.timeout(240000)

      servers = await createRedundancyServers(null)
      video1Server2 = await prepareRedundancyServers(servers)
    })

    it('Should not have redundancy on the first video', async function () {
      await check0PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWithoutRedundancy(servers[0], 'manual')
    })

    it('Should create a redundancy on first video', async function () {
      await servers[0].redundancy.addVideo({ videoId: video1Server2.id })
    })

    it('Should now have redundancy on the first video', async function () {
      this.timeout(80000)

      await waitJobs(servers)
      await servers[0].servers.waitUntilLog('Duplicated playlist ', 1)
      await waitJobs(servers)

      await check1PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWith1Redundancy(servers[0], 'manual')
    })

    it('Should remove orphan redundancy directories', async function () {
      this.timeout(60000)

      const createDirectory = async (mtime: Date) => {
        const directory = join(servers[0].getDirectoryPath('redundancy/hls'), buildUUID())

        await ensureDir(directory)
        await writeFile(join(directory, 'master.m3u8'), '#EXTM3U')
        await utimes(directory, mtime, mtime)

        return directory
      }

      const oldOrphan = await createDirectory(new Date(Date.now() - 1000 * 3600 * 24 * 7))
      // May be a redundancy in creation
      const recentOrphan = await createDirectory(new Date())

      // Wait for the redundancy scheduler
      await wait(15000)

      expect(await pathExists(oldOrphan)).to.be.false
      expect(await pathExists(recentOrphan)).to.be.true

      await check1PlaylistRedundancies(servers, video1Server2.uuid)

      await remove(recentOrphan)
    })

    it('Should manually remove redundancies on server 1 and remove duplicated videos', async function () {
      this.timeout(80000)

      const body = await servers[0].redundancy.listVideos({ target: 'remote-videos' })

      const videos = body.data
      expect(videos).to.have.lengthOf(1)

      const video = videos[0]

      for (const r of video.redundancies.streamingPlaylists) {
        await servers[0].redundancy.removeVideo({ redundancyId: r.id })
      }

      await waitJobs(servers)
      await wait(5000)

      await check0PlaylistRedundancies(servers, video1Server2.uuid)

      await checkVideoFilesWereRemoved({ server: servers[0], video: video1Server2, onlyVideoFiles: true })
    })

    after(async function () {
      await cleanupTests(servers)
    })
  })

  describe('With split audio and video', function () {
    before(async function () {
      this.timeout(240000)

      servers = await createRedundancyServers(null, {}, { withWebVideo: false, splitAudioAndVideo: true })
      video1Server2 = await prepareRedundancyServers(servers)
    })

    it('Should have an audio only file', async function () {
      const video = await servers[1].videos.get({ id: video1Server2.uuid })

      expect(video.streamingPlaylists[0].files.map(f => f.resolution.id)).to.include(VideoResolution.H_NOVIDEO)
    })

    it('Should create a redundancy including the audio files', async function () {
      this.timeout(80000)

      await servers[0].redundancy.addVideo({ videoId: video1Server2.id })

      await waitJobs(servers)
      await servers[0].servers.waitUntilLog('Duplicated playlist ', 1)
      await waitJobs(servers)

      await check1PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWith1Redundancy(servers[0], 'manual', 5)
    })

    it('Should remove the outdated redundancy when the origin adds an audio track', async function () {
      this.timeout(80000)

      await servers[1].audioTracks.add({ videoId: video1Server2.uuid, language: 'fr', fixture: 'sample.ogg' })
      await waitJobs(servers)

      await check0PlaylistRedundancies(servers, video1Server2.uuid)
    })

    it('Should create a redundancy including the additional audio tracks', async function () {
      this.timeout(80000)

      const { data: [ audioTrack ] } = await servers[0].audioTracks.list({ videoId: video1Server2.uuid })

      await servers[0].redundancy.addVideo({ videoId: video1Server2.id })

      await waitJobs(servers)
      await servers[0].servers.waitUntilLog('Duplicated playlist ', 2)
      await waitJobs(servers)

      await check1PlaylistRedundancies(servers, video1Server2.uuid)

      const files = await readdir(join(servers[0].getDirectoryPath('redundancy/hls'), video1Server2.uuid))
      expect(files).to.include(basename(audioTrack.fileUrl))

      const { videosRedundancy } = await servers[0].stats.get()
      const { streamingPlaylists } = await servers[0].videos.get({ id: video1Server2.uuid })
      const totalVideoFiles = streamingPlaylists[0].files.reduce((p, f) => p + f.size, 0)

      expect(videosRedundancy[0].totalUsed).to.equal(totalVideoFiles + audioTrack.size)

      const { data } = await servers[0].redundancy.listVideos({ target: 'remote-videos' })
      const { redundancies } = data.find(v => v.uuid === video1Server2.uuid)
      expect(redundancies.streamingPlaylists[0].size).to.equal(totalVideoFiles + audioTrack.size)
    })

    after(async function () {
      await cleanupTests(servers)
    })
  })

  describe('Test expiration', function () {
    const strategy = 'recently-added'

    before(async function () {
      this.timeout(240000)

      servers = await createRedundancyServers(strategy, { min_lifetime: '7 seconds', min_views: 0 })
      video1Server2 = await prepareRedundancyServers(servers)

      await enableRedundancyOnServer1(servers)
    })

    it('Should still have redundancy after 10 seconds', async function () {
      this.timeout(80000)

      await wait(10000)

      try {
        await check1PlaylistRedundancies(servers, video1Server2.uuid)
      } catch {
        // Maybe a server deleted a redundancy in the scheduler
        await wait(2000)

        await check1PlaylistRedundancies(servers, video1Server2.uuid)
      }
    })

    it('Should stop server 1 and expire video redundancy', async function () {
      this.timeout(80000)

      await killallServers([ servers[0] ])

      await wait(15000)

      await check0PlaylistRedundancies([ servers[1], servers[2] ], video1Server2.uuid)
    })

    after(async function () {
      await cleanupTests(servers)
    })
  })

  describe('Test file replacement', function () {
    let video2Server2UUID: string
    const strategy = 'recently-added'

    before(async function () {
      this.timeout(240000)

      servers = await createRedundancyServers(strategy, { min_lifetime: '7 seconds', min_views: 0 })
      video1Server2 = await prepareRedundancyServers(servers)

      await enableRedundancyOnServer1(servers)

      await waitJobs(servers)
      await servers[0].servers.waitUntilLog('Duplicated playlist ', 1)
      await waitJobs(servers)

      await check1PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWith1Redundancy(servers[0], strategy)

      const { uuid } = await servers[1].videos.upload({ attributes: { name: 'video 2 server 2', privacy: VideoPrivacy.PRIVATE } })
      video2Server2UUID = uuid

      // Wait transcoding before federation
      await waitJobs(servers)

      await servers[1].videos.update({ id: video2Server2UUID, attributes: { privacy: VideoPrivacy.PUBLIC } })
    })

    it('Should replace first video redundancy by video 2', async function () {
      this.timeout(240000)

      await waitJobs(servers)

      let checked = false

      while (checked === false) {
        await wait(1000)

        try {
          await check0PlaylistRedundancies(servers, video1Server2.uuid)

          await check1PlaylistRedundancies(servers, video2Server2UUID)

          checked = true
        } catch {
          checked = false
        }
      }
    })

    it('Should disable strategy and remove redundancies', async function () {
      this.timeout(80000)

      await waitJobs(servers)

      await killallServers([ servers[0] ])
      await servers[0].run({
        redundancy: {
          videos: {
            check_interval: '1 second',
            strategies: []
          }
        }
      })

      await waitJobs(servers)

      await checkVideoFilesWereRemoved({ server: servers[0], video: video1Server2, onlyVideoFiles: true })
    })

    after(async function () {
      await cleanupTests(servers)
    })
  })
})
