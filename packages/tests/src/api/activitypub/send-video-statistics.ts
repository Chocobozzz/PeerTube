import { wait } from '@peertube/peertube-core-utils'
import { InteractionCounterObject, JobType, VideoStatisticsItemObject } from '@peertube/peertube-models'
import {
  cleanupTests,
  createSingleServer,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

// Server 1 is the origin instance of the videos, server 2 and server 3 are followers
// Server 3 does not send video statistics, but dedicated View activities
describe('Test sending ActivityPub video statistics', function () {
  const batchDelay = 2000
  const env = {
    EXPERIMENTAL_SEND_VIDEO_STATISTICS: 'true',
    PEERTUBE_TEST_CONSTANTS_ACTIVITY_PUB_BATCH_DELAY: batchDelay + ''
  }

  // Totals are only federated when we ask for it
  const config = { views: { videos: { local_buffer_update_interval: '1 hour' } } }

  let servers: PeerTubeServer[]

  const videoUUIDs: string[] = []
  const videoFileIds: number[] = []

  let lastIP = 1

  type Delivery = { to: string, body: any }

  // Requests sent to other servers by jobs created by fn
  async function getNewDeliveries (server: PeerTubeServer, fn: () => Promise<any>) {
    const before = await listDeliveries(server)

    await fn()

    return (await listDeliveries(server)).slice(before.length)
  }

  async function listDeliveries (server: PeerTubeServer): Promise<Delivery[]> {
    const deliveries: (Delivery & { createdAt: string })[] = []

    for (
      const jobType of [
        'activitypub-http-broadcast',
        'activitypub-http-broadcast-parallel',
        'activitypub-http-unicast'
      ] satisfies JobType[]
    ) {
      const { data } = await server.jobs.list({ jobType, state: 'completed', count: 100, sort: 'createdAt' })

      for (const job of data) {
        // Watched sections of a viewer are still sent to the origin instance in a dedicated activity
        if (job.data.body.object?.type === 'WatchAction') continue

        for (const to of job.data.uris ?? [ job.data.uri ]) {
          deliveries.push({ to, body: job.data.body, createdAt: job.createdAt.toString() })
        }
      }
    }

    return deliveries.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
  }

  // Only keep the counters without viewers, that depend on the time
  function getInteractions (deliveries: Delivery[], to: PeerTubeServer) {
    const items: VideoStatisticsItemObject[] = deliveries.filter(d => d.to === to.url + '/inbox')
      .flatMap(d => d.body.object.items)

    const result: { index: number, type: InteractionCounterObject['interactionType'], count: number, isPeriod: boolean }[] = []

    for (const item of items) {
      for (const counter of item.interactionStatistic) {
        if (counter.expires) continue

        result.push({
          index: videoUUIDs.findIndex(uuid => item.id === servers[0].url + '/videos/watch/' + uuid),
          type: counter.interactionType,
          count: counter.userInteractionCount,
          isPeriod: !!counter.startTime && !!counter.endTime
        })
      }
    }

    return result
  }

  function expectOnlyStatistics (deliveries: Delivery[], server: PeerTubeServer) {
    expect(deliveries).to.not.have.lengthOf(0)

    for (const { body } of deliveries) {
      expect(body.type).to.equal('Update')
      expect(body.actor).to.equal(server.url + '/accounts/peertube')
      expect(body.id.startsWith(body.actor)).to.equal(true)
      expect(body['@context']).to.be.an('array')

      expect(body.object.type).to.equal('Collection')
      expect(body.object.totalItems).to.equal(body.object.items.length)
    }
  }

  async function view (server: PeerTubeServer, index: number) {
    await server.views.simulateView({ id: videoUUIDs[index], xForwardedFor: `0.0.0.${lastIP++},127.0.0.1` })
  }

  async function download (server: PeerTubeServer, index: number) {
    await server.videos.generateDownload({
      videoId: videoUUIDs[index],
      videoFileIds: [ videoFileIds[index] ],
      xForwardedFor: `0.0.0.${lastIP++},127.0.0.1`
    })
  }

  // Interactions of a remote instance are sent to the origin instance, that then sends them to its followers
  async function waitBatches () {
    for (let i = 0; i < 2; i++) {
      await wait(batchDelay + 500)
      await waitJobs(servers)
    }
  }

  before(async function () {
    this.timeout(120000)

    servers = await Promise.all([
      createSingleServer(1, config, { env }),
      createSingleServer(2, config, { env }),
      createSingleServer(3, config, { env: { ...env, EXPERIMENTAL_SEND_VIDEO_STATISTICS: 'false' } })
    ])

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    await servers[1].follows.follow({ hosts: [ servers[0].url ] })
    await servers[2].follows.follow({ hosts: [ servers[0].url ] })
    await waitJobs(servers)

    for (const name of [ 'video 1', 'video 2' ]) {
      const { uuid } = await servers[0].videos.quickUpload({ name })
      videoUUIDs.push(uuid)
    }

    await waitJobs(servers)

    for (const id of videoUUIDs) {
      const video = await servers[0].videos.get({ id })
      videoFileIds.push(video.files[0].id)
    }
  })

  it('Should send the statistics of several videos in a single activity, even when the server stops', async function () {
    this.timeout(60000)

    const deliveries = await getNewDeliveries(servers[0], async () => {
      await download(servers[0], 0)
      await download(servers[0], 0)
      await download(servers[0], 1)

      await servers[0].kill()
      await servers[0].run(config, { env })

      await servers[0].debug.sendCommand({ body: { command: 'process-video-stats-buffer' } })
      await waitJobs(servers)
    })

    expectOnlyStatistics(deliveries, servers[0])

    for (const server of [ servers[1], servers[2] ]) {
      // New downloads, and then totals
      expect(deliveries.filter(d => d.to === server.url + '/inbox')).to.have.lengthOf(2)

      expect(getInteractions(deliveries, server)).to.have.deep.members([
        { index: 0, type: 'DownloadAction', count: 2, isPeriod: true },
        { index: 1, type: 'DownloadAction', count: 1, isPeriod: true },

        { index: 0, type: 'WatchAction', count: 0, isPeriod: false },
        { index: 0, type: 'DownloadAction', count: 2, isPeriod: false },
        { index: 1, type: 'WatchAction', count: 0, isPeriod: false },
        { index: 1, type: 'DownloadAction', count: 1, isPeriod: false }
      ])
    }
  })

  it('Should report views to the origin instance, that sends them to its other followers', async function () {
    this.timeout(60000)

    let deliveriesOfOrigin: Delivery[]

    const deliveriesOfFollower = await getNewDeliveries(servers[1], async () => {
      deliveriesOfOrigin = await getNewDeliveries(servers[0], async () => {
        await view(servers[0], 0)
        await view(servers[1], 0)
        await view(servers[1], 0)
        await view(servers[2], 0)

        await waitBatches()
      })
    })

    // The View of server 3 is not forwarded
    expectOnlyStatistics(deliveriesOfOrigin, servers[0])
    expectOnlyStatistics(deliveriesOfFollower, servers[1])

    const sumViews = (deliveries: Delivery[], to: PeerTubeServer) => {
      return getInteractions(deliveries, to)
        .filter(i => i.index === 0 && i.type === 'WatchAction' && i.isPeriod)
        .reduce((acc, i) => acc + i.count, 0)
    }

    expect(sumViews(deliveriesOfFollower, servers[0])).to.equal(2)
    expect(sumViews(deliveriesOfFollower, servers[2])).to.equal(0)

    // Followers already counted their own views
    expect(sumViews(deliveriesOfOrigin, servers[1])).to.equal(2)
    expect(sumViews(deliveriesOfOrigin, servers[2])).to.equal(3)
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
