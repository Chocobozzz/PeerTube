/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { getAllFiles, wait } from '@peertube/peertube-core-utils'
import { ffprobePromise } from '@peertube/peertube-ffmpeg'
import {
  HttpStatusCode,
  LiveVideo,
  LiveVideoLatencyMode,
  VideoCommentPolicy,
  VideoDetails,
  VideoPrivacy,
  VideoResolution,
  VideoState,
  VideoStreamingPlaylistType
} from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  killallServers,
  LiveCommand,
  makeRawRequest,
  PeerTubeServer,
  sendRTMPStream,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  stopFfmpeg,
  testFfmpegStreamError,
  waitJobs,
  waitUntilLivePublishedOnAllServers
} from '@peertube/peertube-server-commands'
import { testLiveVideoResolutions } from '@tests/shared/live.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { checkThumbnails } from '@tests/shared/videos.js'
import { expect } from 'chai'
import { basename, join } from 'path'

describe('Test live', function () {
  let servers: PeerTubeServer[] = []
  let commands: LiveCommand[]

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)

    // Get the access tokens
    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    await servers[0].config.enableMinimumTranscoding()
    await servers[0].config.updateExistingConfig({
      newConfig: {
        live: {
          enabled: true,
          allowReplay: true,
          maxUserLives: -1,
          latencySetting: {
            enabled: true
          },
          transcoding: {
            enabled: false
          },
          dvr: {
            maxWindow: 36
          }
        }
      }
    })

    // Server 1 and server 2 follow each other
    await doubleFollow(servers[0], servers[1])

    commands = servers.map(s => s.live)
  })

  describe('Live DVR settings', function () {
    let liveVideoUUID: string

    it('Should create a live with custom DVR settings', async function () {
      const live = await commands[0].create({
        fields: {
          name: 'live dvr settings',
          channelId: servers[0].store.channel.id,
          privacy: VideoPrivacy.PUBLIC,
          permanentLive: true,
          dvrWindow: 13
        }
      })
      liveVideoUUID = live.uuid

      await waitJobs(servers)

      for (const server of servers) {
        const live = await server.live.get({ videoId: liveVideoUUID })

        expect(live.dvrWindow).to.equal(13)
      }
    })

    it('Should update DVR settings on the live', async function () {
      await commands[0].update({
        videoId: liveVideoUUID,
        fields: {
          dvrWindow: 10
        }
      })

      await waitJobs(servers)

      for (const server of servers) {
        const live = await server.live.get({ videoId: liveVideoUUID })

        expect(live.dvrWindow).to.equal(10)
      }
    })

    it('Should delete the DVR test live', async function () {
      await servers[0].videos.remove({ id: liveVideoUUID })
      await waitJobs(servers)
    })
  })

  describe('Live creation, update and delete', function () {
    let liveVideoUUID: string

    it('Should create a live with the appropriate parameters', async function () {
      this.timeout(20000)

      const live = await commands[0].create({
        fields: {
          category: 1,
          licence: 2,
          language: 'fr',
          description: 'super live description',
          support: 'support field',
          channelId: servers[0].store.channel.id,
          nsfw: false,
          waitTranscoding: false,
          name: 'my super live',
          tags: [ 'tag1', 'tag2' ],
          commentsPolicy: VideoCommentPolicy.DISABLED,
          downloadEnabled: false,
          saveReplay: true,
          replaySettings: { privacy: VideoPrivacy.PUBLIC },
          latencyMode: LiveVideoLatencyMode.SMALL_LATENCY,
          privacy: VideoPrivacy.PUBLIC,
          thumbnailfile: 'custom-thumbnail-input.jpg'
        }
      })
      liveVideoUUID = live.uuid

      await waitJobs(servers)

      for (const server of servers) {
        const video = await server.videos.get({ id: liveVideoUUID })

        expect(video.category.id).to.equal(1)
        expect(video.licence.id).to.equal(2)
        expect(video.language.id).to.equal('fr')
        expect(video.description).to.equal('super live description')
        expect(video.support).to.equal('support field')

        expect(video.channel.name).to.equal(servers[0].store.channel.name)
        expect(video.channel.host).to.equal(servers[0].store.channel.host)

        expect(video.isLive).to.be.true

        expect(video.aspectRatio).to.not.exist

        expect(video.nsfw).to.be.false
        expect(video.waitTranscoding).to.be.false
        expect(video.name).to.equal('my super live')
        expect(video.tags).to.deep.equal([ 'tag1', 'tag2' ])
        expect(video.downloadEnabled).to.be.false
        expect(video.privacy.id).to.equal(VideoPrivacy.PUBLIC)

        await checkThumbnails({
          server,
          video,
          thumbnails: [ 'custom-thumbnail-850x480.jpg', 'custom-thumbnail-280x157.jpg' ]
        })

        const live = await server.live.get({ videoId: liveVideoUUID })

        if (server.url === servers[0].url) {
          expect(live.rtmpUrl).to.equal('rtmp://' + server.hostname + ':' + servers[0].rtmpPort + '/live')
          expect(live.streamKey).to.not.be.empty

          expect(live.replaySettings).to.exist
          expect(live.replaySettings.privacy).to.equal(VideoPrivacy.PUBLIC)
        } else {
          expect(live.rtmpUrl).to.not.exist
          expect(live.streamKey).to.not.exist
        }

        expect(live.saveReplay).to.be.true
        expect(live.latencyMode).to.equal(LiveVideoLatencyMode.SMALL_LATENCY)
        expect(live.dvrWindow).to.equal(36)
      }
    })

    it('Should have a default preview and thumbnail', async function () {
      this.timeout(20000)

      const live = await commands[0].create({
        fields: {
          name: 'default live thumbnail',
          channelId: servers[0].store.channel.id,
          privacy: VideoPrivacy.UNLISTED,
          nsfw: true
        }
      })
      const videoId = live.uuid

      await waitJobs(servers)

      for (const server of servers) {
        const video = await server.videos.get({ id: videoId })
        expect(video.privacy.id).to.equal(VideoPrivacy.UNLISTED)
        expect(video.nsfw).to.be.true

        for (const t of video.thumbnails) {
          await makeRawRequest({ url: t.fileUrl, expectedStatus: HttpStatusCode.OK_200 })
        }
      }
    })

    it('Should not have the live listed since nobody streams into', async function () {
      for (const server of servers) {
        const { total, data } = await server.videos.list()

        expect(total).to.equal(0)
        expect(data).to.have.lengthOf(0)
      }
    })

    it('Should not be able to update a live of another server', async function () {
      await commands[1].update({ videoId: liveVideoUUID, fields: { saveReplay: false }, expectedStatus: HttpStatusCode.FORBIDDEN_403 })
    })

    it('Should update the live', async function () {
      await commands[0].update({ videoId: liveVideoUUID, fields: { saveReplay: false, latencyMode: LiveVideoLatencyMode.DEFAULT } })
      await waitJobs(servers)
    })

    it('Have the live updated', async function () {
      for (const server of servers) {
        const live = await server.live.get({ videoId: liveVideoUUID })

        if (server.url === servers[0].url) {
          expect(live.rtmpUrl).to.equal('rtmp://' + server.hostname + ':' + servers[0].rtmpPort + '/live')
          expect(live.streamKey).to.not.be.empty
        } else {
          expect(live.rtmpUrl).to.not.exist
          expect(live.streamKey).to.not.exist
        }

        expect(live.saveReplay).to.be.false
        expect(live.replaySettings).to.not.exist
        expect(live.latencyMode).to.equal(LiveVideoLatencyMode.DEFAULT)
      }
    })

    it('Delete the live', async function () {
      await servers[0].videos.remove({ id: liveVideoUUID })
      await waitJobs(servers)
    })

    it('Should have the live deleted', async function () {
      for (const server of servers) {
        await server.videos.get({ id: liveVideoUUID, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
        await server.live.get({ videoId: liveVideoUUID, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      }
    })
  })

  describe('Scheduled live', function () {
    let liveVideoUUID: string
    const scheduledForDate = (new Date(Date.now() + 3600000)).toISOString()

    it('Should create a live with the appropriate parameters', async function () {
      this.timeout(20000)

      const { uuid } = await commands[0].create({
        fields: {
          name: 'live scheduled',
          channelId: servers[0].store.channel.id,
          privacy: VideoPrivacy.PUBLIC,
          schedules: [ { startAt: scheduledForDate } ]
        }
      })
      liveVideoUUID = uuid

      await waitJobs(servers)

      for (const server of servers) {
        const video = await server.videos.get({ id: liveVideoUUID })

        expect(video.liveSchedules).to.have.lengthOf(1)
        expect(video.liveSchedules[0].startAt).to.equal(scheduledForDate)
      }

      const live = await servers[0].live.get({ videoId: liveVideoUUID })
      expect(live.schedules[0].startAt).to.equal(scheduledForDate)
    })

    it('Should not have the live listed globally since nobody streams into', async function () {
      for (const server of servers) {
        const { total, data } = await server.videos.list()

        expect(total).to.equal(0)
        expect(data).to.have.lengthOf(0)
      }
    })

    it('Should have the live listed on the channel since it is scheduled', async function () {
      const handle = servers[0].store.channel.name + '@' + servers[0].store.channel.host

      for (const server of servers) {
        const { total, data } = await server.videos.listByChannel({ handle, includeScheduledLive: true })

        expect(total).to.equal(1)
        expect(data).to.have.lengthOf(1)
        expect(data[0].liveSchedules[0].startAt).to.equal(scheduledForDate)
      }
    })

    it('Should not list lives according to includeScheduledLive query param', async function () {
      for (const server of servers) {
        const { total, data } = await server.videos.list({ includeScheduledLive: false })

        expect(total).to.equal(0)
        expect(data).to.have.lengthOf(0)
      }

      for (const server of servers) {
        const { total, data } = await server.videos.list({ includeScheduledLive: true })

        expect(total).to.equal(1)
        expect(data).to.have.lengthOf(1)
      }

      for (const server of servers) {
        const { total, data } = await server.videos.list({ includeScheduledLive: true, isLive: false })

        expect(total).to.equal(0)
        expect(data).to.have.lengthOf(0)
      }
    })

    it('Should search lives according to includeScheduledLive query param', async function () {
      const { name } = await servers[0].videos.get({ id: liveVideoUUID })

      for (const server of servers) {
        for (const includeScheduledLive of [ true, false ]) {
          const { total, data } = await server.search.advancedVideoSearch({ search: { search: name, includeScheduledLive } })

          expect(total).to.equal(includeScheduledLive ? 1 : 0)
          expect(data.map(v => v.uuid)).to.deep.equal(includeScheduledLive ? [ liveVideoUUID ] : [])
        }
      }
    })

    it('Should update the live schedule', async function () {
      const newSchedule = new Date(Date.now() + 7200000).toISOString()

      await servers[0].live.update({
        videoId: liveVideoUUID,
        fields: {
          schedules: [ { startAt: newSchedule } ]
        }
      })

      await waitJobs(servers)

      const handle = servers[0].store.channel.name + '@' + servers[0].store.channel.host
      for (const server of servers) {
        const { total, data } = await server.videos.listByChannel({ handle, includeScheduledLive: true })

        expect(total).to.equal(1)
        expect(data).to.have.lengthOf(1)
        expect(data[0].liveSchedules[0].startAt).to.equal(newSchedule)
      }
    })

    it('Should not duplicate a live that has multiple schedules', async function () {
      const schedules = [
        { startAt: new Date(Date.now() + 3600000).toISOString() },
        { startAt: new Date(Date.now() + 7200000).toISOString() }
      ]

      await servers[0].live.update({ videoId: liveVideoUUID, fields: { schedules } })
      await waitJobs(servers)

      const handle = servers[0].store.channel.name + '@' + servers[0].store.channel.host

      for (const server of servers) {
        for (const sort of [ '-publishedAt', '-trending' ]) {
          const { total, data } = await server.videos.list({ includeScheduledLive: true, sort })

          expect(total).to.equal(1)
          expect(data).to.have.lengthOf(1)
          expect(data[0].uuid).to.equal(liveVideoUUID)
          expect(data[0].liveSchedules).to.have.lengthOf(2)
        }

        {
          const { total, data } = await server.videos.listByChannel({ handle, includeScheduledLive: true })

          expect(total).to.equal(1)
          expect(data).to.have.lengthOf(1)
        }
      }
    })

    it('Should not list scheduled lives of the past', async function () {
      const newSchedule = new Date(Date.now() - 1).toISOString()

      await servers[0].live.update({
        videoId: liveVideoUUID,
        fields: {
          schedules: [ { startAt: newSchedule } ]
        }
      })

      await waitJobs(servers)

      const handle = servers[0].store.channel.name + '@' + servers[0].store.channel.host
      for (const server of servers) {
        const { total, data } = await server.videos.listByChannel({ handle, includeScheduledLive: true })

        expect(total).to.equal(0)
        expect(data).to.have.lengthOf(0)
      }
    })

    it('Should delete the live schedule', async function () {
      await servers[0].live.update({
        videoId: liveVideoUUID,
        fields: {
          schedules: null
        }
      })

      await waitJobs(servers)

      for (const server of servers) {
        const video = await server.videos.get({ id: liveVideoUUID })

        expect(video.liveSchedules).to.have.lengthOf(0)
      }

      const live = await servers[0].live.get({ videoId: liveVideoUUID })
      expect(live.schedules).to.have.lengthOf(0)
    })

    it('Delete the live', async function () {
      await servers[0].videos.remove({ id: liveVideoUUID })
      await waitJobs(servers)
    })
  })

  describe('Live filters', function () {
    let ffmpegCommand: any
    let liveVideoId: string
    let vodVideoId: string

    before(async function () {
      this.timeout(240000)

      vodVideoId = (await servers[0].videos.quickUpload({ name: 'vod video' })).uuid

      const liveOptions = { name: 'live', privacy: VideoPrivacy.PUBLIC, channelId: servers[0].store.channel.id }
      const live = await commands[0].create({ fields: liveOptions })
      liveVideoId = live.uuid

      ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveVideoId })
      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)
      await waitJobs(servers)
    })

    it('Should only display lives', async function () {
      const { data, total } = await servers[0].videos.list({ isLive: true })

      expect(total).to.equal(1)
      expect(data).to.have.lengthOf(1)
      expect(data[0].name).to.equal('live')
    })

    it('Should not display lives', async function () {
      const { data, total } = await servers[0].videos.list({ isLive: false })

      expect(total).to.equal(1)
      expect(data).to.have.lengthOf(1)
      expect(data[0].name).to.equal('vod video')
    })

    it('Should display my lives', async function () {
      this.timeout(60000)

      await stopFfmpeg(ffmpegCommand)
      await waitJobs(servers)

      const { data } = await servers[0].videos.listMyVideos({ isLive: true })

      const result = data.every(v => v.isLive)
      expect(result).to.be.true
    })

    it('Should not display my lives', async function () {
      const { data } = await servers[0].videos.listMyVideos({ isLive: false })

      const result = data.every(v => !v.isLive)
      expect(result).to.be.true
    })

    after(async function () {
      await servers[0].videos.remove({ id: vodVideoId })
      await servers[0].videos.remove({ id: liveVideoId })
    })
  })

  describe('Stream checks', function () {
    let liveVideo: LiveVideo & VideoDetails
    let rtmpUrl: string

    before(function () {
      rtmpUrl = 'rtmp://' + servers[0].hostname + ':' + servers[0].rtmpPort + ''
    })

    async function createLiveWrapper (token?: string, channelId?: number) {
      const { uuid } = await commands[0].create({
        token,
        fields: {
          name: 'user live',
          channelId: channelId ?? servers[0].store.channel.id,
          privacy: VideoPrivacy.PUBLIC,
          saveReplay: false
        }
      })

      const live = await commands[0].get({ videoId: uuid })
      const video = await servers[0].videos.get({ id: uuid })

      return Object.assign(video, live)
    }

    it('Should not allow a stream without the appropriate path', async function () {
      this.timeout(60000)

      liveVideo = await createLiveWrapper()

      const command = sendRTMPStream({ rtmpBaseUrl: rtmpUrl + '/bad-live', streamKey: liveVideo.streamKey })
      await testFfmpegStreamError(command, true)
    })

    it('Should not allow a stream without the appropriate stream key', async function () {
      this.timeout(60000)

      const command = sendRTMPStream({ rtmpBaseUrl: rtmpUrl + '/live', streamKey: 'bad-stream-key' })
      await testFfmpegStreamError(command, true)
    })

    it('Should succeed with the correct params and list the live', async function () {
      this.timeout(60000)

      const command = sendRTMPStream({ rtmpBaseUrl: rtmpUrl + '/live', streamKey: liveVideo.streamKey })

      try {
        await waitUntilLivePublishedOnAllServers(servers, liveVideo.uuid)

        for (const server of servers) {
          const { total, data } = await server.videos.list()

          expect(total).to.equal(1)
          expect(data).to.have.lengthOf(1)

          const video = data[0]
          expect(video.name).to.equal('user live')
          expect(video.isLive).to.be.true
        }
      } finally {
        // Don't leak the ffmpeg process in the next tests if an assertion above failed
        await stopFfmpeg(command)
      }
    })

    it('Should not allow a stream on a live that was blacklisted', async function () {
      this.timeout(60000)

      liveVideo = await createLiveWrapper()

      await servers[0].blacklist.add({ videoId: liveVideo.uuid })

      const command = sendRTMPStream({ rtmpBaseUrl: rtmpUrl + '/live', streamKey: liveVideo.streamKey })
      await testFfmpegStreamError(command, true)
    })

    it('Should not allow a stream on if the owner has been blocked', async function () {
      this.timeout(60000)

      const { token, userId, userChannelId } = await servers[0].users.generate('user1')
      liveVideo = await createLiveWrapper(token, userChannelId)

      await servers[0].users.banUser({ userId })

      const command = sendRTMPStream({ rtmpBaseUrl: rtmpUrl + '/live', streamKey: liveVideo.streamKey })
      await testFfmpegStreamError(command, true)
    })

    it('Should stop the stream of the owner when blocking them', async function () {
      this.timeout(120000)

      const { token, userId, userChannelId } = await servers[0].users.generate('user_streaming_blocked')
      liveVideo = await createLiveWrapper(token, userChannelId)

      const command = sendRTMPStream({ rtmpBaseUrl: rtmpUrl + '/live', streamKey: liveVideo.streamKey })
      await commands[0].waitUntilPublished({ videoId: liveVideo.uuid })

      await servers[0].users.banUser({ userId })

      await testFfmpegStreamError(command, true)
    })

    it('Should not allow a stream on a live that was deleted', async function () {
      this.timeout(60000)

      liveVideo = await createLiveWrapper()

      await servers[0].videos.remove({ id: liveVideo.uuid })

      const command = sendRTMPStream({ rtmpBaseUrl: rtmpUrl + '/live', streamKey: liveVideo.streamKey })
      await testFfmpegStreamError(command, true)
    })
  })

  describe('Live transcoding', function () {
    let liveVideoId: string
    let sqlCommandServer1: SQLCommand

    async function createLiveWrapper (saveReplay: boolean) {
      const liveAttributes = {
        name: 'live video',
        channelId: servers[0].store.channel.id,
        privacy: VideoPrivacy.PUBLIC,
        saveReplay,
        replaySettings: saveReplay
          ? { privacy: VideoPrivacy.PUBLIC }
          : undefined
      }

      const { uuid } = await commands[0].create({ fields: liveAttributes })
      return uuid
    }

    function updateConf (resolutions: number[]) {
      return servers[0].config.enableLive({
        allowReplay: true,
        resolutions,
        transcoding: true,
        maxDuration: -1
      })
    }

    before(async function () {
      sqlCommandServer1 = new SQLCommand(servers[0])
    })

    it('Should enable transcoding without additional resolutions', async function () {
      this.timeout(120000)

      await updateConf([])
      liveVideoId = await createLiveWrapper(false)

      const ffmpegCommand = await commands[0].sendRTMPStreamInVideo({ videoId: liveVideoId })
      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)
      await waitJobs(servers)

      await testLiveVideoResolutions({
        originServer: servers[0],
        sqlCommand: sqlCommandServer1,
        servers,
        liveVideoId,
        resolutions: [ 720 ],
        transcoded: true
      })

      await stopFfmpeg(ffmpegCommand)
    })

    it('Should enable transcoding with some resolutions', async function () {
      this.timeout(240000)

      const resolutions = [ 240, 480 ]
      await updateConf(resolutions)
      liveVideoId = await createLiveWrapper(false)

      const ffmpegCommand = await commands[0].sendRTMPStreamInVideo({ videoId: liveVideoId })
      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)
      await waitJobs(servers)

      await testLiveVideoResolutions({
        originServer: servers[0],
        sqlCommand: sqlCommandServer1,
        servers,
        liveVideoId,
        resolutions: resolutions.concat([ 720 ]),
        transcoded: true
      })

      await stopFfmpeg(ffmpegCommand)
    })

    it('Should correctly set the appropriate bitrate depending on the input', async function () {
      this.timeout(120000)

      liveVideoId = await createLiveWrapper(false)

      const ffmpegCommand = await commands[0].sendRTMPStreamInVideo({
        videoId: liveVideoId,
        fixtureName: 'video_short.mp4',
        copyCodecs: true
      })
      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)
      await waitJobs(servers)

      const video = await servers[0].videos.get({ id: liveVideoId })

      const masterPlaylist = video.streamingPlaylists[0].playlistUrl
      const probe = await ffprobePromise(masterPlaylist, { disableFormatWhitelist: true })

      const videoStreams = probe.streams.filter(s => s.codec_type === 'video')
      expect(videoStreams).to.have.lengthOf(3)

      const bitrates = videoStreams.map(s => parseInt(s.tags.variant_bitrate))
      for (const bitrate of bitrates) {
        expect(bitrate).to.exist
        expect(isNaN(bitrate)).to.be.false
        expect(bitrate).to.be.below(61_000_000) // video_short.mp4 bitrate
      }

      await stopFfmpeg(ffmpegCommand)
    })

    it('Should enable transcoding with some resolutions and correctly save them', async function () {
      this.timeout(500_000)

      const resolutions = [ 240, 360, 720 ]

      await updateConf(resolutions)
      liveVideoId = await createLiveWrapper(true)

      const ffmpegCommand = await commands[0].sendRTMPStreamInVideo({ videoId: liveVideoId, fixtureName: 'video_short2.webm' })
      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)
      await waitJobs(servers)

      await testLiveVideoResolutions({
        originServer: servers[0],
        sqlCommand: sqlCommandServer1,
        servers,
        liveVideoId,
        resolutions,
        transcoded: true
      })

      await stopFfmpeg(ffmpegCommand)
      await commands[0].waitUntilEnded({ videoId: liveVideoId })

      await waitJobs(servers)

      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)

      const maxBitrateLimits = {
        720: 6350 * 1000, // 60FPS
        360: 1100 * 1000,
        240: 600 * 1000,
        0: 170 * 1000
      }

      const minBitrateLimits = {
        720: 4650 * 1000,
        360: 850 * 1000,
        240: 400 * 1000,
        0: 100 * 1000
      }

      for (const server of servers) {
        const video = await server.videos.get({ id: liveVideoId })

        expect(video.state.id).to.equal(VideoState.PUBLISHED)
        expect(video.duration).to.be.greaterThan(1)
        expect(video.aspectRatio).to.equal(1.7778)
        expect(video.files).to.have.lengthOf(0)

        const hlsPlaylist = video.streamingPlaylists.find(s => s.type === VideoStreamingPlaylistType.HLS)
        await makeRawRequest({ url: hlsPlaylist.playlistUrl, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url: hlsPlaylist.segmentsSha256Url, expectedStatus: HttpStatusCode.OK_200 })

        // We should have generated random filenames
        expect(basename(hlsPlaylist.playlistUrl)).to.not.equal('master.m3u8')
        expect(basename(hlsPlaylist.segmentsSha256Url)).to.not.equal('segments-sha256.json')

        const resolutionsAndAudio = [ VideoResolution.H_NOVIDEO, ...resolutions ]
        expect(hlsPlaylist.files).to.have.lengthOf(resolutionsAndAudio.length)

        for (const resolution of resolutionsAndAudio) {
          const file = hlsPlaylist.files.find(f => f.resolution.id === resolution)

          expect(file).to.exist
          expect(file.size).to.be.greaterThan(1)

          if (resolution >= 720) {
            expect(file.fps).to.be.approximately(60, 10)
          } else if (resolution === VideoResolution.H_NOVIDEO) {
            expect(file.fps).to.equal(0)
          } else {
            expect(file.fps).to.be.approximately(30, 3)
          }

          const filename = basename(file.fileUrl)
          expect(filename).to.not.contain(video.uuid)

          const segmentPath = servers[0].servers.buildDirectory(join('streaming-playlists', 'hls', video.uuid, filename))

          const probe = await ffprobePromise(segmentPath)

          expect(probe.format.bit_rate).to.be.below(maxBitrateLimits[resolution])
          expect(probe.format.bit_rate).to.be.at.least(minBitrateLimits[resolution])

          await makeRawRequest({ url: file.torrentUrl, expectedStatus: HttpStatusCode.OK_200 })
          await makeRawRequest({ url: file.fileUrl, expectedStatus: HttpStatusCode.OK_200 })
        }
      }
    })

    it('Should not generate an upper resolution than original file', async function () {
      this.timeout(500_000)

      const resolutions = [ 240, 480 ]
      await updateConf(resolutions)

      await servers[0].config.updateExistingConfig({
        newConfig: {
          live: {
            transcoding: {
              alwaysTranscodeOriginalResolution: false
            }
          }
        }
      })

      liveVideoId = await createLiveWrapper(true)

      const ffmpegCommand = await commands[0].sendRTMPStreamInVideo({ videoId: liveVideoId, fixtureName: 'video_short2.webm' })
      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)
      await waitJobs(servers)

      await testLiveVideoResolutions({
        originServer: servers[0],
        sqlCommand: sqlCommandServer1,
        servers,
        liveVideoId,
        resolutions,
        transcoded: true
      })

      await stopFfmpeg(ffmpegCommand)
      await commands[0].waitUntilEnded({ videoId: liveVideoId })

      await waitJobs(servers)

      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)

      const video = await servers[0].videos.get({ id: liveVideoId })
      const hlsFiles = video.streamingPlaylists[0].files

      const resolutionsWithAudio = [ VideoResolution.H_NOVIDEO, ...resolutions ]

      expect(video.files).to.have.lengthOf(0)
      expect(hlsFiles).to.have.lengthOf(resolutionsWithAudio.length)

      expect(getAllFiles(video).map(f => f.resolution.id)).to.have.members(resolutionsWithAudio)
    })

    it('Should only keep the original resolution if all resolutions are disabled', async function () {
      this.timeout(600_000)

      await updateConf([])
      liveVideoId = await createLiveWrapper(true)

      const ffmpegCommand = await commands[0].sendRTMPStreamInVideo({ videoId: liveVideoId, fixtureName: 'video_short2.webm' })
      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)
      await waitJobs(servers)

      await testLiveVideoResolutions({
        originServer: servers[0],
        sqlCommand: sqlCommandServer1,
        servers,
        liveVideoId,
        resolutions: [ 720 ],
        transcoded: true
      })

      await stopFfmpeg(ffmpegCommand)
      await commands[0].waitUntilEnded({ videoId: liveVideoId })

      await waitJobs(servers)

      await waitUntilLivePublishedOnAllServers(servers, liveVideoId)

      const video = await servers[0].videos.get({ id: liveVideoId })
      const hlsFiles = video.streamingPlaylists[0].files

      expect(video.files).to.have.lengthOf(0)

      expect(hlsFiles).to.have.lengthOf(2)
      expect(hlsFiles.map(f => f.resolution.id)).to.have.members([ VideoResolution.H_720P, VideoResolution.H_NOVIDEO ])
    })

    after(async function () {
      await sqlCommandServer1.cleanup()
    })
  })

  describe('After a server restart', function () {
    let liveVideoId: string
    let liveVideoReplayId: string
    let permanentLiveVideoReplayId: string

    let permanentLiveReplayName: string

    let beforeServerRestart: Date

    async function createLiveWrapper (options: { saveReplay: boolean, permanent: boolean }) {
      const { uuid } = await commands[0].create({
        fields: {
          name: 'live video',
          channelId: servers[0].store.channel.id,
          privacy: VideoPrivacy.PUBLIC,
          saveReplay: options.saveReplay,
          permanentLive: options.permanent
        }
      })
      return uuid
    }

    before(async function () {
      this.timeout(600_000)

      liveVideoId = await createLiveWrapper({ saveReplay: false, permanent: false })
      liveVideoReplayId = await createLiveWrapper({ saveReplay: true, permanent: false })
      permanentLiveVideoReplayId = await createLiveWrapper({ saveReplay: true, permanent: true })

      await Promise.all([
        commands[0].sendRTMPStreamInVideo({ videoId: liveVideoId }),
        commands[0].sendRTMPStreamInVideo({ videoId: permanentLiveVideoReplayId }),
        commands[0].sendRTMPStreamInVideo({ videoId: liveVideoReplayId })
      ])

      await Promise.all([
        commands[0].waitUntilPublished({ videoId: liveVideoId }),
        commands[0].waitUntilPublished({ videoId: permanentLiveVideoReplayId }),
        commands[0].waitUntilPublished({ videoId: liveVideoReplayId })
      ])

      for (const videoUUID of [ liveVideoId, liveVideoReplayId, permanentLiveVideoReplayId ]) {
        await commands[0].waitUntilSegmentGeneration({
          server: servers[0],
          videoUUID,
          playlistNumber: 0,
          segment: 2
        })
      }

      {
        const video = await servers[0].videos.get({ id: permanentLiveVideoReplayId })
        permanentLiveReplayName = video.name + ' - ' + new Date(video.publishedAt).toLocaleString()
      }

      await killallServers([ servers[0] ])

      beforeServerRestart = new Date()
      await servers[0].run()

      await wait(5000)
      await waitJobs(servers)
    })

    it('Should cleanup lives', async function () {
      this.timeout(60000)

      await commands[0].waitUntilEnded({ videoId: liveVideoId })
      await commands[0].waitUntilWaiting({ videoId: permanentLiveVideoReplayId })
    })

    it('Should save a non permanent live replay', async function () {
      this.timeout(240000)

      await commands[0].waitUntilPublished({ videoId: liveVideoReplayId })

      const session = await commands[0].getReplaySession({ videoId: liveVideoReplayId })
      expect(session.endDate).to.exist
      expect(new Date(session.endDate)).to.be.above(beforeServerRestart)
    })

    it('Should have saved a permanent live replay', async function () {
      this.timeout(120000)

      const { data } = await servers[0].videos.listMyVideos({ sort: '-publishedAt' })
      expect(data.find(v => v.name === permanentLiveReplayName)).to.exist
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
