import { getDefaultAvailableEncoders } from '@peertube/peertube-ffmpeg'
import { EncoderOptions, EncoderOptionsBuilderParams } from '@peertube/peertube-models'
import { getAudioStreamCodec } from '@peertube/peertube-server/core/helpers/ffmpeg/codecs.js'
import { expect } from 'chai'
import { FfprobeData } from 'fluent-ffmpeg'

type FakeAudioStream = {
  codecName: string
  bitrate?: number
  channelLayout?: string
}

function buildProbe (audioStream?: FakeAudioStream) {
  const streams = audioStream
    ? [
      {
        codec_type: 'audio',
        codec_name: audioStream.codecName,
        bit_rate: audioStream.bitrate,
        channel_layout: audioStream.channelLayout ?? 'stereo'
      }
    ]
    : []

  return { streams, format: { filename: 'fake.mp4' } } as unknown as FfprobeData
}

describe('FFmpeg codecs', function () {
  describe('HLS audio codec', function () {
    it('Should get the codec of known audio codecs', async function () {
      const expected = {
        aac: 'mp4a.40.2',
        mp3: 'mp4a.40.34',
        opus: 'opus',
        vorbis: 'vorbis',
        flac: 'fLaC',
        ac3: 'ac-3',
        eac3: 'ec-3'
      }

      for (const [ codecName, hlsCodec ] of Object.entries(expected)) {
        expect(await getAudioStreamCodec('fake.mp4', buildProbe({ codecName }))).to.equal(hlsCodec)
      }
    })

    it('Should not declare an unknown audio codec', async function () {
      expect(await getAudioStreamCodec('fake.mp4', buildProbe({ codecName: 'pcm_s16le' }))).to.equal('')
    })

    it('Should not declare an audio codec without audio stream', async function () {
      expect(await getAudioStreamCodec('fake.mp4', buildProbe())).to.equal('')
    })
  })

  describe('Default AAC encoder options', function () {
    async function getAACOutputOptions (options: {
      stream: FakeAudioStream
      canCopyAudio: boolean
      streamNum?: number
      resolution?: number // default 1080
    }) {
      const builder = getDefaultAvailableEncoders().vod.aac.default

      return builder({
        input: 'fake.mp4',
        inputProbe: buildProbe(options.stream),
        canCopyAudio: options.canCopyAudio,
        streamNum: options.streamNum,
        resolution: options.resolution ?? 1080
      } as EncoderOptionsBuilderParams)
    }

    function expectBitrate (result: EncoderOptions, expected: string, bitrateOption = '-b:a') {
      expect(result.copy).to.not.equal(true)

      const index = result.outputOptions.indexOf(bitrateOption)
      expect(index).to.not.equal(-1)
      expect(result.outputOptions[index + 1]).to.equal(expected)
    }

    it('Should copy an AAC stream if allowed', async function () {
      const result = await getAACOutputOptions({ stream: { codecName: 'aac', bitrate: 284_000 }, canCopyAudio: true })

      expect(result.copy).to.equal(true)
    })

    it('Should keep the bitrate of an AAC stream that cannot be copied', async function () {
      expectBitrate(await getAACOutputOptions({ stream: { codecName: 'aac', bitrate: 284_000 }, canCopyAudio: false }), '284k')
    })

    it('Should cap the bitrate of a high bitrate AAC stream', async function () {
      expectBitrate(await getAACOutputOptions({ stream: { codecName: 'aac', bitrate: 512_000 }, canCopyAudio: false }), '384k')
    })

    it('Should not copy and cap the bitrate of a high bitrate AAC stream', async function () {
      expectBitrate(await getAACOutputOptions({ stream: { codecName: 'aac', bitrate: 512_000 }, canCopyAudio: true }), '384k')
    })

    it('Should not copy an AAC stream with unknown bitrate', async function () {
      expectBitrate(await getAACOutputOptions({ stream: { codecName: 'aac' }, canCopyAudio: true }), '256k')
    })

    it('Should not copy an AAC stream with an unknown channel layout', async function () {
      for (const channelLayout of [ 'unknown', 'quad', '' ]) {
        const result = await getAACOutputOptions({ stream: { codecName: 'aac', bitrate: 192_000, channelLayout }, canCopyAudio: true })

        expectBitrate(result, '192k')
      }
    })

    it('Should keep the bitrate of a low bitrate stream', async function () {
      expectBitrate(await getAACOutputOptions({ stream: { codecName: 'aac', bitrate: 48_000 }, canCopyAudio: false }), '48k')
      expectBitrate(await getAACOutputOptions({ stream: { codecName: 'mp3', bitrate: 32_000 }, canCopyAudio: true }), '32k')
    })

    it('Should use the max bitrate for a FLAC stream with unknown bitrate', async function () {
      expectBitrate(await getAACOutputOptions({ stream: { codecName: 'flac' }, canCopyAudio: false }), '384k')
    })

    it('Should use an average bitrate for a non FLAC stream with unknown bitrate', async function () {
      expectBitrate(await getAACOutputOptions({ stream: { codecName: 'opus' }, canCopyAudio: false }), '256k')
    })

    it('Should never copy and keep the bitrate of an MP3 stream', async function () {
      expectBitrate(await getAACOutputOptions({ stream: { codecName: 'mp3', bitrate: 192_000 }, canCopyAudio: true }), '192k')
    })

    it('Should cap the bitrate for low resolutions', async function () {
      for (const resolution of [ 144, 240, 360 ]) {
        expectBitrate(
          await getAACOutputOptions({ stream: { codecName: 'aac', bitrate: 320_000 }, canCopyAudio: false, resolution }),
          '128k'
        )
        expectBitrate(await getAACOutputOptions({ stream: { codecName: 'flac' }, canCopyAudio: false, resolution }), '128k')
        expectBitrate(await getAACOutputOptions({ stream: { codecName: 'opus' }, canCopyAudio: false, resolution }), '128k')
        expectBitrate(
          await getAACOutputOptions({ stream: { codecName: 'mp3', bitrate: 96_000 }, canCopyAudio: false, resolution }),
          '96k'
        )
      }
    })

    it('Should not apply the low resolution cap to higher resolutions or audio only outputs', async function () {
      for (const resolution of [ 0, 480, 720 ]) {
        expectBitrate(
          await getAACOutputOptions({ stream: { codecName: 'aac', bitrate: 320_000 }, canCopyAudio: false, resolution }),
          '320k'
        )
      }
    })

    it('Should suffix the bitrate option with the stream number', async function () {
      const result = await getAACOutputOptions({ stream: { codecName: 'mp3', bitrate: 192_000 }, canCopyAudio: false, streamNum: 0 })

      expectBitrate(result, '192k', '-b:a:0')
    })
  })
})
