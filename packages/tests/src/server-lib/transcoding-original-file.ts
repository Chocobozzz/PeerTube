/* oxlint-disable @typescript-eslint/no-unused-expressions */
import { expect } from 'chai'
import { canCopyForHLS, isMP4CompatibleContainer } from '@peertube/peertube-ffmpeg'
import { FileStorage, VideoFileStream, VideoResolution } from '@peertube/peertube-models'
import { convertCustomConfigBody } from '@peertube/peertube-server/core/initializers/config/custom-config.js'
import {
  isKeptOriginalSourceUsableForVideo,
  videoSourceGetStreamTypes,
  videoSourceHasAudio,
  videoSourceHasVideo
} from '@peertube/peertube-server/core/lib/transcoding/shared/original-file-helpers.js'

describe('Transcoding from kept original file helpers', function () {
  it('Should detect video and audio streams on a VideoSource', () => {
    const videoWithAudio = {
      resolution: 1080,
      metadata: {
        streams: [
          { codec_type: 'video' },
          { codec_type: 'audio' }
        ]
      }
    } as any

    const videoWithoutAudio = {
      resolution: 720,
      metadata: {
        streams: [
          { codec_type: 'video' }
        ]
      }
    } as any

    const audioOnly = {
      resolution: VideoResolution.H_NOVIDEO,
      metadata: {
        streams: [
          { codec_type: 'audio' }
        ]
      }
    } as any

    expect(videoSourceHasVideo(videoWithAudio)).to.be.true
    expect(videoSourceHasAudio(videoWithAudio)).to.be.true
    expect(videoSourceGetStreamTypes(videoWithAudio)).to.deep.equal([ VideoFileStream.AUDIO, VideoFileStream.VIDEO ])

    expect(videoSourceHasVideo(videoWithoutAudio)).to.be.true
    expect(videoSourceHasAudio(videoWithoutAudio)).to.be.false
    expect(videoSourceGetStreamTypes(videoWithoutAudio)).to.deep.equal([ VideoFileStream.VIDEO ])

    expect(videoSourceHasVideo(audioOnly)).to.be.false
    expect(videoSourceHasAudio(audioOnly)).to.be.true
    expect(videoSourceGetStreamTypes(audioOnly)).to.deep.equal([ VideoFileStream.AUDIO ])
  })

  it('Should fall back to video.hasAudio() when metadata streams are missing', () => {
    const legacySource = {
      resolution: 1080,
      metadata: null
    } as any

    const fallbackWithAudio = { hasAudio: () => true } as any
    const fallbackWithoutAudio = { hasAudio: () => false } as any

    expect(videoSourceHasAudio(legacySource, fallbackWithAudio)).to.be.true
    expect(videoSourceHasAudio(legacySource, fallbackWithoutAudio)).to.be.false
  })

  it('Should reject missing, outdated (Video Studio edited), or mismatched audio-only kept originals', () => {
    const videoWithVideo = { hasVideo: () => true } as any
    const audioOnlyVideo = { hasVideo: () => false } as any

    expect(isKeptOriginalSourceUsableForVideo(null, videoWithVideo)).to.be.false
    expect(isKeptOriginalSourceUsableForVideo(
      { keptOriginalFilename: null, storage: FileStorage.FILE_SYSTEM, outdated: false, resolution: 1080 },
      videoWithVideo
    )).to.be.false
    expect(isKeptOriginalSourceUsableForVideo(
      { keptOriginalFilename: 'orig.mp4', storage: null, outdated: false, resolution: 1080 },
      videoWithVideo
    )).to.be.false
    expect(isKeptOriginalSourceUsableForVideo(
      { keptOriginalFilename: 'orig.mp4', storage: FileStorage.FILE_SYSTEM, outdated: true, resolution: 1080 },
      videoWithVideo
    )).to.be.false
    expect(isKeptOriginalSourceUsableForVideo(
      { keptOriginalFilename: 'orig.mp3', storage: FileStorage.FILE_SYSTEM, outdated: false, resolution: 0 },
      videoWithVideo
    )).to.be.false

    expect(isKeptOriginalSourceUsableForVideo(
      { keptOriginalFilename: 'orig.mp3', storage: FileStorage.FILE_SYSTEM, outdated: false, resolution: 0 },
      audioOnlyVideo
    )).to.be.true
    expect(isKeptOriginalSourceUsableForVideo(
      { keptOriginalFilename: 'orig.mp4', storage: FileStorage.FILE_SYSTEM, outdated: false, resolution: 1080 },
      videoWithVideo
    )).to.be.true
    expect(isKeptOriginalSourceUsableForVideo(
      { keptOriginalFilename: 'orig.mp4', storage: FileStorage.OBJECT_STORAGE, outdated: false, resolution: 1080 },
      videoWithVideo
    )).to.be.true
  })

  it('Should convert custom config transcoding.originalFile.useAsTranscodingSource to snake_case', () => {
    const converted = convertCustomConfigBody({
      transcoding: {
        originalFile: {
          keep: true,
          useAsTranscodingSource: true
        }
      }
    } as any)

    expect(converted.transcoding.original_file).to.deep.equal({
      keep: true,
      use_as_transcoding_source: true
    })
  })

  it('Should restrict canCopyForHLS stream-copy to MP4/MOV-compatible containers', async () => {
    const buildProbe = (formatName: string) => ({
      format: {
        format_name: formatName,
        filename: 'test.file'
      },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          pix_fmt: 'yuv420p',
          width: 1280,
          height: 720,
          bit_rate: '1000000',
          avg_frame_rate: '30/1',
          r_frame_rate: '30/1'
        },
        {
          codec_type: 'audio',
          codec_name: 'aac',
          bit_rate: '128000',
          channel_layout: 'stereo'
        }
      ]
    }) as any

    expect(isMP4CompatibleContainer(buildProbe('mov,mp4,m4a,3gp,3g2,mj2'))).to.be.true
    expect(isMP4CompatibleContainer(buildProbe('matroska,webm'))).to.be.false
    expect(isMP4CompatibleContainer(buildProbe('mpegts'))).to.be.false
    expect(isMP4CompatibleContainer(buildProbe('aac'))).to.be.false
    expect(isMP4CompatibleContainer({ format: {} } as any)).to.be.false

    expect(await canCopyForHLS({ path: 'test.mp4', fps: 30, resolution: 720 }, buildProbe('mov,mp4,m4a,3gp,3g2,mj2'))).to.be.true
    expect(await canCopyForHLS({ path: 'test.mkv', fps: 30, resolution: 720 }, buildProbe('matroska,webm'))).to.be.false
    expect(await canCopyForHLS({ path: 'test.mts', fps: 30, resolution: 720 }, buildProbe('mpegts'))).to.be.false
  })
})
