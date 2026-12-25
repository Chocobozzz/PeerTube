import { pick } from '@peertube/peertube-core-utils'
import { canCopyForHLS, getVideoStreamDuration, HLSFromTSTranscodeOptions, HLSTranscodeOptions } from '@peertube/peertube-ffmpeg'
import { FileStorage, VideoResolution } from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { deleteFileAndCatch } from '@server/helpers/fs.js'
import { createTorrentForFileFromPath } from '@server/lib/webtorrent.js'
import { VideoInfohashModel } from '@server/models/video/video-infohash.js'
import { MStreamingPlaylist, MVideo, MVideoFile } from '@server/types/models/index.js'
import { MutexInterface } from 'async-mutex'
import { Job } from 'bullmq'
import { ensureDir, move } from 'fs-extra/esm'
import maxBy from 'lodash-es/maxBy.js'
import { join } from 'path'
import { CONFIG } from '../../initializers/config.js'
import { VideoFileModel } from '../../models/video/video-file.js'
import { VideoStreamingPlaylistModel } from '../../models/video/video-streaming-playlist.js'
import { LocalHLSFiles, renameVideoFileInPlaylist, updateM3U8AndShaPlaylistUnderLock } from '../hls.js'
import { storeHLSFileFromPath } from '../object-storage/videos.js'
import { generateHLSAudioTrackFilename, generateHLSVideoFilename, getHLSResolutionPlaylistFilename } from '../paths.js'
import { createAllCaptionPlaylistsIfNeeded } from '../video-captions.js'
import { buildNewFile } from '../video-file.js'
import { VideoPathManager } from '../video-path-manager.js'
import { buildFFmpegVOD } from './shared/index.js'
import { doesReEncodeKeepsStereo3D } from './transcoding-quick-transcode.js'

// Concat TS segments from a live video to a fragmented mp4 HLS playlist
export async function generateHlsPlaylistResolutionFromTS (options: {
  video: MVideo
  concatenatedTsFilePath: string
  resolution: number
  fps: number
  isAAC: boolean
  inputFileMutexReleaser: MutexInterface.Releaser
  preventInputFileLocking?: boolean
}) {
  return generateHlsPlaylistCommon({
    type: 'hls-from-ts',

    videoInputPath: options.concatenatedTsFilePath,

    ...pick(options, [ 'video', 'resolution', 'fps', 'inputFileMutexReleaser', 'preventInputFileLocking', 'isAAC' ])
  })
}

// Generate an HLS playlist from an input file, and update the master playlist
export function generateHlsPlaylistResolution (options: {
  video: MVideo

  videoInputPath: string
  separatedAudioInputPath: string

  resolution: number
  fps: number
  inputFileMutexReleaser: MutexInterface.Releaser
  separatedAudio: boolean

  job: Job
  abortSignal: AbortSignal
}) {
  return generateHlsPlaylistCommon({
    type: 'hls',

    ...pick(options, [
      'videoInputPath',
      'separatedAudioInputPath',
      'video',
      'resolution',
      'fps',
      'separatedAudio',
      'inputFileMutexReleaser',
      'job',
      'abortSignal'
    ])
  })
}

// Consumes videoOutputPath and m3u8OutputPath: they are moved or deleted
export async function onHLSVideoFileTranscoding (options: {
  video: MVideo
  videoOutputPath: string
  m3u8OutputPath: string
  preventInputFileLocking?: boolean
}) {
  const { video, videoOutputPath, m3u8OutputPath, preventInputFileLocking } = options

  // Create or update the playlist
  const { playlist, generated: playlistGenerated } = await retryTransactionWrapper(() => {
    return runTransaction(async transaction => {
      return VideoStreamingPlaylistModel.loadOrGenerate(video, transaction)
    })
  })

  const newVideoFile = await buildNewFile({ mode: 'hls', input: { path: videoOutputPath } })
  newVideoFile.videoStreamingPlaylistId = playlist.id

  const mutexReleaser = preventInputFileLocking === true
    ? null
    : await VideoPathManager.Instance.lockFiles(video.uuid)

  try {
    await video.reload()
    // A move job may have changed its storage while we were waiting for the lock
    await playlist.reload()
    playlist.Video = video

    const oldFile = await VideoFileModel.loadHLSFile({
      playlistId: playlist.id,
      fps: newVideoFile.fps,
      resolution: newVideoFile.resolution
    })

    const { savedVideoFile, localFiles } = await replaceHLSVideoFileUnderLock({
      video,
      playlist,
      newVideoFile,
      oldFile,
      videoOutputPath,
      m3u8OutputPath
    })

    if (playlistGenerated) {
      await createAllCaptionPlaylistsIfNeeded(video)
    }

    // The new file is still available locally: don't download it again to compute its segments hashes
    await updateM3U8AndShaPlaylistUnderLock(video, playlist, localFiles)

    if (oldFile) await video.removeStreamingPlaylistVideoFile(playlist, oldFile)

    return { videoFile: savedVideoFile }
  } finally {
    if (mutexReleaser) mutexReleaser()

    // Only remains when the files were uploaded in object storage
    removeHLSOutput({ videoOutputPath, m3u8OutputPath })
  }
}

// ---------------------------------------------------------------------------

// Generate an HLS audio rendition that has the same duration as the video
// The caller has to remove the output files
export async function transcodeHLSAudioTrack (options: {
  inputPath: string
  duration: number
  job: Job
  abortSignal: AbortSignal
}): Promise<HLSOutputPaths> {
  const { inputPath, duration, job, abortSignal } = options

  const audioFilename = generateHLSAudioTrackFilename(buildUUID())
  const outputPaths = await buildHLSOutputPaths(audioFilename, 'hls')

  try {
    await buildFFmpegVOD({ job, abortSignal }).transcode({
      type: 'hls',

      videoInputPath: inputPath,
      outputPath: outputPaths.m3u8OutputPath,

      resolution: VideoResolution.H_NOVIDEO,
      fps: 0,

      copyCodecs: false,
      separatedAudio: true,
      audioDuration: duration,

      inputFileMutexReleaser: null,

      hlsPlaylist: {
        videoFilename: audioFilename
      }
    })

    return outputPaths
  } catch (err) {
    removeHLSOutput(outputPaths)

    throw err
  }
}

// Move the audio muxed in the video files of the playlist in its own rendition, without encoding the streams again
// The caller must hold the video files lock, update the playlist files, remove `oldFiles` and then call `cleanup`
export async function splitHLSAudioAndVideoUnderLock (options: {
  video: MVideo
  playlist: MStreamingPlaylist
  abortSignal: AbortSignal
}) {
  const { video, playlist, abortSignal } = options

  const files = await VideoFileModel.listByStreamingPlaylist(playlist.id)
  const muxedFiles = files.filter(f => f.hasAudio() && f.hasVideo())

  const outputs: { paths: HLSOutputPaths, oldFile?: MVideoFile }[] = []
  const cleanup = () => outputs.forEach(({ paths }) => removeHLSOutput(paths))

  let localFiles: LocalHLSFiles = {}

  try {
    // Generate all the files before replacing the first one, so the video files do not change if one of them fails
    if (muxedFiles.length !== 0 && !files.some(f => f.hasAudio() && !f.hasVideo())) {
      const inputFile = maxBy(muxedFiles, 'resolution')

      outputs.push({
        paths: await copyHLSStream({ video, playlist, inputFile, resolution: VideoResolution.H_NOVIDEO, abortSignal })
      })
    }

    for (const oldFile of muxedFiles) {
      outputs.push({
        paths: await copyHLSStream({ video, playlist, inputFile: oldFile, resolution: oldFile.resolution, abortSignal }),
        oldFile
      })
    }

    for (const { paths, oldFile } of outputs) {
      const newVideoFile = await buildNewFile({ mode: 'hls', input: { path: paths.videoOutputPath } })
      newVideoFile.videoStreamingPlaylistId = playlist.id

      const result = await replaceHLSVideoFileUnderLock({ video, playlist, newVideoFile, oldFile, ...paths })

      localFiles = { ...localFiles, ...result.localFiles }
    }
  } catch (err) {
    cleanup()

    throw err
  }

  return { localFiles, oldFiles: muxedFiles, cleanup }
}

// Returns local paths of the stored files, available until the caller removes the output files
export async function storeHLSOutput (options: {
  video: MVideo
  playlist: MStreamingPlaylist
  filename: string
} & HLSOutputPaths) {
  const { video, playlist, filename, videoOutputPath, m3u8OutputPath } = options

  const resolutionPlaylistFilename = getHLSResolutionPlaylistFilename(filename)

  if (playlist.storage === FileStorage.OBJECT_STORAGE) {
    await renameVideoFileInPlaylist(m3u8OutputPath, filename)

    await storeHLSFileFromPath(video, m3u8OutputPath, resolutionPlaylistFilename)
    await storeHLSFileFromPath(video, videoOutputPath, filename)

    return { videoPath: videoOutputPath, resolutionPlaylistPath: m3u8OutputPath }
  }

  const videoFilePath = VideoPathManager.Instance.getFSHLSOutputPath(video, filename)
  await ensureDir(VideoPathManager.Instance.getFSHLSOutputPath(video))

  const resolutionPlaylistPath = VideoPathManager.Instance.getFSHLSOutputPath(video, resolutionPlaylistFilename)

  await move(m3u8OutputPath, resolutionPlaylistPath, { overwrite: true })
  await move(videoOutputPath, videoFilePath, { overwrite: true })

  await renameVideoFileInPlaylist(resolutionPlaylistPath, filename)

  return { videoPath: videoFilePath, resolutionPlaylistPath }
}

export function removeHLSOutput ({ videoOutputPath, m3u8OutputPath }: HLSOutputPaths) {
  deleteFileAndCatch(videoOutputPath)
  deleteFileAndCatch(m3u8OutputPath)
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

type HLSOutputPaths = {
  videoOutputPath: string
  m3u8OutputPath: string
}

async function buildHLSOutputPaths (filename: string, type: 'hls' | 'hls-from-ts'): Promise<HLSOutputPaths> {
  const basePath = join(CONFIG.STORAGE.TMP_DIR, type)
  await ensureDir(basePath)

  return {
    videoOutputPath: join(basePath, filename),
    m3u8OutputPath: join(basePath, getHLSResolutionPlaylistFilename(filename))
  }
}

async function copyHLSStream (options: {
  video: MVideo
  playlist: MStreamingPlaylist
  inputFile: MVideoFile
  resolution: number
  abortSignal: AbortSignal
}) {
  const { video, playlist, inputFile, resolution, abortSignal } = options

  const videoFilename = generateHLSVideoFilename(resolution)
  const outputPaths = await buildHLSOutputPaths(videoFilename, 'hls')

  try {
    await VideoPathManager.Instance.makeAvailableVideoFile(
      inputFile.withVideoOrPlaylist(playlist.withVideo(video)),
      videoInputPath => {
        return buildFFmpegVOD({ abortSignal }).transcode({
          type: 'hls',

          videoInputPath,
          outputPath: outputPaths.m3u8OutputPath,

          resolution,
          fps: inputFile.fps,

          copyCodecs: true,
          separatedAudio: true,

          inputFileMutexReleaser: null,

          hlsPlaylist: {
            videoFilename
          }
        })
      }
    )

    return outputPaths
  } catch (err) {
    removeHLSOutput(outputPaths)

    throw err
  }
}

// The files of `oldFile` are still in the storage because the master playlist may contain them: the caller has to remove them
async function replaceHLSVideoFileUnderLock (options: {
  video: MVideo
  playlist: MStreamingPlaylist
  newVideoFile: MVideoFile
  oldFile: MVideoFile | undefined
} & HLSOutputPaths) {
  const { video, playlist, newVideoFile, oldFile, videoOutputPath, m3u8OutputPath } = options

  newVideoFile.storage = playlist.storage

  const localFile = await storeHLSOutput({
    video,
    playlist,
    filename: newVideoFile.filename,
    videoOutputPath,
    m3u8OutputPath
  })

  // Update video duration if it was not set (in case of a live for example)
  if (!video.duration) {
    video.duration = await getVideoStreamDuration(localFile.videoPath)
    await video.save()
  }

  const { infoHash, torrentFilename, torrentStorage } = await createTorrentForFileFromPath(
    playlist.withVideo(video),
    newVideoFile,
    localFile.videoPath
  )
  newVideoFile.torrentFilename = torrentFilename
  newVideoFile.torrentStorage = torrentStorage

  if (oldFile) await oldFile.destroy()

  const savedVideoFile = await retryTransactionWrapper(() => {
    return runTransaction(async t => {
      const savedVideoFile = await VideoFileModel.customUpsert(newVideoFile, 'streaming-playlist', t) as MVideoFile

      await VideoInfohashModel.replaceFileInfohash(savedVideoFile.id, infoHash, t)

      return savedVideoFile
    })
  })

  return { savedVideoFile, localFiles: { [newVideoFile.filename]: localFile } satisfies LocalHLSFiles }
}

async function generateHlsPlaylistCommon (options: {
  type: 'hls' | 'hls-from-ts'
  video: MVideo

  videoInputPath: string
  separatedAudioInputPath?: string

  resolution: number
  fps: number

  inputFileMutexReleaser: MutexInterface.Releaser
  preventInputFileLocking?: boolean

  separatedAudio?: boolean

  isAAC?: boolean

  job?: Job
  abortSignal?: AbortSignal
}) {
  const {
    type,
    video,
    videoInputPath,
    separatedAudioInputPath,
    resolution,
    fps,
    separatedAudio,
    isAAC,
    job,
    inputFileMutexReleaser,
    preventInputFileLocking,
    abortSignal
  } = options

  const videoFilename = generateHLSVideoFilename(resolution)
  const { videoOutputPath, m3u8OutputPath } = await buildHLSOutputPaths(videoFilename, type)

  const transcodeOptions: HLSTranscodeOptions | HLSFromTSTranscodeOptions = {
    type,

    videoInputPath,
    separatedAudioInputPath,

    outputPath: m3u8OutputPath,

    resolution,
    fps,

    copyCodecs: !separatedAudioInputPath &&
      await canCopyForHLS({ fps, resolution, path: videoInputPath, reEncodeKeepsStereo3D: doesReEncodeKeepsStereo3D() }),

    separatedAudio,

    isAAC,

    inputFileMutexReleaser,

    hlsPlaylist: {
      videoFilename
    }
  }

  try {
    await buildFFmpegVOD({ job, abortSignal }).transcode(transcodeOptions)

    // Ensure the mutex is released if the ffmpeg command failed and did not release it
    if (inputFileMutexReleaser) inputFileMutexReleaser()

    await onHLSVideoFileTranscoding({
      video,
      videoOutputPath,
      preventInputFileLocking,
      m3u8OutputPath
    })
  } finally {
    // Cleanup temporary files
    removeHLSOutput({ videoOutputPath, m3u8OutputPath })
  }
}
