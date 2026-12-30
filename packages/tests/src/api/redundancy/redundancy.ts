import { wait } from '@peertube/peertube-core-utils'
import { VideoDetails } from '@peertube/peertube-models'
import { cleanupTests, PeerTubeServer, waitJobs } from '@peertube/peertube-server-commands'
import {
  check0PlaylistRedundancies,
  check1PlaylistRedundancies,
  checkStatsWith1Redundancy,
  checkStatsWithoutRedundancy,
  createRedundancyServers,
  disableRedundancyOnServer1,
  enableRedundancyOnServer1,
  prepareRedundancyServers
} from '@tests/shared/redundancy.js'
import { checkVideoFilesWereRemoved, saveVideoInServers } from '@tests/shared/videos.js'

describe('Test videos redundancy strategies', function () {
  let servers: PeerTubeServer[] = []
  let video1Server2: VideoDetails

  describe('With most-views strategy', function () {
    const strategy = 'most-views'

    before(async function () {
      this.timeout(240000)

      servers = await createRedundancyServers(strategy)
      video1Server2 = await prepareRedundancyServers(servers)
    })

    it('Should not have redundancy', async function () {
      await check0PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWithoutRedundancy(servers[0], strategy)
    })

    it('Should enable redundancy on server 1', function () {
      return enableRedundancyOnServer1(servers)
    })

    it('Should have redundancy on the first video', async function () {
      this.timeout(80000)

      await waitJobs(servers)
      await servers[0].servers.waitUntilLog('Duplicated playlist ', 1)
      await waitJobs(servers)

      await check1PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWith1Redundancy(servers[0], strategy)
    })

    it('Should undo redundancy on server 1 and remove duplicated videos', async function () {
      this.timeout(80000)

      await disableRedundancyOnServer1(servers)

      await waitJobs(servers)
      await wait(5000)

      await check0PlaylistRedundancies(servers, video1Server2.uuid)

      await checkVideoFilesWereRemoved({ server: servers[0], video: video1Server2, onlyVideoFiles: true })
    })

    after(async function () {
      return cleanupTests(servers)
    })
  })

  describe('With trending strategy', function () {
    const strategy = 'trending'

    before(async function () {
      this.timeout(240000)

      servers = await createRedundancyServers(strategy)
      video1Server2 = await prepareRedundancyServers(servers)
    })

    it('Should not have redundancy on the first video', async function () {
      await check0PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWithoutRedundancy(servers[0], strategy)
    })

    it('Should enable redundancy on server 1', function () {
      return enableRedundancyOnServer1(servers)
    })

    it('Should have redundancy on the first video', async function () {
      this.timeout(80000)

      await waitJobs(servers)
      await servers[0].servers.waitUntilLog('Duplicated playlist ', 1)
      await waitJobs(servers)

      await check1PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWith1Redundancy(servers[0], strategy)
    })

    it('Should unfollow server 3 and keep duplicated videos', async function () {
      this.timeout(80000)

      await servers[0].follows.unfollow({ target: servers[2] })

      await waitJobs(servers)
      await wait(5000)

      await check1PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWith1Redundancy(servers[0], strategy)
    })

    it('Should unfollow server 2 and remove duplicated videos', async function () {
      this.timeout(80000)

      await servers[0].follows.unfollow({ target: servers[1] })

      await waitJobs(servers)
      await wait(5000)

      await check0PlaylistRedundancies(servers, video1Server2.uuid)

      await checkVideoFilesWereRemoved({ server: servers[0], video: video1Server2, onlyVideoFiles: true })
    })

    after(async function () {
      await cleanupTests(servers)
    })
  })

  describe('With recently added strategy', function () {
    const strategy = 'recently-added'

    before(async function () {
      this.timeout(240000)

      servers = await createRedundancyServers(strategy, { min_views: 3 })
      video1Server2 = await prepareRedundancyServers(servers)
    })

    it('Should not have redundancy on the first video', async function () {
      await check0PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWithoutRedundancy(servers[0], strategy)
    })

    it('Should enable redundancy on server 1', function () {
      return enableRedundancyOnServer1(servers)
    })

    it('Should still not have redundancy on the first video', async function () {
      this.timeout(80000)

      await waitJobs(servers)
      await wait(15000)
      await waitJobs(servers)

      await check0PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWithoutRedundancy(servers[0], strategy)
    })

    it('Should view 2 times the first video to have > min_views config', async function () {
      this.timeout(80000)

      await servers[0].views.simulateView({ id: video1Server2.uuid })
      await servers[2].views.simulateView({ id: video1Server2.uuid })
    })

    it('Should now have redundancy on the first video', async function () {
      this.timeout(80000)

      await waitJobs(servers)
      await servers[0].servers.waitUntilLog('Duplicated playlist ', 1)
      await waitJobs(servers)

      await check1PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWith1Redundancy(servers[0], strategy)
    })

    it('Should remove the video and the redundancy files', async function () {
      this.timeout(20000)

      await saveVideoInServers(servers, video1Server2.uuid)
      await servers[1].videos.remove({ id: video1Server2.uuid })

      await waitJobs(servers)

      for (const server of servers) {
        await checkVideoFilesWereRemoved({ server, video: server.store.videoDetails })
      }
    })

    after(async function () {
      await cleanupTests(servers)
    })
  })

  describe('With only HLS files', function () {
    const strategy = 'recently-added'

    before(async function () {
      this.timeout(240000)

      servers = await createRedundancyServers(strategy, { min_views: 3 }, { withWebVideo: false })
      video1Server2 = await prepareRedundancyServers(servers)
    })

    it('Should have 0 playlist redundancy on the first video', async function () {
      await check0PlaylistRedundancies(servers, video1Server2.uuid)
    })

    it('Should enable redundancy on server 1', function () {
      return enableRedundancyOnServer1(servers)
    })

    it('Should still have 0 redundancy on the first video', async function () {
      this.timeout(80000)

      await waitJobs(servers)
      await wait(15000)
      await waitJobs(servers)

      await check0PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWithoutRedundancy(servers[0], strategy)
    })

    it('Should have 1 redundancy on the first video', async function () {
      this.timeout(160000)

      await servers[0].views.simulateView({ id: video1Server2.uuid })
      await servers[2].views.simulateView({ id: video1Server2.uuid })

      await waitJobs(servers)
      await servers[0].servers.waitUntilLog('Duplicated playlist ', 1)
      await waitJobs(servers)

      await check1PlaylistRedundancies(servers, video1Server2.uuid)
      await checkStatsWith1Redundancy(servers[0], strategy)
    })

    it('Should remove the video and the redundancy files', async function () {
      this.timeout(20000)

      await saveVideoInServers(servers, video1Server2.uuid)
      await servers[1].videos.remove({ id: video1Server2.uuid })

      await waitJobs(servers)

      for (const server of servers) {
        await checkVideoFilesWereRemoved({ server, video: server.store.videoDetails })
      }
    })

    after(async function () {
      await cleanupTests(servers)
    })
  })
})
