/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { ServerHookName, VideoPlaylistPrivacy, VideoPrivacy } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  doubleFollow,
  killallServers,
  PeerTubeServer,
  PluginsCommand,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  stopFfmpeg,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'
import { readFile } from 'fs/promises'

describe('Test plugin action hooks', function () {
  let servers: PeerTubeServer[]
  let videoUUID: string
  let threadId: number

  function checkHook (hook: ServerHookName, strictCount = true, count = 1) {
    return servers[0].servers.waitUntilLog('Run hook ' + hook, count, strictCount)
  }

  async function countLogs (str: string) {
    const content = await readFile(servers[0].servers.buildDirectory(servers[0].storage.logsDirectory + '/peertube.log'), 'utf-8')

    return content.match(new RegExp(str, 'g'))?.length ?? 0
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)
    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    await servers[0].plugins.install({ path: PluginsCommand.getPluginTestPath() })

    await killallServers([ servers[0] ])

    await servers[0].run({
      live: {
        enabled: true
      }
    })

    await servers[0].config.enableFileUpdate()

    await doubleFollow(servers[0], servers[1])
  })

  describe('Application hooks', function () {
    it('Should run action:application.listening', async function () {
      await checkHook('action:application.listening')
    })
  })

  describe('Videos hooks', function () {
    it('Should run action:api.video.uploaded', async function () {
      const { uuid } = await servers[0].videos.upload({ attributes: { name: 'video' } })
      videoUUID = uuid

      await checkHook('action:api.video.uploaded')
    })

    it('Should run action:api.video.updated', async function () {
      await servers[0].videos.update({ id: videoUUID, attributes: { name: 'video updated' } })

      await checkHook('action:api.video.updated')
    })

    it('Should run action:api.video.viewed', async function () {
      await servers[0].views.simulateView({ id: videoUUID })

      await checkHook('action:api.video.viewed')
    })

    it('Should run action:api.video.duplicated', async function () {
      this.timeout(120_000)

      await servers[0].config.enableMinimumTranscoding()
      await servers[0].config.enableStudio()
      await waitJobs(servers)

      await servers[0].videoStudio.createEditionTasks({
        videoId: videoUUID,
        tasks: [ { name: 'cut', options: { start: 1 } } ],
        saveAsNewVideo: true
      })

      await checkHook('action:api.video.duplicated')
      await waitJobs(servers)

      await servers[0].config.disableTranscoding()
    })

    it('Should run action:api.video.file-updated', async function () {
      await servers[0].videos.replaceSourceFile({ videoId: videoUUID, fixture: 'video_short.mp4' })

      await checkHook('action:api.video.file-updated')
    })

    it('Should run action:api.video.deleted', async function () {
      await servers[0].videos.remove({ id: videoUUID })

      await checkHook('action:api.video.deleted')
    })

    after(async function () {
      const { uuid } = await servers[0].videos.quickUpload({ name: 'video' })
      videoUUID = uuid
    })
  })

  describe('Video channel hooks', function () {
    const channelName = 'my_super_channel'

    it('Should run action:api.video-channel.created', async function () {
      await servers[0].channels.create({ attributes: { name: channelName } })

      await checkHook('action:api.video-channel.created')
    })

    it('Should run action:api.video-channel.updated', async function () {
      await servers[0].channels.update({ channelName, attributes: { displayName: 'my display name' } })

      await checkHook('action:api.video-channel.updated')
    })

    it('Should run action:api.video-channel.updated on avatar and banner updates', async function () {
      await servers[0].channels.updateImage({ channelName, fixture: 'avatar.png', type: 'avatar' })
      await checkHook('action:api.video-channel.updated', true, 2)

      await servers[0].channels.updateImage({ channelName, fixture: 'banner.jpg', type: 'banner' })
      await checkHook('action:api.video-channel.updated', true, 3)

      await servers[0].channels.deleteImage({ channelName, type: 'avatar' })
      await checkHook('action:api.video-channel.updated', true, 4)

      await servers[0].channels.deleteImage({ channelName, type: 'banner' })
      await checkHook('action:api.video-channel.updated', true, 5)
    })

    it('Should run action:api.video-channel.deleted', async function () {
      await servers[0].channels.delete({ channelName })

      await checkHook('action:api.video-channel.deleted')
    })
  })

  describe('Live hooks', function () {
    it('Should run action:api.live-video.created', async function () {
      const attributes = {
        name: 'live',
        privacy: VideoPrivacy.PUBLIC,
        channelId: servers[0].store.channel.id
      }

      await servers[0].live.create({ fields: attributes })

      await checkHook('action:api.live-video.created')
    })

    it('Should run action:live.video.state.updated', async function () {
      this.timeout(60000)

      const attributes = {
        name: 'live',
        privacy: VideoPrivacy.PUBLIC,
        channelId: servers[0].store.channel.id
      }

      const { uuid: liveVideoId } = await servers[0].live.create({ fields: attributes })
      const ffmpegCommand = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveVideoId })
      await servers[0].live.waitUntilPublished({ videoId: liveVideoId })
      await waitJobs(servers)

      await checkHook('action:live.video.state.updated', true, 1)
      await checkHook('action:live.video.segment.created', false, 1)

      await stopFfmpeg(ffmpegCommand)
      await servers[0].live.waitUntilEnded({ videoId: liveVideoId })
      await waitJobs(servers)

      await checkHook('action:live.video.state.updated', true, 2)
    })
  })

  describe('Comments hooks', function () {
    it('Should run action:api.video-thread.created', async function () {
      const created = await servers[0].comments.createThread({ videoId: videoUUID, text: 'thread' })
      threadId = created.id

      await checkHook('action:api.video-thread.created')
    })

    it('Should run action:api.video-comment-reply.created', async function () {
      await servers[0].comments.addReply({ videoId: videoUUID, toCommentId: threadId, text: 'reply' })

      await checkHook('action:api.video-comment-reply.created')
    })

    it('Should run action:api.video-comment.deleted', async function () {
      await servers[0].comments.delete({ videoId: videoUUID, commentId: threadId })

      await checkHook('action:api.video-comment.deleted')
    })
  })

  describe('Captions hooks', function () {
    it('Should run action:api.video-caption.created', async function () {
      await servers[0].captions.add({ videoId: videoUUID, language: 'en', fixture: 'subtitle-good.srt' })

      await checkHook('action:api.video-caption.created')
    })

    it('Should run action:api.video-caption.deleted', async function () {
      await servers[0].captions.delete({ videoId: videoUUID, language: 'en' })

      await checkHook('action:api.video-caption.deleted')
    })
  })

  describe('Audio tracks hooks', function () {
    let audioTrackVideoUUID: string

    before(async function () {
      this.timeout(60000)

      await servers[0].config.enableMinimumTranscoding()

      const { uuid } = await servers[0].videos.quickUpload({ name: 'audio track' })
      audioTrackVideoUUID = uuid

      await waitJobs(servers)
    })

    it('Should run action:api.video-audio-track.created', async function () {
      await servers[0].audioTracks.add({ videoId: audioTrackVideoUUID, language: 'de', fixture: 'sample.ogg' })

      await checkHook('action:api.video-audio-track.created')
      await waitJobs(servers)
    })

    it('Should run action:api.video-audio-track.deleted', async function () {
      await servers[0].audioTracks.delete({ videoId: audioTrackVideoUUID, language: 'de' })

      await checkHook('action:api.video-audio-track.deleted')
    })

    after(async function () {
      await servers[0].config.disableTranscoding()
    })
  })

  describe('Users hooks', function () {
    let userId: number

    it('Should run action:api.user.registered', async function () {
      await servers[0].registrations.register({ username: 'registered_user' })

      await checkHook('action:api.user.registered')
    })

    it('Should run action:api.user.created', async function () {
      const user = await servers[0].users.create({ username: 'created_user' })
      userId = user.id

      await checkHook('action:api.user.created')
    })

    it('Should run action:api.user.oauth2-got-token', async function () {
      await servers[0].login.login({ user: { username: 'created_user' } })

      await checkHook('action:api.user.oauth2-got-token')
    })

    it('Should run action:api.user.blocked', async function () {
      await servers[0].users.banUser({ userId })

      await checkHook('action:api.user.blocked')
    })

    it('Should run action:api.user.unblocked', async function () {
      await servers[0].users.unbanUser({ userId })

      await checkHook('action:api.user.unblocked')
    })

    it('Should run action:api.user.updated', async function () {
      await servers[0].users.update({ userId, videoQuota: 50 })

      await checkHook('action:api.user.updated')
    })

    it('Should run action:api.user.deleted', async function () {
      await servers[0].users.remove({ userId })

      await checkHook('action:api.user.deleted')
    })

    it('Should run action:api.user.deleted upon delete me', async function () {
      const token = await servers[0].users.generateUserAndToken('delete_me_user')
      await servers[0].users.deleteMe({ token })

      await checkHook('action:api.user.deleted', true, 2)
    })
  })

  describe('Account hooks', function () {
    it('Should run action:api.account.updated', async function () {
      await servers[0].users.updateMe({ displayName: 'new display name' })

      await checkHook('action:api.account.updated')
    })

    it('Should not run action:api.account.updated when the account is not updated', async function () {
      await servers[0].users.updateMe({ autoPlayVideo: false })

      // The hook is not awaited by the controller
      await wait(1000)

      expect(await countLogs('Run hook action:api.account.updated')).to.equal(1)
    })

    it('Should run action:api.account.updated on avatar updates', async function () {
      await servers[0].users.updateMyAvatar({ fixture: 'avatar.png' })
      await checkHook('action:api.account.updated', true, 2)

      await servers[0].users.deleteMyAvatar()
      await checkHook('action:api.account.updated', true, 3)
    })
  })

  describe('Playlist hooks', function () {
    let playlistId: number
    let videoId: number

    before(async function () {
      {
        const { id } = await servers[0].playlists.create({
          attributes: {
            displayName: 'My playlist',
            privacy: VideoPlaylistPrivacy.PRIVATE
          }
        })
        playlistId = id
      }

      {
        const { id } = await servers[0].videos.upload({ attributes: { name: 'my super name' } })
        videoId = id
      }
    })

    it('Should run action:api.video-playlist-element.created', async function () {
      await servers[0].playlists.addElement({ playlistId, attributes: { videoId } })

      await checkHook('action:api.video-playlist-element.created')
    })
  })

  describe('Notification hook', function () {
    it('Should run action:notifier.notification.created', async function () {
      await checkHook('action:notifier.notification.created', false)
    })
  })

  describe('Activity Pub hooks', function () {
    let videoUUID: string

    it('Should run action:activity-pub.remote-video.created', async function () {
      this.timeout(30000)

      const { uuid } = await servers[1].videos.quickUpload({ name: 'remote video' })
      videoUUID = uuid

      await servers[0].servers.waitUntilLog('action:activity-pub.remote-video.created - AP remote video - video remote video')
    })

    it('Should run action:activity-pub.remote-video.updated', async function () {
      this.timeout(30000)

      await servers[1].videos.update({ id: videoUUID, attributes: { name: 'remote video updated' } })

      await servers[0].servers.waitUntilLog(
        'action:activity-pub.remote-video.updated - AP remote video updated - video remote video updated',
        1,
        false
      )
    })

    it('Should run action:activity-pub.remote-account.created', async function () {
      await servers[0].servers.waitUntilLog(
        `action:activity-pub.remote-account.created - AP root - account root@${servers[1].host} - avatars 0`
      )
    })

    it('Should run action:activity-pub.remote-video-channel.created', async function () {
      await servers[0].servers.waitUntilLog(
        `action:activity-pub.remote-video-channel.created - AP Main root channel - ` +
          `channel root_channel@${servers[1].host} of root@${servers[1].host} - banners 0`
      )
    })

    it('Should run action:activity-pub.remote-account.updated', async function () {
      this.timeout(30000)

      await servers[1].users.updateMe({ displayName: 'remote root' })
      await waitJobs(servers)

      await servers[0].servers.waitUntilLog(
        `action:activity-pub.remote-account.updated - AP remote root - account root@${servers[1].host} - avatars 0`
      )

      await servers[1].users.updateMyAvatar({ fixture: 'avatar.png' })
      await waitJobs(servers)

      await servers[0].servers.waitUntilLog(
        `action:activity-pub.remote-account.updated - AP remote root - account root@${servers[1].host} - avatars [1-9]`
      )
    })

    it('Should not run action:activity-pub.remote-account.updated if the profile did not change', async function () {
      this.timeout(30000)

      await servers[1].users.updateMe({ displayName: 'remote root' })
      await waitJobs(servers)

      expect(await countLogs('Run hook action:activity-pub.remote-account.updated')).to.equal(2)
    })

    it('Should run action:activity-pub.remote-video-channel.updated', async function () {
      this.timeout(30000)

      await servers[1].channels.update({ channelName: 'root_channel', attributes: { description: 'remote description' } })
      await waitJobs(servers)

      await servers[0].servers.waitUntilLog(
        `action:activity-pub.remote-video-channel.updated - AP Main root channel - ` +
          `channel root_channel@${servers[1].host} of root@${servers[1].host} - banners 0`
      )

      await servers[1].channels.updateImage({ channelName: 'root_channel', fixture: 'banner.jpg', type: 'banner' })
      await waitJobs(servers)

      await servers[0].servers.waitUntilLog(
        `action:activity-pub.remote-video-channel.updated - AP Main root channel - ` +
          `channel root_channel@${servers[1].host} of root@${servers[1].host} - banners [1-9]`
      )

      expect(await countLogs('Run hook action:activity-pub.remote-video-channel.updated')).to.equal(2)
    })
  })

  after(async function () {
    await cleanupTests(servers)
  })
})
