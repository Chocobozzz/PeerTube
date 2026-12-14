/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import {
  HttpStatusCode,
  LiveVideoLatencyMode,
  UserImportState,
  UserNotificationSettingValue,
  VideoAIUsage,
  VideoCommercialContent,
  VideoCommentPolicy,
  VideoCreateResult,
  VideoEmbedPrivacyPolicy,
  VideoExportJSON,
  VideoPlaylistPrivacy,
  VideoPlaylistType,
  VideoPrivacy,
  VideoRecommendationScope,
  VideoResolution,
  VideoState
} from '@peertube/peertube-models'
import { areMockObjectStorageTestsDisabled } from '@peertube/peertube-node-utils'
import { ObjectStorageCommand, PeerTubeServer, cleanupTests, waitJobs } from '@peertube/peertube-server-commands'
import { testAvatarSize, testImage } from '@tests/shared/checks.js'
import { prepareImportExportTests } from '@tests/shared/import-export.js'
import { MockSmtpServer } from '@tests/shared/mock-servers/mock-email.js'
import { completeCheckHlsPlaylist } from '@tests/shared/streaming-playlists.js'
import { completeVideoCheck } from '@tests/shared/videos.js'
import { expect } from 'chai'
import { readFile, writeFile } from 'fs/promises'
import JSZip from 'jszip'
import { join } from 'path'

function runTest (withObjectStorage: boolean) {
  let server: PeerTubeServer
  let remoteServer: PeerTubeServer
  let blockedServer: PeerTubeServer

  let noahToken: string

  let noahId: number

  const emails: object[] = []

  let externalVideo: VideoCreateResult
  let noahVideo: VideoCreateResult
  let mouskaVideo: VideoCreateResult

  let remoteNoahToken: string
  let remoteNoahId: number

  let noahVODNames: string[]

  let archivePath: string

  let objectStorage: ObjectStorageCommand

  let latestImportId: number

  before(async function () {
    this.timeout(240000)

    objectStorage = withObjectStorage
      ? new ObjectStorageCommand()
      : undefined
    ;({
      noahId,
      externalVideo,
      noahVideo,
      noahToken,
      server,
      remoteNoahId,
      remoteNoahToken,
      remoteServer,
      mouskaVideo,
      blockedServer,
      noahVODNames
    } = await prepareImportExportTests({ emails, objectStorage, withBlockedServer: true }))

    await blockedServer.videos.quickUpload({ name: 'blocked video' })
    await waitJobs([ blockedServer ])

    // Also add some blocks
    const blocks = [
      { account: 'mouska' },
      { account: 'root@' + blockedServer.host },
      { server: blockedServer.host }
    ]

    for (const toBlock of blocks) {
      await server.blocklist.addToMyBlocklist({ token: noahToken, ...toBlock })
    }

    // Add avatars
    await server.users.updateMyAvatar({ token: noahToken, fixture: 'avatar.png' })

    // Add password protected video
    await server.videos.upload({
      token: noahToken,
      attributes: {
        name: 'noah password video',
        privacy: VideoPrivacy.PASSWORD_PROTECTED,
        videoPasswords: [ 'password1', 'password2' ]
      }
    })
    noahVODNames.unshift('noah password video')

    // Add a video in watch later playlist
    await server.playlists.addElement({
      playlistId: (await server.playlists.getWatchLater({ token: noahToken, handle: 'noah' })).id,
      attributes: { videoId: noahVideo.uuid }
    })

    await remoteServer.playlists.addElement({
      playlistId: (await remoteServer.playlists.getWatchLater({ token: remoteNoahToken, handle: 'noah_remote' })).id,
      attributes: { videoId: mouskaVideo.uuid }
    })

    await waitJobs([ server, remoteServer, blockedServer ])

    // ---------------------------------------------------------------------------

    await server.userExports.request({ userId: noahId, withVideoFiles: true })
    await server.userExports.waitForCreation({ userId: noahId })

    archivePath = join(server.getDirectoryPath('tmp'), 'archive.zip')
    await server.userExports.downloadLatestArchive({ userId: noahId, destination: archivePath })
  })

  describe('Import process', function () {
    it('Should import an archive with video files', async function () {
      this.timeout(240000)

      const { userImport } = await remoteServer.userImports.importArchive({
        fixture: archivePath,
        userId: remoteNoahId
      })
      latestImportId = userImport.id

      await waitJobs([ server, remoteServer ])
    })

    it('Should have a valid import status', async function () {
      const userImport = await remoteServer.userImports.getLatestImport({ userId: remoteNoahId, token: remoteNoahToken })

      expect(userImport.id).to.equal(latestImportId)
      expect(userImport.state.id).to.equal(UserImportState.COMPLETED)
      expect(userImport.state.label).to.equal('Completed')
    })

    it('Should have removed the staged archive', async function () {
      if (!objectStorage) return

      const bucket = objectStorage.getMockStagingBucketName()
      const stagingPrefix = 'staging/user-imports/'

      expect(await objectStorage.listMockObjectKeys(bucket, stagingPrefix)).to.have.lengthOf(0)
      expect(await objectStorage.listMockMultipartUploadKeys(bucket, stagingPrefix)).to.have.lengthOf(0)
    })
  })

  describe('Import data', function () {
    it('Should have correctly imported blocklist', async function () {
      {
        const { data } = await remoteServer.blocklist.listMyAccountBlocklist({ start: 0, count: 5, token: remoteNoahToken })

        expect(data).to.have.lengthOf(2)
        expect(data.find(a => a.blockedAccount.host === server.host && a.blockedAccount.name === 'mouska')).to.exist
        expect(data.find(a => a.blockedAccount.host === blockedServer.host && a.blockedAccount.name === 'root')).to.exist
      }

      {
        const { data } = await remoteServer.blocklist.listMyServerBlocklist({ start: 0, count: 5, token: remoteNoahToken })

        expect(data).to.have.lengthOf(1)
        expect(data.find(a => a.blockedServer.host === blockedServer.host)).to.exist
      }
    })

    it('Should have correctly imported account', async function () {
      const me = await remoteServer.users.getMyInfo({ token: remoteNoahToken })

      expect(me.account.displayName).to.equal('noah')
      expect(me.username).to.equal('noah_remote')
      expect(me.account.description).to.equal('super noah description')
      expect(me.account.avatars).to.have.lengthOf(4)

      for (const avatar of me.account.avatars) {
        await testAvatarSize({ url: remoteServer.url, avatar, imageName: `avatar-resized-${avatar.width}x${avatar.width}` })
      }
    })

    it('Should have correctly imported user settings', async function () {
      {
        const me = await remoteServer.users.getMyInfo({ token: remoteNoahToken })

        expect(me.p2pEnabled).to.be.false
        expect(me.language).to.equal('fr')
        expect(me.videoLanguages).to.deep.equal([ 'fr', 'en' ])
        expect(me.videoCategories).to.deep.equal([ 13, 15 ])
        expect(me.videoLive).to.equal('false')
        expect(me.aiUsagesHidden).to.deep.equal([ VideoAIUsage.CONTAINS_AI ])

        const settings = me.notificationSettings

        expect(settings.newVideoFromSubscription).to.equal(UserNotificationSettingValue.WEB | UserNotificationSettingValue.EMAIL)
        expect(settings.myVideoPublished).to.equal(UserNotificationSettingValue.NONE)
        expect(settings.commentMention).to.equal(UserNotificationSettingValue.EMAIL)
      }
    })

    it('Should have correctly imported channels', async function () {
      const { data: channels } = await remoteServer.channels.listByAccount({ token: remoteNoahToken, accountName: 'noah_remote' })

      // One default + 2 imported
      expect(channels).to.have.lengthOf(3)

      await remoteServer.channels.get({ token: remoteNoahToken, channelName: 'noah_remote_channel' })

      const importedMain = await remoteServer.channels.get({ token: remoteNoahToken, channelName: 'noah_channel' })
      expect(importedMain.displayName).to.equal('Main noah channel')
      expect(importedMain.avatars).to.have.lengthOf(0)
      expect(importedMain.banners).to.have.lengthOf(0)

      const playerSettingMain = await remoteServer.playerSettings.getForChannel({
        channelHandle: 'noah_remote_channel',
        token: remoteServer.accessToken,
        raw: true
      })
      expect(playerSettingMain.theme).to.equal('instance-default')

      const importedSecond = await remoteServer.channels.get({ token: remoteNoahToken, channelName: 'noah_second_channel' })
      expect(importedSecond.displayName).to.equal('noah display name')
      expect(importedSecond.description).to.equal('noah description')
      expect(importedSecond.support).to.equal('noah support')
      expect(importedSecond.publicEmail).to.equal('noah@example.com')

      const playerSettingSecond = await remoteServer.playerSettings.getForChannel({
        channelHandle: 'noah_second_channel',
        token: remoteServer.accessToken,
        raw: true
      })
      expect(playerSettingSecond.theme).to.equal('galaxy')

      for (const banner of importedSecond.banners) {
        await testImage({ url: banner.fileUrl, name: `banner-user-import-resized-${banner.width}.jpg` })
      }

      for (const avatar of importedSecond.avatars) {
        await testImage({ url: avatar.fileUrl, name: `avatar-resized-${avatar.width}x${avatar.width}.png` })
      }

      {
        // Also check the correct count on origin server
        const { data: channels } = await server.channels.listByAccount({ accountName: 'noah_remote@' + remoteServer.host })
        expect(channels).to.have.lengthOf(2) // noah_remote_channel doesn't have videos so it has not been federated
      }
    })

    it('Should have correctly imported following', async function () {
      const { data } = await remoteServer.subscriptions.list({ token: remoteNoahToken })

      expect(data).to.have.lengthOf(2)
      expect(data.find(f => f.name === 'mouska_channel' && f.host === server.host)).to.exist
      expect(data.find(f => f.name === 'root_channel' && f.host === remoteServer.host)).to.exist
    })

    it('Should not have reimported followers (it is not a migration)', async function () {
      for (const checkServer of [ server, remoteServer ]) {
        const { data } = await checkServer.channels.listFollowers({ channelName: 'noah_channel@' + remoteServer.host })

        expect(data).to.have.lengthOf(0)
      }
    })

    it('Should not have imported comments (it is not a migration)', async function () {
      for (const checkServer of [ server, remoteServer ]) {
        {
          const threads = await checkServer.comments.listThreads({ videoId: noahVideo.uuid })
          expect(threads.total).to.equal(2)
        }

        {
          const threads = await checkServer.comments.listThreads({ videoId: mouskaVideo.uuid })
          expect(threads.total).to.equal(1)
        }
      }
    })

    it('Should have correctly imported likes/dislikes', async function () {
      {
        const { rating } = await remoteServer.users.getMyRating({ videoId: mouskaVideo.uuid, token: remoteNoahToken })
        expect(rating).to.equal('like')

        for (const checkServer of [ server, remoteServer ]) {
          const video = await checkServer.videos.get({ id: mouskaVideo.uuid })
          expect(video.likes).to.equal(2) // Old account + new account rates
          expect(video.dislikes).to.equal(0)
        }
      }

      {
        const { rating } = await remoteServer.users.getMyRating({ videoId: noahVideo.uuid, token: remoteNoahToken })
        expect(rating).to.equal('like')
      }

      {
        const { rating } = await remoteServer.users.getMyRating({ videoId: externalVideo.uuid, token: remoteNoahToken })
        expect(rating).to.equal('dislike')
      }
    })

    it('Should have correctly imported user video playlists', async function () {
      const { data } = await remoteServer.playlists.listByAccount({ handle: 'noah_remote', token: remoteNoahToken })

      // Should merge the watch later playlists
      expect(data).to.have.lengthOf(3)

      {
        const watchLater = data.find(p => p.type.id === VideoPlaylistType.WATCH_LATER)
        expect(watchLater).to.exist
        expect(watchLater.privacy.id).to.equal(VideoPlaylistPrivacy.PRIVATE)

        // Playlists were merged
        expect(watchLater.videosLength).to.equal(2)

        const { data: videos } = await remoteServer.playlists.listVideos({ playlistId: watchLater.id, token: remoteNoahToken })

        expect(videos[0].position).to.equal(1)
        // Mouska is muted
        expect(videos[0].video).to.not.exist
        expect(videos[1].position).to.equal(2)
        expect(videos[1].video.uuid).to.equal(noahVideo.uuid)

        // Not federated
        await server.playlists.get({ playlistId: watchLater.uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      }

      {
        const playlist1 = data.find(p => p.displayName === 'noah playlist 1')
        expect(playlist1).to.exist

        expect(playlist1.privacy.id).to.equal(VideoPlaylistPrivacy.PUBLIC)
        expect(playlist1.videosLength).to.equal(2) // 1 private video could not be imported

        const { data: videos } = await remoteServer.playlists.listVideos({ playlistId: playlist1.id, token: remoteNoahToken })
        expect(videos[0].position).to.equal(1)
        expect(videos[0].startTimestamp).to.equal(2)
        expect(videos[0].stopTimestamp).to.equal(3)
        expect(videos[0].video).to.not.exist // Mouska is blocked

        expect(videos[1].position).to.equal(2)
        expect(videos[1].video.uuid).to.equal(noahVideo.uuid)

        // Federated
        await server.playlists.get({ playlistId: playlist1.uuid })
      }

      {
        const playlist2 = data.find(p => p.displayName === 'noah playlist 2')
        expect(playlist2).to.exist

        expect(playlist2.privacy.id).to.equal(VideoPlaylistPrivacy.PRIVATE)
        expect(playlist2.videosLength).to.equal(0)

        // Federated
        await server.playlists.get({ playlistId: playlist2.uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      }
    })

    it('Should have correctly imported user video history', async function () {
      const { data } = await remoteServer.history.list({ token: remoteNoahToken })

      expect(data).to.have.lengthOf(2)

      expect(data[0].userHistory.currentTime).to.equal(2)
      expect(data[0].url).to.equal(remoteServer.url + '/videos/watch/' + externalVideo.uuid)

      expect(data[1].userHistory.currentTime).to.equal(4)
      expect(data[1].url).to.equal(server.url + '/videos/watch/' + noahVideo.uuid)
    })

    it('Should have correctly imported watched words lists', async function () {
      const { data } = await remoteServer.watchedWordsLists.listWordsLists({ token: remoteNoahToken, accountName: 'noah_remote' })

      expect(data).to.have.lengthOf(2)

      expect(data[0].listName).to.equal('allowed-list')
      expect(data[0].words).to.have.members([ 'allowed', 'allowed2' ])

      expect(data[1].listName).to.equal('forbidden-list')
      expect(data[1].words).to.have.members([ 'forbidden' ])
    })

    it('Should have correctly imported auto tag policies', async function () {
      const { review } = await remoteServer.autoTags.getCommentPolicies({ token: remoteNoahToken, accountName: 'noah_remote' })

      expect(review).to.have.lengthOf(2)
      expect(review).to.have.members([ 'external-link', 'forbidden-list' ])
    })

    it('Should have correctly imported user videos', async function () {
      // We observe weird behaviour in the CI, so re-wait jobs here just to be sure
      await waitJobs([ remoteServer, server ])

      const { data } = await remoteServer.videos.listMyVideos({ token: remoteNoahToken, sort: '-createdAt' })
      expect(data).to.have.lengthOf(5)

      // Correct order
      const vodNames = data.filter(v => !v.isLive).map(v => v.name)
      expect(vodNames).to.deep.equal(noahVODNames)

      {
        const privateVideo = data.find(v => v.name === 'noah private video')
        expect(privateVideo).to.exist
        expect(privateVideo.privacy.id).to.equal(VideoPrivacy.PRIVATE)

        // Not federated
        await server.videos.get({ id: privateVideo.uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      }

      {
        const publicVideo = data.find(v => v.name === 'noah public video')
        expect(publicVideo).to.exist
        expect(publicVideo.privacy.id).to.equal(VideoPrivacy.PUBLIC)

        expect(publicVideo.originallyPublishedAt).to.exist
        expect(new Date(publicVideo.originallyPublishedAt)).to.be.below(new Date(publicVideo.publishedAt))

        const playerSetting = await remoteServer.playerSettings.getForVideo({
          videoId: publicVideo.uuid,
          token: remoteServer.accessToken,
          raw: true
        })
        expect(playerSetting.theme).to.equal('lucide')

        // Federated
        await server.videos.get({ id: publicVideo.uuid })
      }

      {
        const passwordVideo = data.find(v => v.name === 'noah password video')
        expect(passwordVideo).to.exist
        expect(passwordVideo.privacy.id).to.equal(VideoPrivacy.PASSWORD_PROTECTED)

        const playerSetting = await remoteServer.playerSettings.getForVideo({
          videoId: passwordVideo.uuid,
          token: remoteServer.accessToken,
          raw: true
        })
        expect(playerSetting.theme).to.equal('channel-default')

        const { data: passwords } = await remoteServer.videoPasswords.list({ videoId: passwordVideo.uuid })
        expect(passwords.map(p => p.password).sort()).to.deep.equal([ 'password1', 'password2' ])

        // Not federated
        await server.videos.get({ id: passwordVideo.uuid, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
      }

      {
        const otherVideo = data.find(v => v.name === 'noah public video second channel')
        expect(otherVideo).to.exist

        for (const checkServer of [ server, remoteServer ]) {
          await completeVideoCheck({
            server: checkServer,
            originServer: remoteServer,
            videoUUID: otherVideo.uuid,
            objectStorageBaseUrl: objectStorage?.getMockWebVideosBaseUrl(),

            attributes: {
              name: 'noah public video second channel',
              privacy: VideoPrivacy.PUBLIC,
              category: 12,
              tags: [ 'tag1', 'tag2' ],
              commentsPolicy: VideoCommentPolicy.DISABLED,
              downloadEnabled: false,
              nsfw: false,
              description: 'video description',
              support: 'video support',
              language: 'fr',
              licence: 1,
              originallyPublishedAt: new Date(0).toISOString(),
              account: {
                name: 'noah_remote',
                host: remoteServer.host
              },
              likes: 0,
              dislikes: 0,
              duration: 5,
              channel: {
                displayName: 'noah display name',
                name: 'noah_second_channel',
                description: 'noah description'
              },
              fixture: 'video_short.webm',
              files: [
                {
                  resolution: 720,
                  height: 720,
                  width: 1280,
                  size: 61000
                },
                {
                  resolution: 240,
                  height: 240,
                  width: 426,
                  size: 23000
                }
              ],
              thumbnails: [ 'custom-thumbnail-user-import-280x157.jpg', 'custom-thumbnail-user-import-850x480.jpg' ]
            }
          })

          const video = await checkServer.videos.get({ id: otherVideo.uuid })
          expect(video.recommendationScope.id).to.equal(VideoRecommendationScope.CHANNEL)
          expect(video.aiUsage.id).to.equal(VideoAIUsage.AI_GENERATED)
          expect(video.commercialContent.id).to.equal(VideoCommercialContent.PROMOTIONAL)
        }

        const { data: captions } = await remoteServer.captions.list({ videoId: otherVideo.uuid })

        await completeCheckHlsPlaylist({
          hlsOnly: false,
          servers: [ remoteServer ],
          videoUUID: otherVideo.uuid,
          objectStorageBaseUrl: objectStorage?.getMockPlaylistBaseUrl(),
          resolutions: [ 720, 240 ],
          captions
        })

        const source = await remoteServer.videos.getSource({ id: otherVideo.uuid })
        expect(source.inputFilename).to.equal('video_short.webm')
        expect(source.fileDownloadUrl).to.not.exist

        expect(source.metadata?.format).to.exist
        expect(source.metadata?.streams).to.be.an('array')
      }

      {
        const liveVideo = data.find(v => v.name === 'noah live video')
        expect(liveVideo).to.exist

        await remoteServer.videos.get({ id: liveVideo.uuid, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
        const video = await remoteServer.videos.getWithPassword({ id: liveVideo.uuid, password: 'password1' })
        const live = await remoteServer.live.get({ videoId: liveVideo.uuid, token: remoteNoahToken })
        const liveEmbedPrivacy = await remoteServer.videoEmbedPrivacy.get({ videoId: liveVideo.uuid, token: remoteNoahToken })

        expect(video.isLive).to.be.true
        expect(live.latencyMode).to.equal(LiveVideoLatencyMode.SMALL_LATENCY)
        expect(live.dvrWindow).to.equal(15)
        expect(live.saveReplay).to.be.true
        expect(live.permanentLive).to.be.true
        expect(live.streamKey).to.exist
        expect(live.replaySettings.privacy).to.equal(VideoPrivacy.PUBLIC)
        expect(live.schedules[0].startAt).to.exist

        expect(video.channel.name).to.equal('noah_second_channel')
        expect(video.privacy.id).to.equal(VideoPrivacy.PASSWORD_PROTECTED)

        expect(video.duration).to.equal(0)
        expect(video.files).to.have.lengthOf(0)
        expect(video.streamingPlaylists).to.have.lengthOf(0)

        expect(video.state.id).to.equal(VideoState.WAITING_FOR_LIVE)

        expect(liveEmbedPrivacy.policy.id).to.equal(VideoEmbedPrivacyPolicy.ALLOWLIST)
        expect(liveEmbedPrivacy.domains).to.deep.equal([ 'example.com' ])
      }
    })
  })

  describe('Re-import', function () {
    it('Should re-import the same file', async function () {
      this.timeout(240000)

      const { userImport } = await remoteServer.userImports.importArchive({
        fixture: archivePath,
        userId: remoteNoahId
      })
      await waitJobs([ remoteServer ])
      latestImportId = userImport.id
    })

    it('Should have the status of this new reimport', async function () {
      const userImport = await remoteServer.userImports.getLatestImport({ userId: remoteNoahId, token: remoteNoahToken })

      expect(userImport.id).to.equal(latestImportId)
      expect(userImport.state.id).to.equal(UserImportState.COMPLETED)
      expect(userImport.state.label).to.equal('Completed')
    })

    it('Should not have duplicated data', async function () {
      // Blocklist
      {
        {
          const { data } = await remoteServer.blocklist.listMyAccountBlocklist({ start: 0, count: 5, token: remoteNoahToken })
          expect(data).to.have.lengthOf(2)
        }

        {
          const { data } = await remoteServer.blocklist.listMyServerBlocklist({ start: 0, count: 5, token: remoteNoahToken })
          expect(data).to.have.lengthOf(1)
        }
      }

      // My avatars
      {
        const me = await remoteServer.users.getMyInfo({ token: remoteNoahToken })
        expect(me.account.avatars).to.have.lengthOf(4)
      }

      // Channels
      {
        const { data: channels } = await remoteServer.channels.listByAccount({ token: remoteNoahToken, accountName: 'noah_remote' })
        expect(channels).to.have.lengthOf(3)
      }

      // Following
      {
        const { data } = await remoteServer.subscriptions.list({ token: remoteNoahToken })
        expect(data).to.have.lengthOf(2)
      }

      // Likes/dislikes
      {
        const video = await remoteServer.videos.get({ id: mouskaVideo.uuid })
        expect(video.likes).to.equal(2)
        expect(video.dislikes).to.equal(0)

        const { rating } = await remoteServer.users.getMyRating({ videoId: mouskaVideo.uuid, token: remoteNoahToken })
        expect(rating).to.equal('like')
      }

      // Playlists
      {
        const { data } = await remoteServer.playlists.listByAccount({ handle: 'noah_remote', token: remoteNoahToken })
        expect(data).to.have.lengthOf(3)
      }

      // Videos
      {
        const { data } = await remoteServer.videos.listMyVideos({ token: remoteNoahToken })
        expect(data).to.have.lengthOf(5)
      }

      // Watched words
      {
        const { data } = await remoteServer.watchedWordsLists.listWordsLists({ token: remoteNoahToken, accountName: 'noah_remote' })
        expect(data).to.have.lengthOf(2)
      }

      // Auto tag policies
      {
        const { review } = await remoteServer.autoTags.getCommentPolicies({ token: remoteNoahToken, accountName: 'noah_remote' })
        expect(review).to.have.lengthOf(2)
      }
    })
  })

  describe('After import', function () {
    it('Should have received an email on finished import', async function () {
      const email = emails.reverse().find(e => {
        return e['to'][0]['address'] === 'noah_remote@example.com' &&
          e['subject'].includes('importation de votre archive est terminée')
      })

      expect(email).to.exist
      expect(email['text']).to.contain('considéré comme doublon : 5') // 5 videos are considered as duplicates
    })

    it('Should auto blacklist imported videos if enabled by the administrator', async function () {
      this.timeout(240000)

      await blockedServer.config.enableAutoBlacklist()

      const { token, userId } = await blockedServer.users.generate('blocked_user')
      await blockedServer.userImports.importArchive({ fixture: archivePath, userId, token })
      await waitJobs([ blockedServer ])

      {
        const { data } = await blockedServer.videos.listMyVideos({ token })
        expect(data).to.have.lengthOf(5)

        for (const video of data) {
          expect(video.blacklisted).to.be.true
        }
      }
    })
  })

  describe('Custom video options included in the export', function () {
    async function generateAndExportImport (username: string) {
      const archivePath = join(server.getDirectoryPath('tmp'), `archive${username}.zip`)
      const fixture = 'video_short1.webm'

      let localToken: string
      let remoteToken: string

      {
        const { token, userId } = await server.users.generate(username)
        localToken = token

        await server.videos.quickUpload({ name: username + ' video', token, fixture })
        await waitJobs([ server ])

        await server.userExports.request({ userId, token, withVideoFiles: true })
        await server.userExports.waitForCreation({ userId, token })

        await server.userExports.downloadLatestArchive({ userId, token, destination: archivePath })
      }

      // External server
      {
        const { token, userId } = await remoteServer.users.generate('external_' + username)
        remoteToken = token

        await remoteServer.userImports.importArchive({ fixture: archivePath, userId, token })
        await waitJobs([ remoteServer ])
      }

      return { localToken, remoteToken, fixture }
    }

    it('Should import file with audio/video separated', async function () {
      this.timeout(120000)

      await server.config.enableMinimumTranscoding({ webVideo: false, hls: true, splitAudioAndVideo: true, keepOriginal: false })

      // Live replay requires transcoding
      await remoteServer.config.updateExistingConfig({ newConfig: { live: { allowReplay: false } } })
      await remoteServer.config.disableTranscoding()

      const { remoteToken } = await generateAndExportImport('claire1')

      {
        const { data } = await remoteServer.videos.listMyVideos({ token: remoteToken })
        expect(data).to.have.lengthOf(1)

        const video = await remoteServer.videos.get({ id: data[0].uuid })

        expect(video.files).to.have.lengthOf(1)
        const file = video.files[0]

        expect(file.resolution.id).to.equal(VideoResolution.H_720P)

        expect(file.hasAudio).to.be.true
        expect(file.hasVideo).to.be.true

        const metadata = await remoteServer.videos.getFileMetadata({ url: file.metadataUrl })
        expect(metadata.streams.find(s => s.codec_type === 'video')).to.exist
        expect(metadata.streams.find(s => s.codec_type === 'audio')).to.exist

        expect(video.streamingPlaylists).to.have.lengthOf(0)
      }
    })

    it('Should import original file if included in the export', async function () {
      this.timeout(120000)

      await server.config.enableMinimumTranscoding({ keepOriginal: true })
      await remoteServer.config.enableMinimumTranscoding({ keepOriginal: true })

      const { remoteToken, fixture } = await generateAndExportImport('claire2')

      {
        const { data } = await remoteServer.videos.listMyVideos({ token: remoteToken })
        expect(data).to.have.lengthOf(1)

        const source = await remoteServer.videos.getSource({ id: data[0].id })
        expect(source.inputFilename).to.equal(fixture)
        expect(source.fileDownloadUrl).to.exist

        expect(source.metadata?.format).to.exist
        expect(source.metadata?.streams).to.be.an('array')
        expect(source.metadata.format['format_name']).to.include('webm')

        expect(source.createdAt).to.exist
        expect(source.fps).to.equal(25)
        expect(source.height).to.equal(720)
        expect(source.width).to.equal(1280)
        expect(source.resolution.id).to.equal(720)
        expect(source.size).to.equal(572456)
      }
    })
  })

  describe('Instance limits', function () {
    let archiveIndex = 0

    // Only keep some objects of the archive, and update them
    async function buildArchive (options: {
      channelName: string
      videos: Record<string, (video: VideoExportJSON['videos'][0]) => void>
      channels?: (channels: any[]) => any[]
    }) {
      const { channelName, videos, channels } = options

      const zip = await JSZip.loadAsync(await readFile(archivePath))

      const keptJSON = new Set([ 'peertube/videos.json' ])
      if (channels) keptJSON.add('peertube/channels.json')

      for (const path of Object.keys(zip.files)) {
        if (path.startsWith('peertube/') && path.endsWith('.json') && !keptJSON.has(path)) zip.remove(path)
      }

      const videosJSON: VideoExportJSON = JSON.parse(await zip.file('peertube/videos.json').async('string'))
      videosJSON.videos = videosJSON.videos.filter(v => !!videos[v.name])

      for (const video of videosJSON.videos) {
        video.channel.name = channelName
        videos[video.name](video)
      }

      zip.file('peertube/videos.json', JSON.stringify(videosJSON))

      if (channels) {
        const channelsJSON = JSON.parse(await zip.file('peertube/channels.json').async('string'))
        channelsJSON.channels = channels(channelsJSON.channels)

        zip.file('peertube/channels.json', JSON.stringify(channelsJSON))
      }

      const path = join(remoteServer.getDirectoryPath('tmp'), `archive-limits-${archiveIndex++}.zip`)
      await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))

      return path
    }

    async function importArchive (username: string, buildOptions: Omit<Parameters<typeof buildArchive>[0], 'channelName'>) {
      const { token, userId, userChannelName } = await remoteServer.users.generate(username)

      const fixture = await buildArchive({ ...buildOptions, channelName: userChannelName })
      await remoteServer.userImports.importArchive({ fixture, userId, token })
      await waitJobs([ remoteServer ])

      const userImport = await remoteServer.userImports.getLatestImport({ userId, token })
      expect(userImport.state.id).to.equal(UserImportState.COMPLETED)

      const { data } = await remoteServer.videos.listMyVideos({ token })

      return { token, videos: data }
    }

    function futureDate (hours: number) {
      return new Date(Date.now() + hours * 3600 * 1000).toISOString()
    }

    beforeEach(async function () {
      await remoteServer.config.save()
    })

    afterEach(async function () {
      await remoteServer.config.rollback()
    })

    it('Should apply the limits of the REST API to imported videos', async function () {
      this.timeout(240000)

      const { token, videos } = await importArchive('limits_user_1', {
        videos: {
          'noah public video': v => {
            v.tags = Array.from({ length: 50 }, (_, i) => 'tag ' + i)
            v.chapters = Array.from({ length: 1000 }, (_, i) => ({ timecode: i % 600, title: 'chapter ' + i }))
            v.videoEmbedPrivacy = {
              policy: VideoEmbedPrivacyPolicy.ALLOWLIST,
              domains: Array.from({ length: 1000 }, (_, i) => `example${i}.com`)
            }
          },
          'noah password video': v => {
            v.passwords = Array.from({ length: 200 }, (_, i) => 'password ' + i)
          },
          'noah live video': v => {
            v.live.schedules = Array.from({ length: 50 }, (_, i) => ({ startAt: futureDate(i + 1) as any }))
          }
        }
      })

      // Too many passwords: the video is not imported
      expect(videos.map(v => v.name)).to.have.members([ 'noah public video', 'noah live video' ])

      {
        const videoId = videos.find(v => v.name === 'noah public video').uuid

        const video = await remoteServer.videos.get({ id: videoId })
        expect(video.tags).to.deep.equal([ 'tag 0', 'tag 1', 'tag 2', 'tag 3', 'tag 4' ])

        const { chapters } = await remoteServer.chapters.list({ videoId, token })
        expect(chapters).to.have.lengthOf(500)
        expect(new Set(chapters.map(c => c.timecode)).size).to.equal(500)

        const embedPrivacy = await remoteServer.videoEmbedPrivacy.get({ videoId, token })
        expect(embedPrivacy.domains).to.have.lengthOf(500)
      }

      {
        const videoId = videos.find(v => v.name === 'noah live video').uuid

        const live = await remoteServer.live.get({ videoId, token })
        expect(live.schedules).to.have.lengthOf(10)
      }
    })

    it('Should apply the live configuration of the instance', async function () {
      this.timeout(240000)

      await remoteServer.config.updateExistingConfig({
        newConfig: {
          live: {
            allowReplay: false,
            latencySetting: { enabled: false }
          }
        }
      })

      const { token, videos } = await importArchive('limits_user_2', { videos: { 'noah live video': () => {} } })
      expect(videos).to.have.lengthOf(1)

      const live = await remoteServer.live.get({ videoId: videos[0].uuid, token })
      expect(live.saveReplay).to.be.false
      expect(live.replaySettings).to.not.exist
      expect(live.latencyMode).to.equal(LiveVideoLatencyMode.DEFAULT)
    })

    it('Should not import lives if live is disabled', async function () {
      this.timeout(240000)

      await remoteServer.config.updateExistingConfig({ newConfig: { live: { enabled: false } } })

      const { videos } = await importArchive('limits_user_3', { videos: { 'noah live video': () => {} } })
      expect(videos).to.have.lengthOf(0)
    })

    it('Should not import lives if the max user lives limit is reached', async function () {
      this.timeout(240000)

      await remoteServer.config.updateExistingConfig({ newConfig: { live: { maxUserLives: 0 } } })

      const { videos } = await importArchive('limits_user_4', { videos: { 'noah live video': () => {} } })
      expect(videos).to.have.lengthOf(0)
    })

    it('Should not import more channels than allowed', async function () {
      this.timeout(240000)

      await remoteServer.config.updateExistingConfig({ newConfig: { videoChannels: { maxPerUser: 2 } } })

      const { token } = await importArchive('limits_user_5', {
        videos: {},
        channels: channels => {
          return Array.from({ length: 5 }, (_, i) => ({ ...channels[0], name: 'limits_channel_' + i, archiveFiles: {} }))
        }
      })

      const { data } = await remoteServer.channels.listByAccount({ token, accountName: 'limits_user_5' })
      expect(data).to.have.lengthOf(2)
    })
  })

  describe('Actor images', function () {

    it('Should not import account and channel images with a non image extension', async function () {
      this.timeout(120000)

      const zip = await JSZip.loadAsync(await readFile(archivePath))

      for (const path of Object.keys(zip.files)) {
        if (path.startsWith('peertube/') && path.endsWith('.json') && path !== 'peertube/account.json' && path !== 'peertube/channels.json') {
          zip.remove(path)
        }
      }

      // Keep the image bytes, but with an .html extension
      const renameToHTML = async (relativePath: string) => {
        const zipPath = join('peertube', relativePath)
        const newRelativePath = relativePath.replace(/\.[^.]+$/, '.html')

        zip.file(join('peertube', newRelativePath), await zip.file(zipPath).async('nodebuffer'))

        return newRelativePath
      }

      const accountJSON = JSON.parse(await zip.file('peertube/account.json').async('string'))
      expect(accountJSON.archiveFiles.avatar).to.exist
      accountJSON.archiveFiles.avatar = await renameToHTML(accountJSON.archiveFiles.avatar)
      zip.file('peertube/account.json', JSON.stringify(accountJSON))

      const channelsJSON = JSON.parse(await zip.file('peertube/channels.json').async('string'))
      const channel = channelsJSON.channels.find(c => !!c.archiveFiles.avatar)
      expect(channel).to.exist

      channel.name = 'html_images_channel'
      channel.archiveFiles.avatar = await renameToHTML(channel.archiveFiles.avatar)
      channelsJSON.channels = [ channel ]
      zip.file('peertube/channels.json', JSON.stringify(channelsJSON))

      const fixture = join(remoteServer.getDirectoryPath('tmp'), 'archive-html-images.zip')
      await writeFile(fixture, await zip.generateAsync({ type: 'nodebuffer' }))

      const { token, userId } = await remoteServer.users.generate('html_images_user')
      await remoteServer.userImports.importArchive({ fixture, userId, token })
      await waitJobs([ remoteServer ])

      const userImport = await remoteServer.userImports.getLatestImport({ userId, token })
      expect(userImport.state.id).to.equal(UserImportState.COMPLETED)

      const me = await remoteServer.users.getMyInfo({ token })
      expect(me.account.avatars).to.have.lengthOf(0)

      const importedChannel = await remoteServer.channels.get({ channelName: 'html_images_channel' })
      expect(importedChannel.avatars).to.have.lengthOf(0)
    })
  })

  after(async function () {
    await MockSmtpServer.Instance.kill()

    await cleanupTests([ server, remoteServer, blockedServer ])
  })
}

describe('Test user import', function () {
  describe('From filesystem', function () {
    runTest(false)
  })

  describe('From object storage', function () {
    if (areMockObjectStorageTestsDisabled()) return

    runTest(true)
  })
})
