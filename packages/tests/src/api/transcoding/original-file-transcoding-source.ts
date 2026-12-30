/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { VideoInclude, VideoResolution } from '@peertube/peertube-models'
import {
  cleanupTests,
  createSingleServer,
  expectNoFailedTranscodingJob,
  PeerTubeServer,
  setAccessTokensToServers,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test VOD transcoding from kept original file', function () {
  let server: PeerTubeServer

  function getResolutions (video: Awaited<ReturnType<PeerTubeServer['videos']['get']>>) {
    const web = video.files.map(f => f.resolution.id).sort((a, b) => a - b)
    const hls = (video.streamingPlaylists[0]?.files || []).map(f => f.resolution.id).sort((a, b) => a - b)
    return { web, hls }
  }

  before(async function () {
    this.timeout(120_000)

    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])

    await server.config.enableTranscoding({
      webVideo: true,
      hls: true,
      splitAudioAndVideo: true,
      keepOriginal: true,
      useOriginalAsTranscodingSource: true,
      alwaysTranscodeOriginalResolution: false,
      resolutions: [ VideoResolution.H_360P, VideoResolution.H_480P, VideoResolution.H_720P ]
    })
  })

  it('Should regenerate deleted higher resolutions for HLS and Web Video from the kept original file', async function () {
    this.timeout(180_000)

    const { uuid } = await server.videos.quickUpload({ name: 'kept-original-video', fixture: 'video_short.mp4' })
    await waitJobs([ server ])
    await expectNoFailedTranscodingJob(server)

    let video = await server.videos.get({ id: uuid })
    const initial = getResolutions(video)
    expect(initial.web).to.deep.equal([ 360, 480, 720 ])
    expect(initial.hls).to.deep.equal([ 0, 360, 480, 720 ])

    // Delete 480p and 720p playable files from both Web Video and HLS, leaving only 360p
    for (const file of video.files) {
      if (file.resolution.id > 360) {
        await server.videos.removeWebVideoFile({ videoId: uuid, fileId: file.id })
      }
    }
    for (const file of video.streamingPlaylists[0].files) {
      if (file.resolution.id > 360) {
        await server.videos.removeHLSFile({ videoId: uuid, fileId: file.id })
      }
    }

    video = await server.videos.get({ id: uuid })
    expect(getResolutions(video)).to.deep.equal({ web: [ 360 ], hls: [ 0, 360 ] })

    // Manual HLS transcoding must regenerate 480p and 720p from the 720p kept original
    await server.videos.runTranscoding({ videoId: uuid, transcodingType: 'hls' })
    await waitJobs([ server ])
    await expectNoFailedTranscodingJob(server)

    video = await server.videos.get({ id: uuid })
    expect(getResolutions(video)).to.deep.equal({ web: [ 360 ], hls: [ 0, 360, 480, 720 ] })

    // Manual Web Video transcoding must also regenerate 480p and 720p from the 720p kept original
    await server.videos.runTranscoding({ videoId: uuid, transcodingType: 'web-video' })
    await waitJobs([ server ])
    await expectNoFailedTranscodingJob(server)

    video = await server.videos.get({ id: uuid })
    expect(getResolutions(video)).to.deep.equal({ web: [ 360, 480, 720 ], hls: [ 0, 360, 480, 720 ] })

    // Disabling 720p must NOT auto-delete existing 720p; after manual deletion, only enabled [360, 480] regenerate
    await server.config.enableTranscoding({
      webVideo: true,
      hls: true,
      splitAudioAndVideo: true,
      keepOriginal: true,
      useOriginalAsTranscodingSource: true,
      alwaysTranscodeOriginalResolution: false,
      resolutions: [ VideoResolution.H_360P, VideoResolution.H_480P ]
    })

    await server.videos.runTranscoding({ videoId: uuid, transcodingType: 'web-video' })
    await waitJobs([ server ])

    video = await server.videos.get({ id: uuid })
    expect(getResolutions(video).web).to.deep.equal([ 360, 480, 720 ])

    const file720 = video.files.find(f => f.resolution.id === 720)
    await server.videos.removeWebVideoFile({ videoId: uuid, fileId: file720.id })

    await server.videos.runTranscoding({ videoId: uuid, transcodingType: 'web-video' })
    await waitJobs([ server ])

    video = await server.videos.get({ id: uuid })
    expect(getResolutions(video).web).to.deep.equal([ 360, 480 ])
  })

  it('Should fall back to playable files when setting is disabled', async function () {
    this.timeout(180_000)

    await server.config.enableTranscoding({
      webVideo: true,
      hls: true,
      splitAudioAndVideo: true,
      keepOriginal: true,
      useOriginalAsTranscodingSource: false,
      alwaysTranscodeOriginalResolution: false,
      resolutions: [ VideoResolution.H_360P, VideoResolution.H_480P, VideoResolution.H_720P ]
    })

    const { uuid } = await server.videos.quickUpload({ name: 'fallback-video', fixture: 'video_short.mp4' })
    await waitJobs([ server ])

    let video = await server.videos.get({ id: uuid })
    for (const file of video.files) {
      if (file.resolution.id > 360) {
        await server.videos.removeWebVideoFile({ videoId: uuid, fileId: file.id })
      }
    }
    for (const file of video.streamingPlaylists[0].files) {
      if (file.resolution.id > 360) {
        await server.videos.removeHLSFile({ videoId: uuid, fileId: file.id })
      }
    }

    await server.videos.runTranscoding({ videoId: uuid, transcodingType: 'hls' })
    await waitJobs([ server ])

    video = await server.videos.get({ id: uuid })
    expect(getResolutions(video)).to.deep.equal({ web: [ 360 ], hls: [ 0, 360 ] })
  })

  it('Should mark kept original as outdated after an in-place Video Studio edit and not revert edits', async function () {
    this.timeout(180_000)

    await server.config.enableTranscoding({
      webVideo: false,
      hls: true,
      splitAudioAndVideo: false,
      keepOriginal: true,
      useOriginalAsTranscodingSource: true,
      alwaysTranscodeOriginalResolution: false,
      resolutions: [ VideoResolution.H_360P, VideoResolution.H_720P ]
    })
    await server.config.enableStudio()

    const { uuid } = await server.videos.quickUpload({ name: 'studio-edited-video', fixture: 'video_short.mp4' })
    await waitJobs([ server ])

    const beforeEdit = await server.videos.get({ id: uuid })
    const sourceBeforeEdit = await server.videos.getSource({ id: uuid })
    expect(sourceBeforeEdit.outdated).to.be.false

    await server.videoStudio.createEditionTasks({
      videoId: uuid,
      tasks: [ { name: 'cut', options: { start: 2 } } ]
    })
    await waitJobs([ server ])
    await expectNoFailedTranscodingJob(server)

    const afterEdit = await server.videos.get({ id: uuid })
    expect(afterEdit.duration).to.be.below(beforeEdit.duration)

    const sourceAfterEdit = await server.videos.getSource({ id: uuid })
    expect(sourceAfterEdit.outdated).to.be.true
    expect(sourceAfterEdit.fileDownloadUrl).to.exist

    const { data: adminVideos } = await server.videos.listAllForAdmin({ include: VideoInclude.SOURCE })
    const adminVideo = adminVideos.find(v => v.uuid === uuid)
    expect(adminVideo?.videoSource?.outdated).to.be.true

    // Delete 720p HLS leaving only 360p, then run manual HLS transcoding:
    // because the kept original is marked outdated after Studio edit, 720p must NOT be regenerated from pre-edit original
    const hls720 = afterEdit.streamingPlaylists[0].files.find(f => f.resolution.id === 720)
    await server.videos.removeHLSFile({ videoId: uuid, fileId: hls720.id })

    await server.videos.runTranscoding({ videoId: uuid, transcodingType: 'hls' })
    await waitJobs([ server ])

    const afterManualTranscode = await server.videos.get({ id: uuid })
    expect(getResolutions(afterManualTranscode).hls).to.deep.equal([ 360 ])
    expect(afterManualTranscode.duration).to.equal(afterEdit.duration)
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
