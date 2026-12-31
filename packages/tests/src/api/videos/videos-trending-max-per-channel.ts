/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { Video } from '@peertube/peertube-models'
import {
  cleanupTests,
  createSingleServer,
  killallServers,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test max videos per channel in trending lists', function () {
  let server: PeerTubeServer

  const config = { trending: { videos: { max_videos_per_channel: 2 } } }

  function getNames (videos: Video[]) {
    return videos.map(v => v.name).sort()
  }

  function countByChannel (videos: Video[]) {
    const result: Record<string, number> = {}

    for (const v of videos) {
      result[v.channel.name] = (result[v.channel.name] ?? 0) + 1
    }

    return result
  }

  before(async function () {
    this.timeout(120000)

    server = await createSingleServer(1, config)
    await setAccessTokensToServers([ server ])
    await setDefaultVideoChannel([ server ])

    const { id: secondChannelId } = await server.channels.create({ attributes: { name: 'second_channel' } })

    // Hot score favours recent videos: "a 3" and "a 4" are the hottest videos of the main channel
    for (const name of [ 'a 1', 'a 2', 'a 3', 'a 4' ]) {
      await server.videos.quickUpload({ name, channelId: server.store.channel.id })
    }

    await server.videos.quickUpload({ name: 'b 1', channelId: secondChannelId })
  })

  it('Should limit the number of videos per channel with the hot sort', async function () {
    const { total, data } = await server.videos.list({ sort: '-hot', count: 10 })

    expect(total).to.equal(3)
    expect(getNames(data)).to.deep.equal([ 'a 3', 'a 4', 'b 1' ])
  })

  it('Should limit the number of videos per channel with the best sort', async function () {
    const { total, data } = await server.videos.list({ sort: '-best', count: 10, token: server.accessToken })

    expect(total).to.equal(3)
    expect(getNames(data)).to.deep.equal([ 'a 3', 'a 4', 'b 1' ])
  })

  it('Should limit the number of videos per channel with the trending sort', async function () {
    const { total, data } = await server.videos.list({ sort: '-trending', count: 10 })

    expect(total).to.equal(3)
    expect(countByChannel(data)).to.deep.equal({ [server.store.channel.name]: 2, second_channel: 1 })
  })

  it('Should paginate consistently', async function () {
    const { total: total1, data: page1 } = await server.videos.list({ sort: '-hot', start: 0, count: 2 })
    const { total: total2, data: page2 } = await server.videos.list({ sort: '-hot', start: 2, count: 2 })

    expect(total1).to.equal(3)
    expect(total2).to.equal(3)

    expect(page1).to.have.lengthOf(2)
    expect(page2).to.have.lengthOf(1)

    expect(getNames([ ...page1, ...page2 ])).to.deep.equal([ 'a 3', 'a 4', 'b 1' ])
  })

  it('Should not limit other sorts', async function () {
    for (const sort of [ '-likes', '-publishedAt', '-views' ]) {
      const { total, data } = await server.videos.list({ sort, count: 10 })

      expect(total).to.equal(5)
      expect(data).to.have.lengthOf(5)
    }
  })

  it('Should not limit the videos of a channel', async function () {
    const { total, data } = await server.videos.listByChannel({ handle: server.store.channel.name, sort: '-hot', count: 10 })

    expect(total).to.equal(4)
    expect(getNames(data)).to.deep.equal([ 'a 1', 'a 2', 'a 3', 'a 4' ])
  })

  it('Should not limit the videos of an account', async function () {
    const { total } = await server.videos.listByAccount({ handle: 'root', sort: '-trending', count: 10 })

    expect(total).to.equal(5)
  })

  it('Should not limit trending lists when the limit is disabled', async function () {
    this.timeout(60000)

    await killallServers([ server ])
    await server.run({ trending: { videos: { max_videos_per_channel: 0 } } })

    for (const sort of [ '-hot', '-trending' ]) {
      const { total, data } = await server.videos.list({ sort, count: 10 })

      expect(total).to.equal(5)
      expect(data).to.have.lengthOf(5)
    }
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
