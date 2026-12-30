import { wait } from '@peertube/peertube-core-utils'
import {
  ActivityUpdate,
  InteractionCounterObject,
  VideoPrivacy,
  VideoStatisticsItemObject,
  VideoStatisticsObject
} from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import {
  cleanupTests,
  createMultipleServers,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import {
  activityPubContextify,
  buildGlobalHTTPHeaders,
  getAPPublicValue
} from '@peertube/peertube-server/core/helpers/activity-pub-utils.js'
import { buildDigest } from '@peertube/peertube-server/core/helpers/peertube-crypto.js'
import { HTTP_SIGNATURE, REMOTE_DOWNLOADS } from '@peertube/peertube-server/core/initializers/constants.js'
import { fakeContextFilter, makePOSTAPRequest } from '@tests/shared/requests.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { processViewsBuffer } from '@tests/shared/views.js'
import { expect } from 'chai'

// Server 1 receives the counters, server 2 is the origin instance of the remote videos and server 3 is another instance
describe('Test ActivityPub video counters', function () {
  let servers: PeerTubeServer[]
  let sqlCommands: SQLCommand[] = []

  let localUUID: string
  let localPrivateUUID: string

  let remoteUUID: string
  let remoteUUID2: string

  function getVideoUrl (server: PeerTubeServer, uuid: string) {
    return server.url + '/videos/watch/' + uuid
  }

  type Counters = {
    video: string

    views?: any
    downloads?: any

    newViews?: any
    newDownloads?: any

    viewers?: any
  }

  function buildItem (counters: Counters, expires: string): VideoStatisticsItemObject {
    const period = { startTime: new Date(new Date().getTime() - 60_000).toISOString(), endTime: new Date().toISOString() }

    const build = (
      interactionType: InteractionCounterObject['interactionType'],
      userInteractionCount: number,
      dates: Pick<InteractionCounterObject, 'startTime' | 'endTime' | 'expires'> = {}
    ) => {
      if (userInteractionCount === undefined) return []

      return [ { type: 'InteractionCounter' as const, interactionType, userInteractionCount, ...dates } ]
    }

    return {
      type: 'Video',
      id: counters.video,
      interactionStatistic: [
        ...build('WatchAction', counters.views),
        ...build('DownloadAction', counters.downloads),
        ...build('WatchAction', counters.newViews, period),
        ...build('DownloadAction', counters.newDownloads, period),
        ...build('WatchAction', counters.viewers, { expires })
      ]
    }
  }

  async function sendCounters (options: {
    from: PeerTubeServer
    counters?: Counters[]
    items?: any[]
    id?: string
    updatedIn?: number // Seconds
    expiresIn?: number // Seconds
  }) {
    const { from, counters = [], updatedIn = 0, expiresIn = 40 } = options

    const actor = from.url + '/accounts/peertube'
    const now = new Date().getTime()

    const expires = new Date(now + expiresIn * 1000).toISOString()
    const items = options.items ?? counters.map(c => buildItem(c, expires))

    const activity: ActivityUpdate<VideoStatisticsObject> = {
      type: 'Update',
      id: options.id ?? `${actor}/updates/${buildUUID()}`,
      actor,
      to: [ getAPPublicValue() ],
      object: {
        type: 'Collection',
        id: `${actor}/video-statistics`,
        updated: new Date(now + updatedIn * 1000).toISOString(),
        totalItems: items.length,
        items
      }
    }

    const body = await activityPubContextify(activity, 'VideoStatistics', fakeContextFilter())
    const privateKey = await sqlCommands[servers.indexOf(from)].getActorPrivateKey(actor)
    const httpSignature = { keyId: actor, key: privateKey, headers: HTTP_SIGNATURE.HEADERS_TO_SIGN_WITH_PAYLOAD }

    await makePOSTAPRequest(servers[0].url + '/inbox', body, httpSignature, buildGlobalHTTPHeaders(body, buildDigest))
    await waitJobs(servers)
  }

  async function getCounters (uuid: string) {
    const { views, downloads, viewers } = await servers[0].videos.getWithToken({ id: uuid })

    return { views, downloads, viewers }
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(3)

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    sqlCommands = servers.map(s => new SQLCommand(s))

    await servers[0].follows.follow({ hosts: [ servers[1].url ] })
    await waitJobs(servers)

    localUUID = (await servers[0].videos.quickUpload({ name: 'local' })).uuid
    localPrivateUUID = (await servers[0].videos.quickUpload({ name: 'local private', privacy: VideoPrivacy.PRIVATE })).uuid
    remoteUUID = (await servers[1].videos.quickUpload({ name: 'remote' })).uuid
    remoteUUID2 = (await servers[1].videos.quickUpload({ name: 'remote 2' })).uuid

    await waitJobs(servers)

    // Otherwise server 1 may refresh these videos and get the real counters of server 2
    for (const uuid of [ remoteUUID, remoteUUID2 ]) {
      await sqlCommands[0].setVideoField(uuid, 'updatedAt', new Date(new Date().getTime() + 3600 * 1000).toISOString())
    }
  })

  describe('Remote videos', function () {
    it('Should update the counters of many videos', async function () {
      this.timeout(60000)

      const updatedAt = await sqlCommands[0].getVideoField(remoteUUID, 'updatedAt')

      await sendCounters({
        from: servers[1],
        counters: [
          { video: getVideoUrl(servers[1], remoteUUID), views: 1200, downloads: 30, newViews: 12, newDownloads: 2, viewers: 7 },
          { video: getVideoUrl(servers[1], remoteUUID2), views: 5 }
        ]
      })

      expect(await getCounters(remoteUUID)).to.deep.equal({ views: 1200, downloads: 30, viewers: 7 })
      expect(await getCounters(remoteUUID2)).to.deep.equal({ views: 5, downloads: 0, viewers: 0 })

      // The other attributes still have to be refreshed
      expect(await sqlCommands[0].getVideoField(remoteUUID, 'updatedAt')).to.deep.equal(updatedAt)

      // Flushed every 5 seconds in tests
      await wait(6000)
      await waitJobs(servers)

      expect(await sqlCommands[0].countVideoViewsOf(remoteUUID)).to.equal(12)
      expect(await sqlCommands[0].countVideoViewsOf(remoteUUID2)).to.equal(0)
    })

    it('Should ignore older totals', async function () {
      await sendCounters({ from: servers[1], updatedIn: -60, counters: [ { video: getVideoUrl(servers[1], remoteUUID), views: 1100 } ] })
      expect((await getCounters(remoteUUID)).views).to.equal(1200)

      // The clock of the remote instance is wrong
      await sendCounters({ from: servers[1], updatedIn: 7200, counters: [ { video: getVideoUrl(servers[1], remoteUUID), views: 1300 } ] })
      await sendCounters({ from: servers[1], counters: [ { video: getVideoUrl(servers[1], remoteUUID), views: 1301 } ] })
      expect((await getCounters(remoteUUID)).views).to.equal(1301)
    })

    it('Should ignore expired viewers but process the totals', async function () {
      const video = getVideoUrl(servers[1], remoteUUID)

      await sendCounters({ from: servers[1], counters: [ { video, viewers: 4 } ] })
      expect((await getCounters(remoteUUID)).viewers).to.equal(4)

      await sendCounters({ from: servers[1], expiresIn: -60, counters: [ { video, views: 1302, viewers: 500 } ] })

      const { views, viewers } = await getCounters(remoteUUID)
      expect(views).to.equal(1302)
      expect(viewers).to.equal(4)
    })

    it('Should ignore counters that do not come from the origin instance', async function () {
      await sendCounters({
        from: servers[2],
        counters: [ { video: getVideoUrl(servers[1], remoteUUID2), views: 666, downloads: 666, newViews: 666, viewers: 666 } ]
      })

      expect(await getCounters(remoteUUID2)).to.deep.equal({ views: 5, downloads: 0, viewers: 0 })
    })

    it('Should ignore invalid and unknown entries but process the others', async function () {
      const id = getVideoUrl(servers[1], remoteUUID2)
      const type = 'InteractionCounter'
      const views = { type, interactionType: 'WatchAction', userInteractionCount: 10 }

      await sendCounters({
        from: servers[1],
        items: [
          null,
          'invalid',
          { id },
          { interactionStatistic: [ views ] },
          { id: { id }, interactionStatistic: [ views ] },
          { id: getVideoUrl(servers[1], buildUUID()), interactionStatistic: [ views ] },
          {
            id,
            interactionStatistic: [
              null,
              { ...views, type: 'Unknown' },
              { ...views, interactionType: 'LikeAction' },
              { ...views, userInteractionCount: -1 },
              { ...views, userInteractionCount: 2 ** 31 },
              { ...views, userInteractionCount: 1.5 },
              { ...views, userInteractionCount: '10' },
              { ...views, expires: new Date(new Date().getTime() + 3600 * 1000).toISOString() }
            ]
          },
          // Not an array
          { id, interactionStatistic: { ...views, userInteractionCount: 6 } }
        ]
      })

      expect(await getCounters(remoteUUID2)).to.deep.equal({ views: 6, downloads: 0, viewers: 0 })
    })
  })

  describe('Local videos', function () {
    it('Should add the views and downloads of other instances, without accepting their totals', async function () {
      const video = getVideoUrl(servers[0], localUUID)
      const privateVideo = getVideoUrl(servers[0], localPrivateUUID)

      await sendCounters({
        from: servers[1],
        counters: [
          { video, views: 666, downloads: 666, newViews: 3, newDownloads: 2 },
          { video: privateVideo, newViews: 3, newDownloads: 3, viewers: 3 }
        ]
      })
      await sendCounters({ from: servers[2], counters: [ { video, newViews: 4 } ] })
      await processViewsBuffer([ servers[0] ])

      expect(await getCounters(localUUID)).to.deep.equal({ views: 7, downloads: 2, viewers: 0 })
      expect(await getCounters(localPrivateUUID)).to.deep.equal({ views: 0, downloads: 0, viewers: 0 })
    })

    it('Should not process an activity twice or with an id of another host', async function () {
      const counters = [ { video: getVideoUrl(servers[0], localUUID), newViews: 1 } ]
      const id = `${servers[1].url}/accounts/peertube/updates/replayed`

      await sendCounters({ from: servers[1], id, counters })
      await sendCounters({ from: servers[1], id, counters })
      await sendCounters({ from: servers[1], id: `${servers[2].url}/accounts/peertube/updates/spoofed`, counters })
      await processViewsBuffer([ servers[0] ])

      expect((await getCounters(localUUID)).views).to.equal(8)
    })

    it('Should limit the downloads reported by each instance', async function () {
      const video = getVideoUrl(servers[0], localUUID)

      await sendCounters({ from: servers[1], counters: [ { video, newDownloads: 100_000 } ] })
      await sendCounters({ from: servers[2], counters: [ { video, newDownloads: 1 } ] })
      await processViewsBuffer([ servers[0] ])

      expect((await getCounters(localUUID)).downloads).to.equal(REMOTE_DOWNLOADS.MAX_PER_HOST_PER_VIDEO + 1)
    })

    it('Should sum the current viewers of the instances', async function () {
      const video = getVideoUrl(servers[0], localUUID)

      await sendCounters({ from: servers[1], counters: [ { video, viewers: 5 } ] })
      await sendCounters({ from: servers[2], counters: [ { video, viewers: 2 } ] })
      expect((await getCounters(localUUID)).viewers).to.equal(7)

      await sendCounters({ from: servers[1], counters: [ { video, viewers: 3 } ] })
      expect((await getCounters(localUUID)).viewers).to.equal(5)
    })

    it('Should ignore viewers that are already expired', async function () {
      const video = getVideoUrl(servers[0], localUUID)

      await sendCounters({ from: servers[1], expiresIn: -60, counters: [ { video, viewers: 500 } ] })
      expect((await getCounters(localUUID)).viewers).to.equal(5)
    })
  })

  after(async function () {
    for (const sqlCommand of sqlCommands) {
      await sqlCommand.cleanup()
    }

    await cleanupTests(servers)
  })
})
