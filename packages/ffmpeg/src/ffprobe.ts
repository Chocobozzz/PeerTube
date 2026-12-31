import { buildAspectRatio, forceNumber, pick, redactUrlSecrets } from '@peertube/peertube-core-utils'
import { VideoResolution, VideoStereo3D } from '@peertube/peertube-models'
import ffmpeg, { FfprobeData } from 'fluent-ffmpeg'
import { buildInputFormatWhitelistOptions, buildInputHttpOptions, buildInputTLSOptions } from './ffmpeg-utils.js'

/**
 * Helpers to run ffprobe and extract data from the JSON output
 */

export function ffprobePromise (
  input: string,
  options: {
    // Only for tests that probe HLS playlists of the instance: inputs are restricted to some formats otherwise
    disableFormatWhitelist?: boolean
  } = {}
) {
  return new Promise<FfprobeData>((res, rej) => {
    const formatWhitelistOptions = buildInputFormatWhitelistOptions(input, pick(options, [ 'disableFormatWhitelist' ]))

    const inputOptions = [ ...formatWhitelistOptions, ...buildInputHttpOptions(input), ...buildInputTLSOptions(input) ]

    ffmpeg.ffprobe(input, [ '-show_chapters', ...inputOptions ], (err, data) => {
      if (err) {
        // The input can be a pre-signed URL or a RTMP URL containing the stream key: don't leak them in logs
        err.message = redactUrlSecrets(err.message)

        return rej(err)
      }

      return res(data)
    })
  })
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

const imageCodecs = new Set([
  'ansi',
  'apng',
  'bintext',
  'bmp',
  'brender_pix',
  'dpx',
  'exr',
  'fits',
  'gem',
  'gif',
  'jpeg2000',
  'jpgls',
  'mjpeg',
  'mjpegb',
  'msp2',
  'pam',
  'pbm',
  'pcx',
  'pfm',
  'pgm',
  'pgmyuv',
  'pgx',
  'photocd',
  'pictor',
  'png',
  'ppm',
  'psd',
  'sgi',
  'sunrast',
  'svg',
  'targa',
  'tiff',
  'txd',
  'webp',
  'xbin',
  'xbm',
  'xface',
  'xpm',
  'xwd'
])

export async function isAudioFile (path: string, existingProbe?: FfprobeData) {
  const videoStream = await getVideoStream(path, existingProbe)
  if (!videoStream) return true

  if (imageCodecs.has(videoStream.codec_name)) return true

  return false
}

export async function hasAudioStream (path: string, existingProbe?: FfprobeData) {
  const { audioStream } = await getAudioStream(path, existingProbe)

  return !!audioStream
}

export async function getAudioStream (videoPath: string, existingProbe?: FfprobeData) {
  const data = existingProbe || await ffprobePromise(videoPath)

  if (Array.isArray(data.streams)) {
    const audioStream = data.streams.find(stream => stream['codec_type'] === 'audio')

    if (audioStream) {
      return {
        absolutePath: data.format.filename,
        audioStream,
        bitrate: forceNumber(audioStream['bit_rate'])
      }
    }
  }

  return { absolutePath: data.format.filename }
}

const MAX_AUDIO_KBITRATE = 384
// Viewers of low resolutions are likely on slow connections
const MAX_LOW_RESOLUTION_AUDIO_KBITRATE = 128

export function getTargetAudioKBitrate (options: {
  type: string
  bitrate: number
  // Target video resolution, 0 for audio only output
  resolution: number
}) {
  const { type, bitrate, resolution } = options

  const maxKBitrate = resolution && resolution < VideoResolution.H_480P
    ? MAX_LOW_RESOLUTION_AUDIO_KBITRATE
    : MAX_AUDIO_KBITRATE

  // If we did not manage to get the bitrate, use an average value
  if (!bitrate) {
    // We expect uploader wants a high quality audio if the input is in FLAC format
    if (type === 'flac') return maxKBitrate

    return Math.min(maxKBitrate, 256)
  }

  return Math.min(maxKBitrate, Math.round(bitrate / 1000))
}

export function isAudioBitrateCopyable (bitrate: number) {
  if (!bitrate) return false

  return Math.round(bitrate / 1000) <= MAX_AUDIO_KBITRATE
}

// ---------------------------------------------------------------------------
// Video
// ---------------------------------------------------------------------------

export async function getVideoStreamDimensionsInfo (path: string, existingProbe?: FfprobeData) {
  const videoStream = await getVideoStream(path, existingProbe)
  if (!videoStream) {
    return {
      width: 0,
      height: 0,
      ratio: 0,
      resolution: VideoResolution.H_NOVIDEO,
      isPortraitMode: false
    }
  }

  const rotation = videoStream.rotation
    ? videoStream.rotation + ''
    : undefined

  if (rotation === '90' || rotation === '-90') {
    const width = videoStream.width
    videoStream.width = videoStream.height
    videoStream.height = width
  }

  return {
    width: videoStream.width,
    height: videoStream.height,
    ratio: buildAspectRatio({ width: videoStream.width, height: videoStream.height }),
    resolution: Math.min(videoStream.height, videoStream.width),
    isPortraitMode: videoStream.height > videoStream.width,
    hasRotation: rotation !== undefined && rotation !== '0'
  }
}

// Names of av_stereo3d_type_name()
const stereo3DTypes = new Set([
  'side by side',
  'top and bottom',
  'frame alternate',
  'checkerboard',
  'side by side (quincunx subsampling)',
  'interleaved lines',
  'interleaved columns',
  'unspecified'
])

/**
 * The 3D packing that the container declares for the video stream (Matroska's StereoMode, the st3d box of MP4),
 * `inverted` when the right eye comes first. The frame packing SEI of H.264 is in the frames and ffprobe does not tell it here.
 */
export async function getVideoStreamStereo3D (path: string, existingProbe?: FfprobeData): Promise<VideoStereo3D> {
  const videoStream = await getVideoStream(path, existingProbe)

  // fluent-ffmpeg merges the side data blocks of the stream into the stream: only the "Stereo 3D" one has `inverted`
  if (videoStream?.inverted === undefined) return undefined

  // But another block may have overwritten `type`
  const type = videoStream.type + ''
  if (!stereo3DTypes.has(type)) return undefined

  return rotateStereo3D({ type, inverted: forceNumber(videoStream.inverted) === 1 }, forceNumber(videoStream.rotation || 0))
}

function rotateStereo3D (stereo3D: VideoStereo3D, rotation: number): VideoStereo3D {
  const angle = ((rotation % 360) + 360) % 360
  if (angle === 0) return stereo3D

  const { type, inverted } = stereo3D

  if (type !== 'side by side' && type !== 'top and bottom') {
    // A rotation does not change alternate frames, and we don't need to know how it changes the other packings
    return type === 'frame alternate'
      ? stereo3D
      : { type: 'unspecified', inverted: false }
  }

  if (angle === 180) return { type, inverted: !inverted }

  if (angle === 90) {
    // The left half goes to the bottom, the top half to the left
    return type === 'side by side'
      ? { type: 'top and bottom', inverted: !inverted }
      : { type: 'side by side', inverted }
  }

  if (angle === 270) {
    // The left half goes to the top, the top half to the right
    return type === 'side by side'
      ? { type: 'top and bottom', inverted }
      : { type: 'side by side', inverted: !inverted }
  }

  // ffmpeg does not keep the views in halves of the frame
  return { type: 'unspecified', inverted: false }
}

export async function getVideoStreamFPS (path: string, existingProbe?: FfprobeData) {
  const videoStream = await getVideoStream(path, existingProbe)
  if (!videoStream) return 0

  for (const key of [ 'avg_frame_rate', 'r_frame_rate' ]) {
    const valuesText: string = videoStream[key]
    if (!valuesText) continue

    const [ frames, seconds ] = valuesText.split('/')
    if (!frames || !seconds) continue

    const result = parseInt(frames, 10) / parseInt(seconds, 10)
    if (result > 0) return Math.round(result)
  }

  return 0
}

export async function getVideoStreamBitrate (path: string, existingProbe?: FfprobeData): Promise<number> {
  const metadata = existingProbe || await ffprobePromise(path)

  let bitrate = metadata.format.bit_rate
  if (bitrate && !isNaN(bitrate)) return bitrate

  const videoStream = await getVideoStream(path, existingProbe)
  if (!videoStream) return undefined

  bitrate = forceNumber(videoStream?.bit_rate)
  if (bitrate && !isNaN(bitrate)) return bitrate

  return undefined
}

export async function getVideoStreamDuration (path: string, existingProbe?: FfprobeData) {
  const metadata = existingProbe || await ffprobePromise(path)

  return Math.round(metadata.format.duration)
}

export async function getVideoStream (path: string, existingProbe?: FfprobeData) {
  const metadata = existingProbe || await ffprobePromise(path)

  return metadata.streams.find(s => s.codec_type === 'video')
}

export async function hasVideoStream (path: string, existingProbe?: FfprobeData) {
  const videoStream = await getVideoStream(path, existingProbe)

  return !!videoStream
}

// ---------------------------------------------------------------------------
// Chapters
// ---------------------------------------------------------------------------

export async function getChaptersFromContainer (options: {
  ffmpegInput: string
  maxTitleLength: number
  ffprobe?: FfprobeData
}) {
  const { ffmpegInput, maxTitleLength, ffprobe } = options

  const metadata = ffprobe || await ffprobePromise(ffmpegInput)

  if (!Array.isArray(metadata?.chapters)) return []

  return metadata.chapters
    .map(c => ({
      timecode: Math.round(c.start_time),
      title: (c['TAG:title'] || '').slice(0, maxTitleLength)
    }))
}
