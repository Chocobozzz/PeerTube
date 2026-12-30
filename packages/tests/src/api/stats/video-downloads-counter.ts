/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  makeRawRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  waitJobs
} from '@peertube/peertube-server-commands'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'

describe('Test video downloads stats', function () {
  let servers: PeerTubeServer[]
  let videoId: string
  let remoteVideoId: string

  async function processStats () {
    for (const server of servers) {
      await server.debug.sendCommand({ body: { command: 'process-video-stats-buffer' } })
    }

    await waitJobs(servers)
  }

  for (const sendVideoStatistics of [ false, true ]) {
    const env = { EXPERIMENTAL_SEND_VIDEO_STATISTICS: `${sendVideoStatistics}` }

    describe(`With video statistics activity ${sendVideoStatistics ? 'enabled' : 'disabled'}`, function () {
      before(async function () {
        this.timeout(120000)

        servers = await createMultipleServers(2, {}, { env })
        await setAccessTokensToServers(servers)

        await doubleFollow(servers[0], servers[1])

        await servers[0].config.enableMinimumTranscoding()

        {
          const { uuid } = await servers[0].videos.quickUpload({ name: 'video' })
          videoId = uuid
        }

        {
          const { uuid } = await servers[1].videos.quickUpload({ name: 'remote video' })
          remoteVideoId = uuid
        }

        await waitJobs(servers)
      })

      it('Should count web video downloads', async function () {
        const video = await servers[0].videos.get({ id: remoteVideoId })
        await makeRawRequest({ url: video.files[0].fileDownloadUrl, expectedStatus: HttpStatusCode.OK_200 })

        await processStats()

        for (const server of servers) {
          const video = await server.videos.get({ id: remoteVideoId })
          expect(video.downloads).to.equal(1)
        }
      })

      it('Should count hls downloads', async function () {
        const video = await servers[0].videos.get({ id: videoId })
        await makeRawRequest({ url: video.streamingPlaylists[0].files[0].fileDownloadUrl, expectedStatus: HttpStatusCode.OK_200 })

        await processStats()

        for (const server of servers) {
          const video = await server.videos.get({ id: videoId })
          expect(video.downloads).to.equal(1)
        }
      })

      it('Should count generated download', async function () {
        const video = await servers[0].videos.get({ id: videoId })
        const videoFileIds = [ video.files[0].id ]

        await servers[0].videos.generateDownload({ videoId, videoFileIds, xForwardedFor: '0.0.0.2,127.0.0.1' })

        await processStats()

        for (const server of servers) {
          const video = await server.videos.get({ id: videoId })
          expect(video.downloads).to.equal(2)
        }
      })

      it('Should count downloads of the same IP only once', async function () {
        const video = await servers[0].videos.get({ id: videoId })
        const fileDownloadUrl = video.streamingPlaylists[0].files[0].fileDownloadUrl

        await makeRawRequest({ url: fileDownloadUrl, expectedStatus: HttpStatusCode.OK_200 })
        await makeRawRequest({ url: fileDownloadUrl, range: 'bytes=0-10', expectedStatus: HttpStatusCode.PARTIAL_CONTENT_206 })
        await makeRawRequest({
          url: fileDownloadUrl,
          headers: { 'X-Forwarded-For': '0.0.0.2,127.0.0.1' },
          expectedStatus: HttpStatusCode.OK_200
        })

        await servers[0].videos.generateDownload({ videoId, videoFileIds: [ video.files[0].id ], xForwardedFor: '0.0.0.2,127.0.0.1' })

        await processStats()

        for (const server of servers) {
          const video = await server.videos.get({ id: videoId })
          expect(video.downloads).to.equal(2)
        }
      })

      it('Should count remote download', async function () {
        const video = await servers[1].videos.get({ id: videoId })
        const videoFileIds = [ video.files[0].id ]

        await servers[1].videos.generateDownload({ videoId, videoFileIds })
        await waitJobs(servers)

        await servers[0].debug.sendCommand({ body: { command: 'process-video-stats-buffer' } })
        await waitJobs(servers)

        for (const server of servers) {
          const video = await server.videos.get({ id: videoId })
          expect(video.downloads).to.equal(3)
        }
      })

      it('Should return time-series for downloads stats', async function () {
        await wait(6000)

        const now = new Date()
        const twoHoursAgo = new Date()
        twoHoursAgo.setHours(twoHoursAgo.getHours() - 4)

        const { data } = await servers[0].videoStats.getTimeserieStats({
          videoId,
          metric: 'downloads',
          startDate: twoHoursAgo,
          endDate: now
        })

        expect(data.reduce((sum, point) => sum + point.value, 0)).to.equal(3)
      })

      it('Should count downloads once in time-series', async function () {
        const sqlCommand = new SQLCommand(servers[0])

        // January 2024, in the timezone of the server
        const buildDate = (day: number, hour = 0) => new Date(2024, 0, day, hour)

        const getTimeserie = async (startDate: Date, endDate: Date) => {
          const { groupInterval, data } = await servers[0].videoStats.getTimeserieStats({
            videoId,
            metric: 'downloads',
            startDate,
            endDate
          })

          const dates = data.map(d => d.date)
          expect(dates).to.have.lengthOf(new Set(dates).size)

          return {
            groupInterval,
            points: data.filter(d => d.value !== 0)
              .map(d => ({ date: new Date(d.date).toISOString(), value: d.value }))
          }
        }

        // Hourly stats start exactly at the beginning of the hour
        for (const { hour, downloads } of [ { hour: 10, downloads: 3 }, { hour: 11, downloads: 4 } ]) {
          await sqlCommand.createVideoStat({ uuid: videoId, views: 0, downloads, startDate: buildDate(10, hour).toISOString() })
        }

        await sqlCommand.cleanup()

        expect(await getTimeserie(buildDate(10, 8), buildDate(10, 12))).to.deep.equal({
          groupInterval: '10 minutes',
          points: [
            { date: buildDate(10, 10).toISOString(), value: 3 },
            { date: buildDate(10, 11).toISOString(), value: 4 }
          ]
        })

        expect(await getTimeserie(buildDate(1), buildDate(20))).to.deep.equal({
          groupInterval: '1 day',
          points: [ { date: buildDate(10).toISOString(), value: 7 } ]
        })
      })

      after(async function () {
        await cleanupTests(servers)
      })
    })
  }
})
