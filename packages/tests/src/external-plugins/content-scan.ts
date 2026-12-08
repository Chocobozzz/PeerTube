/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode, NSFWFlag, UserAdminFlag, VideoBlacklistType, VideoPrivacy } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  PeerTubeServer,
  setAccessTokensToServers,
  stopFfmpeg,
  waitJobs
} from '@peertube/peertube-server-commands'
import { waitUntil } from '@tests/shared/checks.js'
import { ContentScanFamily, MockContentScan } from '@tests/shared/mock-servers/mock-content-scan.js'
import { expect } from 'chai'

const npmName = 'peertube-plugin-content-scan'

const SEXUAL = 'sexual-content'
const SEXUAL_POSSIBLE = 'sexual-content-possible'
const VIOLENT = 'violent-content'
const VIOLENT_POSSIBLE = 'violent-content-possible'
const SCAN_FAILED = 'content-scan-failed'

describe('Official plugin content scan', function () {
  let servers: PeerTubeServer[]
  let mock: MockContentScan

  let userToken: string
  let userChannelId: number

  let settings: Record<string, string | boolean> = {}

  async function updateSettings (newSettings: Record<string, string | boolean>) {
    settings = { ...settings, ...newSettings }

    await servers[0].plugins.updateSettings({ npmName, settings })
  }

  async function getAutomaticTags (videoUUID: string) {
    const { data } = await servers[0].videos.listAllForAdmin({ count: 100, sort: '-publishedAt' })

    const video = data.find(v => v.uuid === videoUUID)
    expect(video, `Video ${videoUUID} not found`).to.exist

    return video.automaticTags
  }

  async function uploadAndScan (options: {
    server?: PeerTubeServer
    token?: string
    name: string
  }) {
    const { server = servers[0], token, name } = options

    const { uuid } = await server.videos.quickUpload({ token, name, fixture: 'video_short.webm' })
    await waitJobs(servers)

    return { uuid, tags: await getAutomaticTags(uuid) }
  }

  function countRequests (family: ContentScanFamily) {
    return mock.getRequests(family).length
  }

  function countImages (family: ContentScanFamily) {
    return mock.getRequests(family).reduce((acc, r) => acc + r.images, 0)
  }

  function expectNoRequests () {
    expect(countRequests('sexual')).to.equal(0)
    expect(countRequests('violence')).to.equal(0)
  }

  async function isBlocked (videoUUID: string) {
    const { data } = await servers[0].blacklist.list({ count: 100 })

    return data.find(b => b.video.uuid === videoUUID)
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)
    await setAccessTokensToServers(servers)

    mock = new MockContentScan()
    await mock.initialize()

    await servers[0].plugins.install({ npmName })
    ;({ token: userToken, userChannelId } = await servers[0].users.generate('user'))

    await doubleFollow(servers[0], servers[1])
  })

  beforeEach(function () {
    mock.resetRequests()
    mock.setScores({ sexual: 0, violence: 0 })
    mock.setFailure('sexual', false)
    mock.setFailure('violence', false)
  })

  describe('Without detection services', function () {
    it('Should register the automatic tags', async function () {
      const { available } = await servers[0].autoTags.getServerAvailable()

      expect(available.map(t => t.name)).to.include.members([ SEXUAL, SEXUAL_POSSIBLE, VIOLENT, VIOLENT_POSSIBLE, SCAN_FAILED ])
    })

    it('Should not scan videos', async function () {
      this.timeout(60000)

      mock.setScores({ sexual: 1, violence: 1 })

      const { tags } = await uploadAndScan({ token: userToken, name: 'no service' })

      expect(tags).to.have.lengthOf(0)
      expectNoRequests()
    })
  })

  describe('Local videos', function () {
    let uuid: string

    before(async function () {
      await updateSettings({
        'sexual-service-url': mock.getServiceUrl('sexual'),
        'violence-service-url': mock.getServiceUrl('violence'),
        'service-api-key': 'my-api-key'
      })
    })

    it('Should send the thumbnails and the video frames to the detection services', async function () {
      this.timeout(60000)

      mock.setScores({ sexual: 0.1, violence: 0.1 })

      const { uuid, tags } = await uploadAndScan({ token: userToken, name: 'clean video' })
      expect(tags).to.have.lengthOf(0)

      // PeerTube generates several sizes of the thumbnail
      const video = await servers[0].videos.get({ id: uuid })
      expect(video.thumbnails.length).to.be.above(2)

      for (const family of [ 'sexual', 'violence' ] as ContentScanFamily[]) {
        const requests = mock.getRequests(family)
        expect(requests).to.have.lengthOf(1)

        // A thumbnail and a preview (not every size of the same picture), and 1 frame every 2 seconds of the 5 seconds video
        expect(requests[0].images).to.equal(4)
        expect(requests[0].authorization).to.equal('Bearer my-api-key')
      }
    })

    it('Should tag possible sexual content', async function () {
      this.timeout(60000)

      mock.setScores({ sexual: 0.4, violence: 0.1 })

      const { tags } = await uploadAndScan({ token: userToken, name: 'possible sexual video' })
      expect(tags).to.have.members([ SEXUAL_POSSIBLE ])
    })

    it('Should tag possible violent content', async function () {
      this.timeout(60000)

      mock.setScores({ sexual: 0.1, violence: 0.2 })

      const { tags } = await uploadAndScan({ token: userToken, name: 'possible violent video' })
      expect(tags).to.have.members([ VIOLENT_POSSIBLE ])
    })

    it('Should tag sexual and violent content', async function () {
      this.timeout(60000)

      mock.setScores({ sexual: 0.9, violence: 0.9 })

      const res = await uploadAndScan({ token: userToken, name: 'sexual and violent video' })
      uuid = res.uuid

      expect(res.tags).to.have.members([ SEXUAL, SEXUAL_POSSIBLE, VIOLENT, VIOLENT_POSSIBLE ])
    })

    it('Should use the thresholds and the minimum number of flagged images of the settings', async function () {
      this.timeout(60000)

      await updateSettings({
        'sexual-threshold-possible': '0.95',
        'sexual-threshold-high': '0.99',
        'violence-min-flagged-frames': '100'
      })

      try {
        mock.setScores({ sexual: 0.9, violence: 0.9 })

        const { tags } = await uploadAndScan({ token: userToken, name: 'video with custom thresholds' })
        expect(tags).to.have.lengthOf(0)
      } finally {
        await updateSettings({
          'sexual-threshold-possible': '',
          'sexual-threshold-high': '',
          'violence-min-flagged-frames': ''
        })
      }
    })

    it('Should keep the tags without scanning the video again on metadata update', async function () {
      this.timeout(60000)

      await servers[0].videos.update({ token: userToken, id: uuid, attributes: { name: 'sexual and violent video updated' } })
      await waitJobs(servers)

      expectNoRequests()
      expect(await getAutomaticTags(uuid)).to.have.members([ SEXUAL, SEXUAL_POSSIBLE, VIOLENT, VIOLENT_POSSIBLE ])
    })

    it('Should scan the video again on file replacement', async function () {
      this.timeout(120000)

      await servers[0].config.enableFileUpdate()

      mock.setScores({ sexual: 0.1, violence: 0.1 })

      await servers[0].videos.replaceSourceFile({ token: userToken, videoId: uuid, fixture: 'video_short.webm' })
      await waitJobs(servers)

      expect(countRequests('sexual')).to.be.at.least(1)
      expect(countRequests('violence')).to.be.at.least(1)
      expect(await getAutomaticTags(uuid)).to.have.lengthOf(0)
    })

    it('Should tag a video if a detection service fails', async function () {
      this.timeout(60000)

      mock.setScores({ sexual: 0.9, violence: 0.1 })
      mock.setFailure('violence', true)

      const { tags } = await uploadAndScan({ token: userToken, name: 'violence service failure' })
      expect(tags).to.have.members([ SEXUAL, SEXUAL_POSSIBLE, SCAN_FAILED ])
    })

    it('Should tag a video if all detection services fail', async function () {
      this.timeout(60000)

      mock.setScores({ sexual: 0.9, violence: 0.9 })
      mock.setFailure('sexual', true)
      mock.setFailure('violence', true)

      const { tags } = await uploadAndScan({ token: userToken, name: 'all services failure' })
      expect(tags).to.have.members([ SCAN_FAILED ])
    })

    it('Should only scan the configured detection services', async function () {
      this.timeout(60000)

      await updateSettings({ 'violence-service-url': '' })

      try {
        mock.setScores({ sexual: 0.1, violence: 0.9 })

        const { tags } = await uploadAndScan({ token: userToken, name: 'only sexual service' })
        expect(tags).to.have.lengthOf(0)

        expect(countRequests('sexual')).to.equal(1)
        expect(countRequests('violence')).to.equal(0)
      } finally {
        await updateSettings({ 'violence-service-url': mock.getServiceUrl('violence') })
      }
    })

    it('Should auto block a video using the automatic tag policies', async function () {
      this.timeout(60000)

      await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [ SEXUAL ] })

      try {
        {
          mock.setScores({ sexual: 0.9, violence: 0.1 })

          const { uuid } = await uploadAndScan({ token: userToken, name: 'auto blocked video' })

          const block = await isBlocked(uuid)
          expect(block).to.exist
          expect(block.type).to.equal(VideoBlacklistType.AUTO_BY_AUTO_TAG_POLICY)

          // Not federated
          await servers[1].videos.get({ id: uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
        }

        {
          mock.setScores({ sexual: 0.4, violence: 0.9 })

          const { uuid } = await uploadAndScan({ token: userToken, name: 'not auto blocked video' })
          expect(await isBlocked(uuid)).to.not.exist

          await servers[1].videos.get({ id: uuid })
        }
      } finally {
        await servers[0].autoTags.updateServerVideoPolicies({ autoBlock: [] })
      }
    })
  })

  describe('Trusted accounts', function () {
    beforeEach(function () {
      mock.setScores({ sexual: 0.9, violence: 0.9 })
    })

    it('Should not scan videos of administrators by default', async function () {
      this.timeout(60000)

      const { tags } = await uploadAndScan({ name: 'administrator video' })

      expect(tags).to.have.lengthOf(0)
      expectNoRequests()
    })

    it('Should not scan videos of users bypassing video validation by moderators by default', async function () {
      this.timeout(60000)

      await servers[0].users.create({ username: 'bypass', adminFlags: UserAdminFlag.BYPASS_VIDEO_AUTO_BLACKLIST })
      const token = await servers[0].login.getAccessToken({ username: 'bypass', password: 'password' })

      const { tags } = await uploadAndScan({ token, name: 'bypass user video' })

      expect(tags).to.have.lengthOf(0)
      expectNoRequests()
    })

    it('Should scan videos of administrators if there is no trusted account', async function () {
      this.timeout(60000)

      await updateSettings({ 'trusted-accounts': 'none' })

      const { tags } = await uploadAndScan({ name: 'administrator scanned video' })

      expect(tags).to.have.members([ SEXUAL, SEXUAL_POSSIBLE, VIOLENT, VIOLENT_POSSIBLE ])
    })

    describe('Established accounts', function () {
      before(async function () {
        await updateSettings({
          'trusted-accounts': 'established',
          'trusted-min-videos': '2',
          'trusted-min-video-age-days': '0'
        })
      })

      it('Should trust an account with enough public videos and a clean moderation record', async function () {
        this.timeout(120000)

        const token = await servers[0].users.generateUserAndToken('established')

        mock.setScores({ sexual: 0.1, violence: 0.1 })

        await uploadAndScan({ token, name: 'established video 1' })
        await uploadAndScan({ token, name: 'established video 2' })

        // Not trusted yet: videos were scanned
        expect(countRequests('sexual')).to.equal(2)

        mock.resetRequests()
        mock.setScores({ sexual: 0.9, violence: 0.9 })

        const { tags } = await uploadAndScan({ token, name: 'established video 3' })

        expect(tags).to.have.lengthOf(0)
        expectNoRequests()
      })

      it('Should not trust an account with a video tagged with sexual or violent content', async function () {
        this.timeout(120000)

        const token = await servers[0].users.generateUserAndToken('established_tagged')

        {
          const { tags } = await uploadAndScan({ token, name: 'tagged video 1' })
          expect(tags).to.include(SEXUAL)
        }

        mock.setScores({ sexual: 0.1, violence: 0.1 })
        await uploadAndScan({ token, name: 'tagged video 2' })
        await uploadAndScan({ token, name: 'tagged video 3' })

        mock.resetRequests()
        mock.setScores({ sexual: 0.9, violence: 0.9 })

        const { tags } = await uploadAndScan({ token, name: 'tagged video 4' })
        expect(tags).to.include.members([ SEXUAL, VIOLENT ])
      })

      it('Should not trust an account with a video blocked by a moderator', async function () {
        this.timeout(120000)

        const token = await servers[0].users.generateUserAndToken('established_blocked')

        mock.setScores({ sexual: 0.1, violence: 0.1 })

        const { uuid } = await uploadAndScan({ token, name: 'blocked video 1' })
        await uploadAndScan({ token, name: 'blocked video 2' })
        await uploadAndScan({ token, name: 'blocked video 3' })

        await servers[0].blacklist.add({ videoId: uuid, reason: 'manual block' })

        mock.setScores({ sexual: 0.9, violence: 0.9 })

        const { tags } = await uploadAndScan({ token, name: 'blocked video 4' })
        expect(tags).to.include.members([ SEXUAL, VIOLENT ])
      })
    })

    after(async function () {
      await updateSettings({
        'trusted-accounts': 'privileged',
        'trusted-min-videos': '',
        'trusted-min-video-age-days': ''
      })
    })
  })

  describe('Remote videos', function () {
    async function uploadRemoteAndScan (name: string) {
      return uploadAndScan({ server: servers[1], name })
    }

    it('Should only scan the thumbnail and the preview of remote videos by default', async function () {
      this.timeout(60000)

      mock.setScores({ sexual: 0.1, violence: 0.9 })

      const { tags } = await uploadRemoteAndScan('remote video')
      expect(tags).to.have.members([ VIOLENT, VIOLENT_POSSIBLE ])

      // A remote preview may not be available
      expect(countImages('violence')).to.be.within(1, 2)
    })

    it('Should not scan remote videos', async function () {
      this.timeout(60000)

      await updateSettings({ 'scan-remote-videos': 'none' })

      mock.setScores({ sexual: 0.9, violence: 0.9 })

      const { tags } = await uploadRemoteAndScan('remote video not scanned')
      expect(tags).to.have.lengthOf(0)

      expectNoRequests()
    })

    it('Should scan images extracted from remote videos', async function () {
      this.timeout(60000)

      await updateSettings({ 'scan-remote-videos': 'full' })

      mock.setScores({ sexual: 0.1, violence: 0.9 })

      const { tags } = await uploadRemoteAndScan('remote video fully scanned')
      expect(tags).to.have.members([ VIOLENT, VIOLENT_POSSIBLE ])

      // Frames extracted from the remote video file
      expect(countImages('violence')).to.be.above(2)
    })

    after(async function () {
      await updateSettings({ 'scan-remote-videos': '' })
    })
  })

  describe('Lives', function () {
    async function createLive (name: string) {
      const { uuid } = await servers[0].live.create({
        token: userToken,
        fields: {
          name,
          channelId: userChannelId,
          privacy: VideoPrivacy.PUBLIC,
          permanentLive: false,
          saveReplay: false
        }
      })

      return uuid
    }

    async function startLive (name: string) {
      // Only check the live stream
      mock.setScores({ sexual: 0, violence: 0 })

      const uuid = await createLive(name)
      await waitJobs(servers)

      const ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ token: userToken, videoId: uuid })
      await servers[0].live.waitUntilPublished({ videoId: uuid })

      mock.resetRequests()

      return { uuid, ffmpegCommand }
    }

    before(async function () {
      await servers[0].config.enableLive({ allowReplay: false, transcoding: false })

      await updateSettings({
        'live-sample-interval-seconds': '1',
        'live-consecutive-detections': '2',
        'live-action-sexual': 'nsfw',
        'live-action-violence': 'block'
      })
    })

    it('Should check a live without acting on it if there is no detection', async function () {
      this.timeout(120000)

      const { uuid, ffmpegCommand } = await startLive('clean live')

      try {
        mock.setScores({ sexual: 0.1, violence: 0.1 })

        await waitUntil(() => countRequests('sexual') >= 2 && countRequests('violence') >= 2, 'Live was not checked')

        for (const family of [ 'sexual', 'violence' ] as ContentScanFamily[]) {
          // A single image per check
          expect(mock.getRequests(family).every(r => r.images === 1)).to.be.true
        }

        const video = await servers[0].videos.get({ id: uuid })
        expect(video.nsfw).to.be.false
        expect(await isBlocked(uuid)).to.not.exist
      } finally {
        await stopFfmpeg(ffmpegCommand)
      }
    })

    it('Should mark a live as sensitive', async function () {
      this.timeout(120000)

      const { uuid, ffmpegCommand } = await startLive('sexual live')

      try {
        mock.setScores({ sexual: 0.9, violence: 0.1 })

        await waitUntil(async () => {
          const video = await servers[0].videos.get({ id: uuid })

          return video.nsfw === true
        }, 'Live was not marked as sensitive')

        const video = await servers[0].videos.get({ id: uuid })
        expect(video.nsfwFlags & NSFWFlag.EXPLICIT_SEX).to.equal(NSFWFlag.EXPLICIT_SEX)
        expect(video.nsfwFlags & NSFWFlag.VIOLENT).to.equal(0)
        expect(video.nsfwSummary).to.exist

        expect(await isBlocked(uuid)).to.not.exist
      } finally {
        await stopFfmpeg(ffmpegCommand)
      }
    })

    it('Should block a live', async function () {
      this.timeout(120000)

      const { uuid, ffmpegCommand } = await startLive('violent live')

      try {
        mock.setScores({ sexual: 0.1, violence: 0.9 })

        await waitUntil(async () => !!(await isBlocked(uuid)), 'Live was not blocked')

        const block = await isBlocked(uuid)
        expect(block.reason).to.contain('violent content detected during the live')
      } finally {
        await stopFfmpeg(ffmpegCommand)
      }
    })

    it('Should only log the detection', async function () {
      this.timeout(120000)

      await updateSettings({ 'live-action-sexual': 'log', 'live-action-violence': 'log' })

      const { uuid, ffmpegCommand } = await startLive('logged live')

      try {
        mock.setScores({ sexual: 0.9, violence: 0.9 })

        // The live is not checked anymore after the detection
        await waitUntil(() => countRequests('sexual') >= 2 && countRequests('violence') >= 2, 'Live was not checked')
        await wait(3000)

        expect(countRequests('sexual')).to.equal(2)
        expect(countRequests('violence')).to.equal(2)

        const video = await servers[0].videos.get({ id: uuid })
        expect(video.nsfw).to.be.false
        expect(await isBlocked(uuid)).to.not.exist
      } finally {
        await stopFfmpeg(ffmpegCommand)
      }
    })

    it('Should not check lives if disabled', async function () {
      this.timeout(120000)

      await updateSettings({ 'live-enabled': false, 'live-action-sexual': 'nsfw', 'live-action-violence': 'block' })

      const { uuid, ffmpegCommand } = await startLive('unchecked live')

      try {
        mock.setScores({ sexual: 0.9, violence: 0.9 })

        await wait(5000)

        expectNoRequests()

        const video = await servers[0].videos.get({ id: uuid })
        expect(video.nsfw).to.be.false
        expect(await isBlocked(uuid)).to.not.exist
      } finally {
        await stopFfmpeg(ffmpegCommand)
      }
    })
  })

  after(async function () {
    if (mock) await mock.terminate()

    await cleanupTests(servers)
  })
})
