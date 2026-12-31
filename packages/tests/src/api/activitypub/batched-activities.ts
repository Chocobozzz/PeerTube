import { Job, JobType } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test ActivityPub batched activities', function () {
  // Waiting activities are sent when the server stops
  const env = { PEERTUBE_TEST_CONSTANTS_ACTIVITY_PUB_BATCH_DELAY: '60000' }

  // Counters are only federated when we ask for it
  const config = { views: { videos: { local_buffer_update_interval: '1 hour' } } }

  let servers: PeerTubeServer[]

  const videoUUIDs: string[] = []
  const videoFileIds: number[] = []

  let lastIP = 1

  // Bodies sent to server 2 by jobs created by fn
  async function getNewDeliveries (type: JobType, fn: () => Promise<any>) {
    const before = await listDeliveries(type)

    await fn()

    return (await listDeliveries(type)).slice(before.length)
  }

  async function listDeliveries (type: JobType) {
    const { data } = await servers[0].jobs.list({ jobType: type, state: 'completed', count: 100, sort: 'createdAt' })

    return data.filter((j: Job) => j.data.uris.includes(servers[1].url + '/inbox'))
      .map(j => j.data.body)
  }

  // Each download is counted
  async function downloadVideo (index: number) {
    await servers[0].videos.generateDownload({
      videoId: videoUUIDs[index],
      videoFileIds: [ videoFileIds[index] ],
      xForwardedFor: `0.0.0.${lastIP++},127.0.0.1`
    })
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2, config, { env })

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    await servers[1].follows.follow({ hosts: [ servers[0].url ] })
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

  it('Should send several downloads in a single collection, even when the server stops', async function () {
    this.timeout(60000)

    const deliveries = await getNewDeliveries('activitypub-http-broadcast-parallel', async () => {
      await downloadVideo(0)
      await downloadVideo(1)
      await downloadVideo(1)

      await servers[0].kill()
      await servers[0].run(config, { env })
      await waitJobs(servers)
    })

    expect(deliveries).to.have.lengthOf(1)
    expect(deliveries[0].type).to.equal('Collection')
    expect(deliveries[0]['@context']).to.be.an('array')
    // Required by old PeerTube versions
    expect(deliveries[0].actor).to.equal(servers[0].url + '/accounts/peertube')
    expect(deliveries[0].totalItems).to.equal('3')

    expect(deliveries[0].items.map((i: any) => i.type)).to.deep.equal([ 'Download', 'Download', 'Download' ])
    expect(deliveries[0].items.map((i: any) => i.object)).to.deep.equal(
      [ 0, 1, 1 ].map(i => `${servers[0].url}/videos/watch/${videoUUIDs[i]}`)
    )

    const stats = await servers[1].stats.get()
    expect(stats.totalActivityPubDownloadMessagesSuccesses).to.equal(3)
    expect(stats.totalActivityPubDownloadMessagesErrors).to.equal(0)
  })

  it('Should update counters of several videos in a single request, without resetting other attributes', async function () {
    this.timeout(60000)

    await servers[0].videos.rate({ id: videoUUIDs[0], rating: 'like' })
    await servers[0].chapters.update({ videoId: videoUUIDs[0], chapters: [ { title: 'chapter 1', timecode: 0 } ] })
    await servers[0].playerSettings.updateForVideo({ videoId: videoUUIDs[0], theme: 'lucide' })
    await waitJobs(servers)

    const deliveries = await getNewDeliveries('activitypub-http-broadcast', async () => {
      await servers[0].debug.sendCommand({ body: { command: 'process-video-stats-buffer' } })
      await waitJobs(servers)
    })

    expect(deliveries).to.have.lengthOf(1)
    expect(deliveries[0].type).to.equal('Collection')
    expect(deliveries[0].actor).to.equal(servers[0].url + '/accounts/root')
    expect(deliveries[0].items).to.have.lengthOf(2)

    for (const update of deliveries[0].items) {
      expect(update.type).to.equal('Update')
      // Not the server actor, or Mastodon would create a post of this actor
      expect(update.actor).to.equal(servers[0].url + '/accounts/root')
      expect(update.object).to.not.have.any.keys('likes', 'dislikes', 'hasParts', 'playerSettings')
    }

    for (const server of servers) {
      const video = await server.videos.get({ id: videoUUIDs[0] })
      expect(video.downloads).to.equal(1)
      expect(video.likes).to.equal(1)

      const video2 = await server.videos.get({ id: videoUUIDs[1] })
      expect(video2.downloads).to.equal(2)

      const { chapters } = await server.chapters.list({ videoId: videoUUIDs[0] })
      expect(chapters.map(c => c.title)).to.deep.equal([ 'chapter 1' ])

      const { theme } = await server.playerSettings.getForVideo({ videoId: videoUUIDs[0] })
      expect(theme).to.equal('lucide')
    }
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
