/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import {
  HttpStatusCode,
  HttpStatusCodeType,
  LiveVideoError,
  VideoAIUsage,
  VideoCommercialContent,
  VideoEmbedPrivacyPolicy,
  VideoPrivacy,
  VideoPrivacyType,
  VideoRecommendationScope,
  VideoResolution,
  VideoState,
  VideoStateType
} from '@peertube/peertube-models'
import {
  ConfigCommand,
  PeerTubeServer,
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  findExternalSavedVideo,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  stopFfmpeg,
  testFfmpegStreamError,
  waitJobs,
  waitUntilLivePublishedOnAllServers,
  waitUntilLiveReplacedByReplayOnAllServers,
  waitUntilLiveWaitingOnAllServers
} from '@peertube/peertube-server-commands'
import { checkLiveCleanup } from '@tests/shared/live.js'
import { checkResolutionsInMasterPlaylist, checkSegmentHash } from '@tests/shared/streaming-playlists.js'
import { checkThumbnails as _checkVideoThumbnails } from '@tests/shared/videos.js'
import { expect } from 'chai'
import { FfmpegCommand } from 'fluent-ffmpeg'
import { dirname } from 'path'

describe('Save replay setting', function () {
  let servers: PeerTubeServer[] = []
  let liveVideoUUID: string
  let ffmpegCommand: FfmpegCommand

  async function createLiveWrapper (options: {
    permanent: boolean
    replay: boolean
    replaySettings?: { privacy: VideoPrivacyType }
    thumbnailfile?: string
  }) {
    if (liveVideoUUID) {
      try {
        await servers[0].videos.remove({ id: liveVideoUUID })
        await waitJobs(servers)
      } catch {}
    }

    const { uuid } = await servers[0].live.create({
      fields: {
        channelId: servers[0].store.channel.id,
        privacy: VideoPrivacy.PUBLIC,
        name: 'live'.repeat(30),
        tags: [ 'tag1', 'tag2' ],
        saveReplay: options.replay,
        replaySettings: options.replaySettings,
        permanentLive: options.permanent,
        thumbnailfile: options.thumbnailfile
      }
    })

    return uuid
  }

  async function publishLive (options: { permanent: boolean, replay: boolean, replaySettings?: { privacy: VideoPrivacyType } }) {
    liveVideoUUID = await createLiveWrapper(options)

    const ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveVideoUUID })
    await waitUntilLivePublishedOnAllServers(servers, liveVideoUUID)

    const liveDetails = await servers[0].videos.get({ id: liveVideoUUID })

    await waitJobs(servers)
    await checkVideosExist(liveVideoUUID, null, HttpStatusCode.OK_200)

    return { ffmpegCommand, liveDetails }
  }

  async function publishLiveAndDelete (options: { permanent: boolean, replay: boolean, replaySettings?: { privacy: VideoPrivacyType } }) {
    const { ffmpegCommand, liveDetails } = await publishLive(options)

    await Promise.all([
      servers[0].videos.remove({ id: liveVideoUUID }),
      testFfmpegStreamError(ffmpegCommand, true)
    ])

    await waitJobs(servers)
    await wait(5000)
    await waitJobs(servers)

    return { liveDetails }
  }

  async function publishLiveAndBlacklist (options: {
    permanent: boolean
    replay: boolean
    replaySettings?: { privacy: VideoPrivacyType }
  }) {
    const { ffmpegCommand, liveDetails } = await publishLive(options)

    await Promise.all([
      servers[0].blacklist.add({ videoId: liveVideoUUID, reason: 'bad live', unfederate: true }),
      testFfmpegStreamError(ffmpegCommand, true)
    ])

    await waitJobs(servers)
    await wait(5000)
    await waitJobs(servers)

    return { liveDetails }
  }

  async function checkVideosExist (videoId: string, videosLength: number, expectedStatus?: HttpStatusCodeType) {
    for (const server of servers) {
      const { data, total } = await server.videos.list()

      if (videosLength !== null) {
        expect(data).to.have.lengthOf(videosLength)
        expect(total).to.equal(videosLength)
      }

      if (expectedStatus) {
        await server.videos.get({ id: videoId, expectedStatus })
      }
    }
  }

  async function checkVideoState (videoId: string, state: VideoStateType) {
    for (const server of servers) {
      const video = await server.videos.get({ id: videoId })
      expect(video.state.id).to.equal(state)
    }
  }

  async function checkVideoPrivacy (videoId: string, privacy: VideoPrivacyType) {
    for (const server of servers) {
      const video = await server.videos.get({ id: videoId })
      expect(video.privacy.id).to.equal(privacy)
    }
  }

  async function checkVideoTags (videoId: string, tags: string[]) {
    for (const server of servers) {
      const video = await server.videos.get({ id: videoId })
      expect(video.tags).to.have.members(tags)
    }
  }

  async function checkVideoThumbnails (videoId: string, thumbnails: string[]) {
    for (const server of servers) {
      const video = await server.videos.get({ id: videoId })

      await _checkVideoThumbnails({ video, server, thumbnails })
    }
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)

    // Get the access tokens
    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    // Server 1 and server 2 follow each other
    await doubleFollow(servers[0], servers[1])

    await servers[0].config.enableMinimumTranscoding()
    await servers[0].config.updateExistingConfig({
      newConfig: {
        live: {
          enabled: true,
          allowReplay: true,
          maxDuration: -1,
          transcoding: {
            enabled: false,
            resolutions: ConfigCommand.getConfigResolutions(true)
          }
        }
      }
    })
  })

  describe('With save replay disabled', function () {
    let sessionStartDateMin: Date
    let sessionStartDateMax: Date
    let sessionEndDateMin: Date

    it('Should correctly create and federate the "waiting for stream" live', async function () {
      this.timeout(40000)

      liveVideoUUID = await createLiveWrapper({ permanent: false, replay: false })

      await waitJobs(servers)

      await checkVideosExist(liveVideoUUID, 0, HttpStatusCode.OK_200)
      await checkVideoState(liveVideoUUID, VideoState.WAITING_FOR_LIVE)
    })

    it('Should correctly have updated the live and federated it when streaming in the live', async function () {
      this.timeout(120000)

      ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveVideoUUID })

      sessionStartDateMin = new Date()
      await waitUntilLivePublishedOnAllServers(servers, liveVideoUUID)
      sessionStartDateMax = new Date()

      await waitJobs(servers)

      await checkVideosExist(liveVideoUUID, 1, HttpStatusCode.OK_200)
      await checkVideoState(liveVideoUUID, VideoState.PUBLISHED)
    })

    it('Should correctly delete the video files after the stream ended', async function () {
      this.timeout(120000)

      sessionEndDateMin = new Date()
      await stopFfmpeg(ffmpegCommand)

      for (const server of servers) {
        await server.live.waitUntilEnded({ videoId: liveVideoUUID })
      }
      await waitJobs(servers)

      // Live still exist, but cannot be played anymore
      await checkVideosExist(liveVideoUUID, 0, HttpStatusCode.OK_200)
      await checkVideoState(liveVideoUUID, VideoState.LIVE_ENDED)

      // No resolutions saved since we did not save replay
      await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: false })
    })

    it('Should have appropriate ended session', async function () {
      const { data, total } = await servers[0].live.listSessions({ videoId: liveVideoUUID })
      expect(total).to.equal(1)
      expect(data).to.have.lengthOf(1)

      const session = data[0]

      const startDate = new Date(session.startDate)
      expect(startDate).to.be.above(sessionStartDateMin)
      expect(startDate).to.be.below(sessionStartDateMax)

      expect(session.endDate).to.exist
      expect(new Date(session.endDate)).to.be.above(sessionEndDateMin)

      expect(session.saveReplay).to.be.false
      expect(session.error).to.not.exist
      expect(session.replayVideo).to.not.exist
    })

    it('Should correctly terminate the stream on blacklist and delete the live', async function () {
      this.timeout(120000)

      await publishLiveAndBlacklist({ permanent: false, replay: false })

      await checkVideosExist(liveVideoUUID, 0)

      await servers[0].videos.get({ id: liveVideoUUID, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
      await servers[1].videos.get({ id: liveVideoUUID, expectedStatus: HttpStatusCode.NOT_FOUND_404 })

      await wait(5000)
      await waitJobs(servers)
      await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: false })
    })

    it('Should have blacklisted session error', async function () {
      const session = await servers[0].live.findLatestSession({ videoId: liveVideoUUID })
      expect(session.startDate).to.exist
      expect(session.endDate).to.exist

      expect(session.error).to.equal(LiveVideoError.BLACKLISTED)
      expect(session.replayVideo).to.not.exist
    })

    it('Should correctly terminate the stream on delete and delete the video', async function () {
      this.timeout(120000)

      await publishLiveAndDelete({ permanent: false, replay: false })

      await checkVideosExist(liveVideoUUID, 0, HttpStatusCode.NOT_FOUND_404)
      await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: false, deleted: true })
    })
  })

  describe('With save replay enabled on non permanent live', function () {
    it('Should correctly create and federate the "waiting for stream" live', async function () {
      this.timeout(120000)

      liveVideoUUID = await createLiveWrapper({ permanent: false, replay: true, replaySettings: { privacy: VideoPrivacy.UNLISTED } })

      await servers[0].playerSettings.updateForVideo({ theme: 'lucide', videoId: liveVideoUUID })
      await servers[0].videoEmbedPrivacy.update({
        videoId: liveVideoUUID,
        domains: [ 'example.com' ],
        policy: VideoEmbedPrivacyPolicy.ALLOWLIST
      })

      await waitJobs(servers)

      await checkVideosExist(liveVideoUUID, 0, HttpStatusCode.OK_200)
      await checkVideoState(liveVideoUUID, VideoState.WAITING_FOR_LIVE)
      await checkVideoPrivacy(liveVideoUUID, VideoPrivacy.PUBLIC)
      await checkVideoThumbnails(liveVideoUUID, [ 'default-live-thumbnail-280x157.jpg', 'default-live-thumbnail-850x480.jpg' ])
    })

    it('Should correctly have updated the live and federated it when streaming in the live', async function () {
      this.timeout(120000)

      ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveVideoUUID })
      await waitUntilLivePublishedOnAllServers(servers, liveVideoUUID)

      await waitJobs(servers)

      await checkVideosExist(liveVideoUUID, 1, HttpStatusCode.OK_200)
      await checkVideoState(liveVideoUUID, VideoState.PUBLISHED)
      await checkVideoPrivacy(liveVideoUUID, VideoPrivacy.PUBLIC)
      await checkVideoThumbnails(liveVideoUUID, [ 'default-live-thumbnail-280x157.jpg', 'default-live-thumbnail-850x480.jpg' ])
    })

    it('Should correctly have saved the live and federated it after the streaming', async function () {
      this.timeout(120000)

      const session = await servers[0].live.findLatestSession({ videoId: liveVideoUUID })
      expect(session.endDate).to.not.exist
      expect(session.endingProcessed).to.be.false
      expect(session.saveReplay).to.be.true
      expect(session.replaySettings).to.exist
      expect(session.replaySettings.privacy).to.equal(VideoPrivacy.UNLISTED)

      await stopFfmpeg(ffmpegCommand)

      await waitUntilLiveReplacedByReplayOnAllServers(servers, liveVideoUUID)
      await waitJobs(servers)

      // Live has been transcoded
      await checkVideosExist(liveVideoUUID, 0, HttpStatusCode.OK_200)
      await checkVideoState(liveVideoUUID, VideoState.PUBLISHED)
      await checkVideoPrivacy(liveVideoUUID, VideoPrivacy.UNLISTED)
      await checkVideoTags(liveVideoUUID, [ 'tag1', 'tag2' ])

      const playerSettings = await servers[0].playerSettings.getForVideo({ videoId: liveVideoUUID })
      expect(playerSettings.theme).to.equal('lucide')

      const videoEmbedPrivacy = await servers[0].videoEmbedPrivacy.get({ videoId: liveVideoUUID })
      expect(videoEmbedPrivacy.policy.id).to.equal(VideoEmbedPrivacyPolicy.ALLOWLIST)
      expect(videoEmbedPrivacy.domains).to.deep.equal([ 'example.com' ])
    })

    it('Should find the replay live session', async function () {
      const session = await servers[0].live.getReplaySession({ videoId: liveVideoUUID })

      expect(session).to.exist

      expect(session.startDate).to.exist
      expect(session.endDate).to.exist

      expect(session.error).to.not.exist
      expect(session.saveReplay).to.be.true
      expect(session.endingProcessed).to.be.true
      expect(session.replaySettings).to.exist
      expect(session.replaySettings.privacy).to.equal(VideoPrivacy.UNLISTED)

      expect(session.replayVideo).to.exist
      expect(session.replayVideo.id).to.exist
      expect(session.replayVideo.shortUUID).to.exist
      expect(session.replayVideo.uuid).to.equal(liveVideoUUID)
    })

    it('Should update the saved live and correctly federate the updated attributes', async function () {
      this.timeout(120000)

      await servers[0].videos.update({
        id: liveVideoUUID,
        attributes: {
          name: 'video updated',
          privacy: VideoPrivacy.PUBLIC,
          thumbnailfile: 'custom-thumbnail-input.jpg'
        }
      })
      await waitJobs(servers)

      for (const server of servers) {
        const video = await server.videos.get({ id: liveVideoUUID })
        expect(video.name).to.equal('video updated')
        expect(video.isLive).to.be.false
        expect(video.privacy.id).to.equal(VideoPrivacy.PUBLIC)

        await checkVideoThumbnails(liveVideoUUID, [ 'custom-thumbnail-280x157.jpg', 'custom-thumbnail-850x480.jpg' ])
      }
    })

    it('Should have cleaned up the live files', async function () {
      await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: false, savedResolutions: [ 720 ] })
    })

    it('Should correctly terminate the stream on blacklist and blacklist the saved replay video', async function () {
      this.timeout(120000)

      await publishLiveAndBlacklist({ permanent: false, replay: true, replaySettings: { privacy: VideoPrivacy.PUBLIC } })

      await checkVideosExist(liveVideoUUID, 0)

      await servers[0].videos.get({ id: liveVideoUUID, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
      await servers[1].videos.get({ id: liveVideoUUID, expectedStatus: HttpStatusCode.NOT_FOUND_404 })

      await wait(5000)
      await waitJobs(servers)
      await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: false, savedResolutions: [ 720 ] })
    })

    it('Should correctly terminate the stream on delete and delete the video', async function () {
      this.timeout(120000)

      await publishLiveAndDelete({ permanent: false, replay: true, replaySettings: { privacy: VideoPrivacy.PUBLIC } })

      await checkVideosExist(liveVideoUUID, 0, HttpStatusCode.NOT_FOUND_404)
      await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: false, deleted: true })
    })
  })

  describe('With save replay enabled on permanent live', function () {
    let lastReplayUUID: string

    describe('With a first live and its replay', function () {
      before(async function () {
        this.timeout(120000)

        await servers[0].kill()
        await servers[0].run({
          federation: {
            videos: {
              federate_unlisted: false
            }
          }
        })
      })

      it('Should correctly create and federate the "waiting for stream" live', async function () {
        this.timeout(120000)

        liveVideoUUID = await createLiveWrapper({
          permanent: true,
          replay: true,
          replaySettings: { privacy: VideoPrivacy.UNLISTED },
          thumbnailfile: 'custom-thumbnail-input.jpg'
        })

        await servers[0].playerSettings.updateForVideo({ theme: 'lucide', videoId: liveVideoUUID })
        await servers[0].videoEmbedPrivacy.update({
          videoId: liveVideoUUID,
          domains: [ 'example.com' ],
          policy: VideoEmbedPrivacyPolicy.ALLOWLIST
        })
        await servers[0].videos.update({
          id: liveVideoUUID,
          attributes: {
            recommendationScope: VideoRecommendationScope.CHANNEL,
            aiUsage: VideoAIUsage.CONTAINS_AI,
            commercialContent: VideoCommercialContent.PAID_PARTNERSHIP
          }
        })

        await waitJobs(servers)

        await checkVideosExist(liveVideoUUID, 0, HttpStatusCode.OK_200)
        await checkVideoState(liveVideoUUID, VideoState.WAITING_FOR_LIVE)
        await checkVideoPrivacy(liveVideoUUID, VideoPrivacy.PUBLIC)
        await checkVideoThumbnails(liveVideoUUID, [ 'custom-thumbnail-280x157.jpg', 'custom-thumbnail-850x480.jpg' ])
      })

      it('Should correctly have updated the live and federated it when streaming in the live', async function () {
        this.timeout(120000)

        ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveVideoUUID })
        await waitUntilLivePublishedOnAllServers(servers, liveVideoUUID)

        await waitJobs(servers)

        await checkVideosExist(liveVideoUUID, 1, HttpStatusCode.OK_200)
        await checkVideoState(liveVideoUUID, VideoState.PUBLISHED)
        await checkVideoPrivacy(liveVideoUUID, VideoPrivacy.PUBLIC)
      })

      it('Should correctly have saved the live', async function () {
        this.timeout(120000)

        await stopFfmpeg(ffmpegCommand)

        await waitUntilLiveWaitingOnAllServers(servers, liveVideoUUID)
        await waitJobs(servers)

        const video = await findExternalSavedVideo(servers[0], liveVideoUUID)
        expect(video).to.exist

        await servers[0].videos.get({ id: video.uuid })
        await servers[1].videos.get({ id: video.uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })

        lastReplayUUID = video.uuid
      })

      it('Should federate the replay after updating its privacy to public', async function () {
        this.timeout(120000)

        await servers[0].videos.update({ id: lastReplayUUID, attributes: { privacy: VideoPrivacy.PUBLIC } })
        await waitJobs(servers)

        await servers[1].videos.get({ id: lastReplayUUID, expectedStatus: HttpStatusCode.OK_200 })

        await checkVideoTags(lastReplayUUID, [ 'tag1', 'tag2' ])

        const playerSettings = await servers[0].playerSettings.getForVideo({ videoId: lastReplayUUID })
        expect(playerSettings.theme).to.equal('lucide')

        const videoEmbedPrivacy = await servers[0].videoEmbedPrivacy.get({ videoId: lastReplayUUID })
        expect(videoEmbedPrivacy.policy.id).to.equal(VideoEmbedPrivacyPolicy.ALLOWLIST)
        expect(videoEmbedPrivacy.domains).to.deep.equal([ 'example.com' ])

        for (const server of servers) {
          const video = await server.videos.get({ id: lastReplayUUID })
          expect(video.recommendationScope.id).to.equal(VideoRecommendationScope.CHANNEL)
          expect(video.aiUsage.id).to.equal(VideoAIUsage.CONTAINS_AI)
          expect(video.commercialContent.id).to.equal(VideoCommercialContent.PAID_PARTNERSHIP)
        }
      })

      it('Should have appropriate ended session and replay live session', async function () {
        const { data, total } = await servers[0].live.listSessions({ videoId: liveVideoUUID })
        expect(total).to.equal(1)
        expect(data).to.have.lengthOf(1)

        const sessionFromLive = data[0]
        const sessionFromReplay = await servers[0].live.getReplaySession({ videoId: lastReplayUUID })

        for (const session of [ sessionFromLive, sessionFromReplay ]) {
          expect(session.startDate).to.exist
          expect(session.endDate).to.exist

          expect(session.replaySettings).to.exist
          expect(session.replaySettings.privacy).to.equal(VideoPrivacy.UNLISTED)

          expect(session.error).to.not.exist

          expect(session.replayVideo).to.exist
          expect(session.replayVideo.id).to.exist
          expect(session.replayVideo.shortUUID).to.exist
          expect(session.replayVideo.uuid).to.equal(lastReplayUUID)
        }
      })

      it('Should have the first live replay with correct settings', async function () {
        await checkVideosExist(lastReplayUUID, 1, HttpStatusCode.OK_200)
        await checkVideoState(lastReplayUUID, VideoState.PUBLISHED)
        await checkVideoPrivacy(lastReplayUUID, VideoPrivacy.PUBLIC)
        await checkVideoThumbnails(liveVideoUUID, [ 'custom-thumbnail-280x157.jpg', 'custom-thumbnail-850x480.jpg' ])
      })

      it('Should update the live replay thumbnail', async function () {
        await servers[0].videos.update({ id: lastReplayUUID, attributes: { thumbnailfile: 'custom-thumbnail-2-850x480.jpg' } })
        await waitJobs(servers)

        await checkVideoThumbnails(liveVideoUUID, [ 'custom-thumbnail-280x157.jpg', 'custom-thumbnail-850x480.jpg' ])
        await checkVideoThumbnails(lastReplayUUID, [ 'custom-thumbnail-2-280x157.jpg', 'custom-thumbnail-2-850x480.jpg' ])
      })
    })

    describe('With a second live session', function () {
      it('Should update the replay settings', async function () {
        await servers[0].live.update({ videoId: liveVideoUUID, fields: { replaySettings: { privacy: VideoPrivacy.PUBLIC } } })
        await waitJobs(servers)

        const live = await servers[0].live.get({ videoId: liveVideoUUID })

        expect(live.saveReplay).to.be.true
        expect(live.replaySettings).to.exist
        expect(live.replaySettings.privacy).to.equal(VideoPrivacy.PUBLIC)
      })

      it('Should correctly have updated the live and federated it when streaming in the live', async function () {
        this.timeout(120000)

        ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveVideoUUID })
        await waitUntilLivePublishedOnAllServers(servers, liveVideoUUID)

        await waitJobs(servers)

        await checkVideosExist(liveVideoUUID, 2, HttpStatusCode.OK_200)
        await checkVideoState(liveVideoUUID, VideoState.PUBLISHED)
        await checkVideoPrivacy(liveVideoUUID, VideoPrivacy.PUBLIC)
      })

      it('Should correctly have saved the live and federated it after the streaming', async function () {
        this.timeout(120000)

        await stopFfmpeg(ffmpegCommand)

        await waitUntilLiveWaitingOnAllServers(servers, liveVideoUUID)
        await waitJobs(servers)

        const video = await findExternalSavedVideo(servers[0], liveVideoUUID)
        expect(video).to.exist

        for (const server of servers) {
          await server.videos.get({ id: video.uuid })
        }

        lastReplayUUID = video.uuid
      })

      it('Should have appropriate ended session and replay live session', async function () {
        const { data, total } = await servers[0].live.listSessions({ videoId: liveVideoUUID })
        expect(total).to.equal(2)
        expect(data).to.have.lengthOf(2)

        const sessionFromLive = data[1]
        const sessionFromReplay = await servers[0].live.getReplaySession({ videoId: lastReplayUUID })

        for (const session of [ sessionFromLive, sessionFromReplay ]) {
          expect(session.startDate).to.exist
          expect(session.endDate).to.exist

          expect(session.replaySettings).to.exist
          expect(session.replaySettings.privacy).to.equal(VideoPrivacy.PUBLIC)

          expect(session.error).to.not.exist

          expect(session.replayVideo).to.exist
          expect(session.replayVideo.id).to.exist
          expect(session.replayVideo.shortUUID).to.exist
          expect(session.replayVideo.uuid).to.equal(lastReplayUUID)
        }
      })

      it('Should have the first live replay with correct settings', async function () {
        await checkVideosExist(lastReplayUUID, 2, HttpStatusCode.OK_200)
        await checkVideoState(lastReplayUUID, VideoState.PUBLISHED)
        await checkVideoPrivacy(lastReplayUUID, VideoPrivacy.PUBLIC)
      })

      it('Should have cleaned up the live files', async function () {
        await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: true })
      })

      it('Should delete the empty live and also delete the empty directory', async function () {
        await servers[0].videos.remove({ id: liveVideoUUID })
        await waitJobs(servers)

        await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: true, deleted: true })
      })
    })

    describe('With terminated sessions', function () {
      it('Should correctly terminate the stream on blacklist and blacklist the saved replay video', async function () {
        this.timeout(120000)

        await servers[0].videos.remove({ id: lastReplayUUID })
        const { liveDetails } = await publishLiveAndBlacklist({
          permanent: true,
          replay: true,
          replaySettings: { privacy: VideoPrivacy.PUBLIC }
        })

        const replay = await findExternalSavedVideo(servers[0], liveDetails.uuid)
        expect(replay).to.exist

        for (const videoId of [ liveVideoUUID, replay.uuid ]) {
          await checkVideosExist(videoId, 1)

          await servers[0].videos.get({ id: videoId, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
          await servers[1].videos.get({ id: videoId, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
        }

        await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: true })
      })

      it('Should correctly terminate the stream on delete and not save the video', async function () {
        this.timeout(120000)

        const { liveDetails } = await publishLiveAndDelete({
          permanent: true,
          replay: true,
          replaySettings: { privacy: VideoPrivacy.PUBLIC }
        })

        const replay = await findExternalSavedVideo(servers[0], liveDetails.uuid)
        expect(replay).to.not.exist

        await checkVideosExist(liveVideoUUID, 1, HttpStatusCode.NOT_FOUND_404)
        await checkLiveCleanup({ server: servers[0], videoUUID: liveVideoUUID, permanent: true, deleted: true })
      })
    })

    describe('With a live without custom thumbnail', function () {
      it('Should correctly set the default thumbnail to the live replay', async function () {
        this.timeout(120000)

        liveVideoUUID = await createLiveWrapper({
          permanent: true,
          replay: true,
          replaySettings: { privacy: VideoPrivacy.PUBLIC }
        })

        ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveVideoUUID })
        await waitUntilLivePublishedOnAllServers(servers, liveVideoUUID)
        await stopFfmpeg(ffmpegCommand)

        await waitUntilLiveWaitingOnAllServers(servers, liveVideoUUID)
        await waitJobs(servers)

        const video = await findExternalSavedVideo(servers[0], liveVideoUUID)
        lastReplayUUID = video.uuid

        await checkVideoThumbnails(liveVideoUUID, [ 'default-live-thumbnail-280x157.jpg', 'default-live-thumbnail-850x480.jpg' ])
      })

      it('Should update the live replay thumbnail', async function () {
        await servers[0].videos.update({
          id: lastReplayUUID,
          attributes: { thumbnailfile: 'custom-thumbnail-input.jpg' }
        })
        await waitJobs(servers)

        await checkVideoThumbnails(liveVideoUUID, [ 'default-live-thumbnail-280x157.jpg', 'default-live-thumbnail-850x480.jpg' ])
        await checkVideoThumbnails(lastReplayUUID, [ 'custom-thumbnail-280x157.jpg', 'custom-thumbnail-850x480.jpg' ])
      })
    })
  })

  describe('With replay transcoding', function () {
    async function runLiveAndGetReplay (options: { permanent: boolean }) {
      liveVideoUUID = undefined

      const { ffmpegCommand } = await publishLive({
        permanent: options.permanent,
        replay: true,
        replaySettings: { privacy: VideoPrivacy.PUBLIC }
      })
      await stopFfmpeg(ffmpegCommand)

      if (options.permanent) await waitUntilLiveWaitingOnAllServers(servers, liveVideoUUID)
      else await waitUntilLiveReplacedByReplayOnAllServers(servers, liveVideoUUID)

      await waitJobs(servers)

      const replayUUID = options.permanent
        ? (await findExternalSavedVideo(servers[0], liveVideoUUID)).uuid
        : liveVideoUUID

      await checkVideoState(replayUUID, VideoState.PUBLISHED)

      return replayUUID
    }

    async function checkReplay (videoUUID: string, options: { resolutions: number[], splittedAudio: boolean }) {
      const { resolutions, splittedAudio } = options

      for (const server of servers) {
        const video = await server.videos.get({ id: videoUUID })
        expect(video.files).to.have.lengthOf(0)
        expect(video.streamingPlaylists).to.have.lengthOf(1)

        const hlsPlaylist = video.streamingPlaylists[0]
        expect(hlsPlaylist.files.map(f => f.resolution.id)).to.have.members(resolutions)

        for (const { resolution, hasAudio, hasVideo } of hlsPlaylist.files) {
          expect(hasVideo).to.equal(resolution.id !== VideoResolution.H_NOVIDEO)
          expect(hasAudio).to.equal(resolution.id === VideoResolution.H_NOVIDEO || !splittedAudio)
        }

        await checkResolutionsInMasterPlaylist({
          server,
          playlistUrl: hlsPlaylist.playlistUrl,
          resolutions,
          splittedAudio,
          transcoded: splittedAudio
        })

        const baseUrl = dirname(hlsPlaylist.playlistUrl)

        for (const resolution of resolutions) {
          await checkSegmentHash({ server, baseUrlPlaylist: baseUrl, baseUrlSegment: baseUrl, resolution, hlsPlaylist })
        }
      }
    }

    it('Should not transcode the replay if the setting is disabled', async function () {
      this.timeout(240000)

      await servers[0].config.enableTranscoding({ hls: true, webVideo: false, resolutions: [ 240, 480 ] })
      await servers[0].config.enableLive({ allowReplay: true, transcodeReplay: false, transcoding: false })

      const uuid = await runLiveAndGetReplay({ permanent: false })
      await checkReplay(uuid, { resolutions: [ 720 ], splittedAudio: false })
    })

    it('Should add lower resolutions to the replay of a live that is not transcoded', async function () {
      this.timeout(240000)

      // Files of the replay contain the audio stream: new files must be consistent with them, even if audio should be splitted
      await servers[0].config.enableTranscoding({
        hls: true,
        webVideo: false,
        splitAudioAndVideo: true,
        resolutions: [ 240, 480, 1080 ]
      })
      await servers[0].config.enableLive({ allowReplay: true, transcodeReplay: true, transcoding: false })

      const uuid = await runLiveAndGetReplay({ permanent: false })
      await checkReplay(uuid, { resolutions: [ 240, 480, 720 ], splittedAudio: false })
    })

    it('Should only add missing resolutions to the replay of a transcoded permanent live', async function () {
      this.timeout(240000)

      await servers[0].config.enableTranscoding({
        hls: true,
        webVideo: false,
        splitAudioAndVideo: false,
        resolutions: [ 240, 360 ]
      })
      await servers[0].config.enableLive({ allowReplay: true, transcodeReplay: true, transcoding: true, resolutions: [ 144, 240 ] })

      const uuid = await runLiveAndGetReplay({ permanent: true })
      await checkReplay(uuid, { resolutions: [ VideoResolution.H_NOVIDEO, 144, 240, 360, 720 ], splittedAudio: true })

      const jobs = await servers[0].jobs.list({ jobType: 'video-transcoding', sort: '-createdAt' })
      const replayJobs = jobs.data.filter(j => j.data.videoUUID === uuid)
      expect(replayJobs.map(j => j.data.resolution)).to.deep.equal([ 360 ])

      // The replay did not wait for the new resolution to be published
      const { publishedAt } = await servers[0].videos.get({ id: uuid })
      expect(new Date(publishedAt)).to.be.below(new Date(replayJobs[0].finishedOn))
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
