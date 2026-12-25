/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { HttpStatusCode } from '@peertube/peertube-models'
import { buildAbsoluteFixturePath } from '@peertube/peertube-node-utils'
import { cleanupTests, PeerTubeServer, waitJobs } from '@peertube/peertube-server-commands'
import { addAudioTrack, createAudioTrackServers, listAudioTracks } from '@tests/shared/audio-tracks.js'
import { downloadZIP, findVideoObjectInOutbox, parseAPOutbox } from '@tests/shared/import-export.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'
import { stat } from 'fs/promises'

describe('Test video audio tracks quota', function () {
  let servers: PeerTubeServer[]

  before(async function () {
    this.timeout(120000)

    ;({ servers } = await createAudioTrackServers())
  })

  describe('Quota and storage', function () {
    let userId: number
    let token: string
    let videoUUID: string

    // Without the audio track
    let videoSize: number
    let trackSize: number

    before(async function () {
      this.timeout(120000)

      ;({ userId, token } = await servers[0].users.generate('quota_user'))

      const { uuid } = await servers[0].videos.quickUpload({ name: 'quota video', token })
      videoUUID = uuid
      await waitJobs(servers)

      videoSize = (await servers[0].users.getMyQuotaUsed({ token })).videoQuotaUsed
    })

    it('Should count the file that is waiting for its transcoding in the quota', async function () {
      this.timeout(60000)

      const { size: inputSize } = await stat(buildAbsoluteFixturePath('sample.ogg'))

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'fr', fixture: 'sample.ogg', token })

        const { videoQuotaUsed } = await servers[0].users.getMyQuotaUsed({ token })
        expect(videoQuotaUsed).to.equal(videoSize + inputSize)
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)
    })

    it('Should count the audio tracks in the quota', async function () {
      const { data: [ audioTrack ] } = await servers[0].audioTracks.list({ videoId: videoUUID })
      trackSize = audioTrack.size

      const { videoQuotaUsed, videoQuotaUsedDaily } = await servers[0].users.getMyQuotaUsed({ token })
      expect(videoQuotaUsed).to.equal(videoSize + trackSize)
      expect(videoQuotaUsedDaily).to.equal(videoSize + trackSize)
    })

    it('Should count an audio track in the daily quota of the day of its upload', async function () {
      const sqlCommand = new SQLCommand(servers[0])
      const threeDays = 1000 * 3600 * 24 * 3

      try {
        await sqlCommand.setVideoField(videoUUID, 'createdAt', new Date(Date.now() - threeDays).toISOString())
      } finally {
        await sqlCommand.cleanup()
      }

      const { videoQuotaUsed, videoQuotaUsedDaily } = await servers[0].users.getMyQuotaUsed({ token })
      expect(videoQuotaUsed).to.equal(videoSize + trackSize)
      expect(videoQuotaUsedDaily).to.equal(trackSize)
    })

    it('Should count the audio tracks in the size of the video files', async function () {
      const getTotalSize = async () => {
        const { totalLocalVideoFilesSize } = await servers[0].stats.get({ useCache: false })

        return totalLocalVideoFilesSize
      }

      const before = await getTotalSize()
      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'fr', token })
      expect(await getTotalSize()).to.equal(before - trackSize)

      const { videoQuotaUsed } = await servers[0].users.getMyQuotaUsed({ token })
      expect(videoQuotaUsed).to.equal(videoSize)

      await addAudioTrack(servers, { videoId: videoUUID, language: 'fr', token, fixture: 'sample.ogg' })
    })

    it('Should check the size of the audio tracks when a user duplicates the video', async function () {
      this.timeout(60000)

      await servers[0].users.update({ userId, videoQuota: 2 * videoSize + trackSize + 1 })
      await servers[0].videos.duplicate({ id: videoUUID, token, expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413 })

      await servers[0].users.update({ userId, videoQuota: 2 * videoSize + 2 * trackSize + 1 })
      const { uuid } = await servers[0].videos.duplicate({ id: videoUUID, token })
      await waitJobs(servers)

      const { videoQuotaUsed } = await servers[0].users.getMyQuotaUsed({ token })
      expect(videoQuotaUsed).to.equal(2 * videoSize + 2 * trackSize)

      await servers[0].videos.remove({ id: uuid })
      await waitJobs(servers)
    })

    it('Should count the file that is waiting for its transcoding for a new owner, but not for a copy', async function () {
      this.timeout(120000)

      const { size: inputSize } = await stat(buildAbsoluteFixturePath('sample.ogg'))
      const { userId: receiverId, userChannelId: channelId } = await servers[0].users.generate('quota_pending')

      let copyUUID: string

      await servers[0].jobs.pauseJobQueue()

      try {
        await servers[0].audioTracks.add({ videoId: videoUUID, language: 'de', fixture: 'sample.ogg', token })

        await servers[0].users.update({ userId: receiverId, videoQuota: videoSize + trackSize + 1 })
        await servers[0].videos.update({
          id: videoUUID,
          attributes: { channelId },
          expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413
        })

        await servers[0].users.update({ userId, videoQuota: 2 * videoSize + 2 * trackSize + inputSize + 1 })
        ;({ uuid: copyUUID } = await servers[0].videos.duplicate({ id: videoUUID, token }))

        await servers[0].users.update({ userId, videoQuota: -1 })
      } finally {
        await servers[0].jobs.resumeJobQueue()
      }

      await waitJobs(servers)

      await servers[0].audioTracks.delete({ videoId: videoUUID, language: 'de', token })
      await servers[0].videos.remove({ id: copyUUID })
      await waitJobs(servers)
    })

    it('Should check the size of the audio tracks when a user receives the video', async function () {
      this.timeout(60000)

      const { userId: receiverId, token: receiverToken, userChannelId: channelId } = await servers[0].users.generate('quota_receiver')

      await servers[0].changeOwnership.createVideo({ videoId: videoUUID, username: 'quota_receiver', token })
      const { data: [ { id: ownershipId } ] } = await servers[0].changeOwnership.listVideos({ token: receiverToken })

      await servers[0].users.update({ userId: receiverId, videoQuota: videoSize + 1 })
      await servers[0].changeOwnership.acceptVideo({
        ownershipId,
        channelId,
        token: receiverToken,
        expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413
      })

      // Moderators can also move the video in the channel of another user
      await servers[0].changeOwnership.deleteVideo({ ownershipId, token })
      await servers[0].videos.update({
        id: videoUUID,
        attributes: { channelId },
        expectedStatus: HttpStatusCode.PAYLOAD_TOO_LARGE_413
      })

      await servers[0].users.update({ userId: receiverId, videoQuota: videoSize + trackSize + 1 })
      await servers[0].videos.update({ id: videoUUID, attributes: { channelId } })

      const { videoQuotaUsed } = await servers[0].users.getMyQuotaUsed({ token: receiverToken })
      expect(videoQuotaUsed).to.equal(videoSize + trackSize)
    })
  })

  describe('Other features', function () {
    let userId: number
    let token: string

    before(async function () {
      ;({ userId, token } = await servers[0].users.generate('features_user'))
    })

    async function uploadWithTrack (name: string) {
      const { uuid } = await servers[0].videos.quickUpload({ name, token })
      await waitJobs(servers)

      await addAudioTrack(servers, { videoId: uuid, language: 'fr', token, fixture: 'sample.ogg' })
      expect(await listAudioTracks(servers, uuid)).to.have.lengthOf(1)

      return uuid
    }

    async function expectWithoutTracks (videoId: string) {
      for (const server of servers) {
        expect(await server.audioTracks.list({ videoId })).to.deep.equal({ total: 0, data: [] })
      }
    }

    it('Should delete the audio tracks when the file of the video is replaced', async function () {
      this.timeout(120000)

      await servers[0].config.enableFileUpdate()
      const videoId = await uploadWithTrack('replace')

      await servers[0].videos.replaceSourceFile({ videoId, token, fixture: 'video_short_360p.mp4' })
      await waitJobs(servers)

      await expectWithoutTracks(videoId)
    })

    it('Should delete the audio tracks when the video is edited in the studio', async function () {
      this.timeout(120000)

      await servers[0].config.enableStudio()
      const videoId = await uploadWithTrack('studio')

      await servers[0].videoStudio.createEditionTasks({ videoId, token, tasks: [ { name: 'cut', options: { start: 1, end: 3 } } ] })
      await waitJobs(servers)

      await expectWithoutTracks(videoId)
    })

    it('Should not have links to the audio tracks in the archive of the user', async function () {
      this.timeout(120000)

      await uploadWithTrack('export')

      await servers[0].config.enableUserExport()
      await servers[0].userExports.request({ userId, withVideoFiles: false })
      await servers[0].userExports.waitForCreation({ userId })

      const outbox = await parseAPOutbox(await downloadZIP(servers[0], userId))
      const { object } = findVideoObjectInOutbox(outbox, 'export')

      expect(object.audioTrack).to.deep.equal([])

      await servers[0].userExports.deleteAllArchives({ userId })
    })

    it('Should automatically block the video of a user when an audio track is added', async function () {
      this.timeout(120000)

      const { uuid } = await servers[0].videos.quickUpload({ name: 'auto block', token })
      await waitJobs(servers)

      await servers[0].config.enableAutoBlacklist()

      try {
        await addAudioTrack(servers, { videoId: uuid, language: 'fr', token, fixture: 'sample.ogg' })

        const video = await servers[0].videos.getWithToken({ id: uuid })
        expect(video.blacklisted).to.be.true
      } finally {
        await servers[0].config.disableAutoBlacklist()
      }

      await servers[0].videos.remove({ id: uuid })
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
