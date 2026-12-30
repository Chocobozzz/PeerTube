/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import {
  HttpStatusCode,
  RunnerJobVODHLSTranscodingPayload,
  RunnerJobVODWebVideoTranscodingPayload,
  VideoResolution
} from '@peertube/peertube-models'
import { buildAbsoluteFixturePath } from '@peertube/peertube-node-utils'
import {
  cleanupTests,
  createSingleServer,
  makePostBodyRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'
import { readFile } from 'fs/promises'

describe('Test remote runner VOD transcoding from kept original file', function () {
  let server: PeerTubeServer
  let runnerToken: string
  let videoUUID: string

  before(async function () {
    this.timeout(120_000)

    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])

    // Upload and transcode locally first so a kept original and playable files exist
    await server.config.enableTranscoding({
      webVideo: true,
      hls: true,
      splitAudioAndVideo: true,
      keepOriginal: true,
      useOriginalAsTranscodingSource: true,
      alwaysTranscodeOriginalResolution: false,
      resolutions: [ VideoResolution.H_360P, VideoResolution.H_480P, VideoResolution.H_720P ]
    })

    const { uuid } = await server.videos.quickUpload({ name: 'runner-kept-original', fixture: 'video_short.mp4' })
    videoUUID = uuid
    await waitJobs([ server ])

    // Remove 480p and 720p playable files so only 360p playable remains alongside the 720p kept original
    const video = await server.videos.get({ id: videoUUID })
    for (const file of video.files) {
      if (file.resolution.id > 360) {
        await server.videos.removeWebVideoFile({ videoId: videoUUID, fileId: file.id })
      }
    }
    for (const file of video.streamingPlaylists[0].files) {
      if (file.resolution.id > 360) {
        await server.videos.removeHLSFile({ videoId: videoUUID, fileId: file.id })
      }
    }

    await server.config.enableRemoteTranscoding()
    runnerToken = await server.runners.autoRegisterRunner()
  })

  it('Should point HLS and Web Video runner jobs to /original-file with empty separatedAudioFileUrl and serve exact bytes', async function () {
    this.timeout(60_000)

    const fixtureBuffer = await readFile(buildAbsoluteFixturePath('video_short.mp4'))

    // 1. Split-audio HLS: verify 0p parent audio job points to /original-file
    await server.videos.runTranscoding({ videoId: videoUUID, transcodingType: 'hls', forceTranscoding: true })

    const { availableJobs: splitHlsAvailable } = await server.runnerJobs.requestVOD({ runnerToken })
    const splitHlsAudioJob = splitHlsAvailable.find(j => j.type === 'vod-hls-transcoding')
    expect(splitHlsAudioJob).to.exist

    const { job: hlsAudioJob } = await server.runnerJobs.accept<RunnerJobVODHLSTranscodingPayload>({
      runnerToken,
      jobUUID: splitHlsAudioJob.uuid
    })
    expect(hlsAudioJob.payload.output.resolution).to.equal(0)
    expect(hlsAudioJob.payload.input.videoFileUrl).to.match(new RegExp(`/files/videos/${videoUUID}/original-file$`))
    expect(hlsAudioJob.payload.input.separatedAudioFileUrl).to.deep.equal([])

    const hlsAudioDownload = await makePostBodyRequest({
      url: server.url,
      path: new URL(hlsAudioJob.payload.input.videoFileUrl).pathname,
      fields: { runnerToken, jobToken: hlsAudioJob.jobToken },
      expectedStatus: HttpStatusCode.OK_200
    })
    expect(Buffer.isBuffer(hlsAudioDownload.body) && hlsAudioDownload.body.equals(fixtureBuffer)).to.be.true

    await server.runnerJobs.cancelAllJobs()

    // 2. Non-split HLS: verify all video resolution jobs (360p, 480p, 720p) are scheduled and point to /original-file
    await server.config.updateExistingConfig({
      newConfig: {
        transcoding: {
          hls: { splitAudioAndVideo: false }
        }
      }
    })

    await server.videos.runTranscoding({ videoId: videoUUID, transcodingType: 'hls', forceTranscoding: true })

    const { availableJobs: hlsAvailable } = await server.runnerJobs.requestVOD({ runnerToken })
    const hlsJobs = hlsAvailable.filter(j => j.type === 'vod-hls-transcoding')
    expect(hlsJobs.map(j => (j.payload as RunnerJobVODHLSTranscodingPayload).output.resolution).sort((a, b) => a - b))
      .to.deep.equal([ 360, 480, 720 ])

    const hls720Summary = hlsJobs.find(j => (j.payload as RunnerJobVODHLSTranscodingPayload).output.resolution === 720)
    const { job: hlsJob } = await server.runnerJobs.accept<RunnerJobVODHLSTranscodingPayload>({
      runnerToken,
      jobUUID: hls720Summary.uuid
    })
    expect(hlsJob.payload.input.videoFileUrl).to.match(new RegExp(`/files/videos/${videoUUID}/original-file$`))
    expect(hlsJob.payload.input.separatedAudioFileUrl).to.deep.equal([])

    const hlsDownload = await makePostBodyRequest({
      url: server.url,
      path: new URL(hlsJob.payload.input.videoFileUrl).pathname,
      fields: { runnerToken, jobToken: hlsJob.jobToken },
      expectedStatus: HttpStatusCode.OK_200
    })
    expect(Buffer.isBuffer(hlsDownload.body) && hlsDownload.body.equals(fixtureBuffer)).to.be.true

    await server.runnerJobs.cancelAllJobs()

    // 3. Web Video: verify all video resolutions (360p, 480p, 720p) point to /original-file + mid-queue delete -> 404
    await server.videos.runTranscoding({ videoId: videoUUID, transcodingType: 'web-video', forceTranscoding: true })

    const { availableJobs: webAvailable } = await server.runnerJobs.requestVOD({ runnerToken })
    const webJobs = webAvailable.filter(j => j.type === 'vod-web-video-transcoding')
    expect(webJobs.map(j => (j.payload as RunnerJobVODWebVideoTranscodingPayload).output.resolution).sort((a, b) => a - b))
      .to.deep.equal([ 360, 480, 720 ])

    const { job: webJob } = await server.runnerJobs.accept<RunnerJobVODWebVideoTranscodingPayload>({
      runnerToken,
      jobUUID: webJobs[0].uuid
    })
    expect(webJob.payload.input.videoFileUrl).to.match(new RegExp(`/files/videos/${videoUUID}/original-file$`))
    expect(webJob.payload.input.separatedAudioFileUrl).to.deep.equal([])

    const webDownload = await makePostBodyRequest({
      url: server.url,
      path: new URL(webJob.payload.input.videoFileUrl).pathname,
      fields: { runnerToken, jobToken: webJob.jobToken },
      expectedStatus: HttpStatusCode.OK_200
    })
    expect(Buffer.isBuffer(webDownload.body) && webDownload.body.equals(fixtureBuffer)).to.be.true

    // Delete kept original mid-queue -> /original-file must fail with 404 (not silently serve a wrong/mute playable file)
    await server.videos.deleteSource({ id: videoUUID })

    await makePostBodyRequest({
      url: server.url,
      path: new URL(webJob.payload.input.videoFileUrl).pathname,
      fields: { runnerToken, jobToken: webJob.jobToken },
      expectedStatus: HttpStatusCode.NOT_FOUND_404
    })

    await server.runnerJobs.cancelAllJobs()
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
