import {
  PeerTubeServer,
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  killallServers,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test ActivityPub bad inboxes', function () {
  let servers: PeerTubeServer[]

  let videoServer1: string
  let videoServer2: string

  async function countFailedUnicastsToServer3 () {
    const { data } = await servers[0].jobs.listFailed({})

    return data.filter(j => j.type === 'activitypub-http-unicast' && j.data.uri === servers[2].url + '/inbox').length
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(3)

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    await doubleFollow(servers[0], servers[1])
    await servers[2].follows.follow({ hosts: [ servers[0].url ] })

    videoServer1 = (await servers[0].videos.quickUpload({ name: 'video server 1' })).uuid
    videoServer2 = (await servers[1].videos.quickUpload({ name: 'video server 2' })).uuid

    await waitJobs(servers)
  })

  it('Should use a broadcast job for an inbox that is not known to be down', async function () {
    this.timeout(60000)

    await killallServers([ servers[2] ])

    await servers[0].comments.createThread({ videoId: videoServer1, text: 'comment 1' })
    await waitJobs([ servers[0], servers[1] ])

    expect(await countFailedUnicastsToServer3()).to.equal(0)
  })

  it('Should still use a dedicated job for a bad inbox after a successful request to another inbox', async function () {
    this.timeout(60000)

    // Sent to server 2 only
    await servers[0].videos.rate({ id: videoServer2, rating: 'like' })
    await waitJobs([ servers[0], servers[1] ])

    const before = await countFailedUnicastsToServer3()

    await servers[0].comments.createThread({ videoId: videoServer1, text: 'comment 2' })
    await waitJobs([ servers[0], servers[1] ])

    expect(await countFailedUnicastsToServer3()).to.equal(before + 1)
  })

  it('Should use a broadcast job again when the inbox is back', async function () {
    this.timeout(120000)

    await servers[2].run()

    // Dedicated job that succeeds
    await servers[0].comments.createThread({ videoId: videoServer1, text: 'comment 3' })
    await waitJobs(servers)

    const failed = await countFailedUnicastsToServer3()

    await killallServers([ servers[2] ])

    await servers[0].comments.createThread({ videoId: videoServer1, text: 'comment 4' })
    await waitJobs([ servers[0], servers[1] ])

    expect(await countFailedUnicastsToServer3()).to.equal(failed)
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
