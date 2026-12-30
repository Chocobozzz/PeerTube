import { buildAspectRatio } from '@peertube/peertube-core-utils'
import {
  MergeAudioTranscodeOptions,
  TranscodeVODOptionsType,
  VideoTranscodeOptions,
  getVideoStreamDuration
} from '@peertube/peertube-ffmpeg'
import { FileStorage, VideoFileStream } from '@peertube/peertube-models'
import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { computeOutputFPS } from '@server/helpers/ffmpeg/index.js'
import { deleteFileAndCatch } from '@server/helpers/fs.js'
import { createLogger } from '@server/helpers/logger.js'
import { createTorrentForFileFromPath } from '@server/lib/webtorrent.js'
import { VideoInfohashModel } from '@server/models/video/video-infohash.js'
import { VideoModel } from '@server/models/video/video.js'
import { MVideoFile, MVideoFull } from '@server/types/models/index.js'
import { Job } from 'bullmq'
import { copyFile } from 'fs/promises'
import { join } from 'path'
import { CONFIG } from '../../initializers/config.js'
import { VideoFileModel } from '../../models/video/video-file.js'
import { makeCommonFileAvailableIn } from '../object-storage/common-files.js'
import { generateWebVideoFilename } from '../paths.js'
import { buildNewFile, moveAndSaveNewOriginalFileIfNeeded, storeNewWebVideoFile } from '../video-file.js'
import { addLocalOrRemoteStoryboardJobIfNeeded } from '../video-jobs.js'
import { VideoPathManager } from '../video-path-manager.js'
import { buildFFmpegVOD } from './shared/index.js'
import { resolveTranscodingOriginalSource } from './transcoding-original-file.js'
import { canDoQuickTranscode } from './transcoding-quick-transcode.js'
import { buildOriginalFileResolution } from './transcoding-resolutions.js'

const logger = createLogger('transcoding')

// Optimize the original video file and replace it. The resolution is not changed.
export async function optimizeOriginalVideofile (options: {
  video: MVideoFull
  job: Job
  abortSignal: AbortSignal
}) {
  const { job, abortSignal } = options

  const transcodeDirectory = CONFIG.STORAGE.TMP_DIR
  const newExtname = '.mp4'

  // Will be released by our transcodeVOD function once ffmpeg is ran
  const inputFileMutexReleaser = await VideoPathManager.Instance.lockFiles(options.video.uuid)

  try {
    const video = await VideoModel.loadFull(options.video.id)
    const inputVideoFile = video.getMaxQualityFile(VideoFileStream.VIDEO)

    const result = await VideoPathManager.Instance.makeAvailableVideoFile(inputVideoFile, async videoInputPath => {
      const videoOutputPath = join(transcodeDirectory, video.id + '-transcoded' + newExtname)

      const transcodeType: TranscodeVODOptionsType = await canDoQuickTranscode(videoInputPath, CONFIG.TRANSCODING.FPS.MAX)
        ? 'quick-transcode'
        : 'video'

      const resolution = buildOriginalFileResolution(inputVideoFile.resolution)
      const fps = computeOutputFPS({ inputFPS: inputVideoFile.fps, resolution, isOriginResolution: true, type: 'vod' })

      try {
        // Could be very long!
        await buildFFmpegVOD({ job, abortSignal }).transcode({
          type: transcodeType,

          videoInputPath,
          outputPath: videoOutputPath,

          inputFileMutexReleaser,

          resolution,
          fps
        })

        const { videoFile } = await onWebVideoFileTranscoding({
          video,
          videoOutputPath,
          webInputFile: inputVideoFile,
          webInputFilePath: videoInputPath
        })

        return { transcodeType, videoFile }
      } finally {
        // Cleanup temporary files
        deleteFileAndCatch(videoOutputPath)
      }
    })

    return result
  } finally {
    inputFileMutexReleaser()
  }
}

// Transcode the original/old/source video file to a lower resolution compatible with web browsers
export async function transcodeNewWebVideoResolution (options: {
  video: MVideoFull
  resolution: number
  fps: number
  useKeptOriginalFile?: boolean
  job: Job
  abortSignal: AbortSignal
}) {
  const { video: videoArg, resolution, fps, useKeptOriginalFile, job, abortSignal } = options

  const transcodeDirectory = CONFIG.STORAGE.TMP_DIR
  const newExtname = '.mp4'

  const inputFileMutexReleaser = await VideoPathManager.Instance.lockFiles(videoArg.uuid)

  try {
    const video = await VideoModel.loadFull(videoArg.uuid)
    const keptOriginalSource = await resolveTranscodingOriginalSource({
      video,
      requireKeptOriginal: useKeptOriginalFile
    })

    const transcodeFromInput = async ({ videoPath, separatedAudioPath }: { videoPath: string, separatedAudioPath?: string }) => {
      const filename = generateWebVideoFilename(resolution, newExtname)
      const videoOutputPath = join(transcodeDirectory, filename)

      const transcodeOptions: VideoTranscodeOptions = {
        type: 'video',

        videoInputPath: videoPath,
        separatedAudioInputPath: separatedAudioPath,

        outputPath: videoOutputPath,

        inputFileMutexReleaser,

        resolution,
        fps
      }

      try {
        await buildFFmpegVOD({ job, abortSignal }).transcode(transcodeOptions)

        return await onWebVideoFileTranscoding({ video, videoOutputPath })
      } finally {
        // Cleanup temporary files
        deleteFileAndCatch(videoOutputPath)
      }
    }

    if (keptOriginalSource) {
      logger.info(
        'Using kept original file %s as Web Video transcoding source for %s.',
        keptOriginalSource.keptOriginalFilename,
        video.uuid
      )
    }

    const result = keptOriginalSource
      ? await VideoPathManager.Instance.makeAvailableOriginalVideoFile(
        keptOriginalSource,
        videoPath => transcodeFromInput({ videoPath })
      )
      : await VideoPathManager.Instance.makeAvailableMaxQualityFiles(video, transcodeFromInput)

    return result
  } finally {
    inputFileMutexReleaser()
  }
}

// Merge an image with an audio file to create a video
export async function mergeAudioVideofile (options: {
  video: MVideoFull
  resolution: number
  fps: number
  job: Job
  abortSignal: AbortSignal
}) {
  const { video: videoArg, resolution, fps, job, abortSignal } = options

  const transcodeDirectory = CONFIG.STORAGE.TMP_DIR
  const newExtname = '.mp4'

  const inputFileMutexReleaser = await VideoPathManager.Instance.lockFiles(videoArg.uuid)

  try {
    const video = await VideoModel.loadFull(videoArg.uuid)
    const inputVideoFile = video.getMaxQualityFile(VideoFileStream.AUDIO)

    const result = await VideoPathManager.Instance.makeAvailableVideoFile(inputVideoFile, async audioInputPath => {
      const videoOutputPath = join(transcodeDirectory, video.id + '-transcoded' + newExtname)

      // If the user updates the video thumbnails during transcoding
      const thumbnail = video.getBestThumbnail('16:9')
      const tmpThumbnailPath = join(CONFIG.STORAGE.TMP_DIR, thumbnail.filename)

      if (thumbnail.storage === FileStorage.OBJECT_STORAGE) {
        await makeCommonFileAvailableIn('thumbnails', thumbnail.filename, tmpThumbnailPath)
      } else {
        await copyFile(thumbnail.getFSPath(), tmpThumbnailPath)
      }

      const transcodeOptions: MergeAudioTranscodeOptions = {
        type: 'merge-audio',

        videoInputPath: tmpThumbnailPath,
        audioPath: audioInputPath,

        outputPath: videoOutputPath,

        inputFileMutexReleaser,

        resolution,
        fps
      }

      try {
        await buildFFmpegVOD({ job, abortSignal }).transcode(transcodeOptions)

        await onWebVideoFileTranscoding({
          video,
          videoOutputPath,
          webInputFile: inputVideoFile,
          webInputFilePath: audioInputPath,
          wasAudioFile: true
        })
      } finally {
        // Cleanup temporary files
        deleteFileAndCatch(tmpThumbnailPath)
        deleteFileAndCatch(videoOutputPath)
      }
    })

    return result
  } finally {
    inputFileMutexReleaser()
  }
}

export async function onWebVideoFileTranscoding (options: {
  video: MVideoFull
  videoOutputPath: string
  wasAudioFile?: boolean // default false

  // Safe to delete
  webInputFile?: MVideoFile

  // Local copy of `webInputFile`, if the caller has one
  webInputFilePath?: string
}) {
  const { video, videoOutputPath, wasAudioFile, webInputFile, webInputFilePath } = options

  const mutexReleaser = await VideoPathManager.Instance.lockFiles(video.uuid)

  let videoFile = await buildNewFile({ mode: 'web-video', input: { path: videoOutputPath } })
  videoFile.videoId = video.id

  let infoHashOfFile: string
  let rollbackNewVideoFile: () => Promise<void>

  try {
    await video.reload()

    // ffmpeg generated a new video file, so update the video duration
    // See https://trac.ffmpeg.org/ticket/5456
    if (wasAudioFile) {
      video.duration = await getVideoStreamDuration(videoOutputPath)
      video.aspectRatio = buildAspectRatio({ width: videoFile.width, height: videoFile.height })
      await video.save()
    }

    const { localPath, cleanup, rollback } = await storeNewWebVideoFile({ video, videoFile, input: { path: videoOutputPath } })
    // If a later step fails, remove the file we just stored instead of leaving it orphaned
    rollbackNewVideoFile = rollback

    try {
      const { infoHash, torrentFilename, torrentStorage } = await createTorrentForFileFromPath(video, videoFile, localPath)
      videoFile.torrentFilename = torrentFilename
      videoFile.torrentStorage = torrentStorage
      infoHashOfFile = infoHash
    } finally {
      await cleanup()
    }

    if (webInputFile) {
      await moveAndSaveNewOriginalFileIfNeeded({ video, webInputFile, webInputFilePath })

      // Reload the file: another job may have updated it (its torrent filename for example) while we were transcoding
      const inputFileToDelete = await VideoFileModel.load(webInputFile.id)

      if (inputFileToDelete) {
        await video.removeWebVideoFile(inputFileToDelete)
        await inputFileToDelete.destroy()
      }
    }

    const existingFile = await VideoFileModel.loadWebVideoFile({ videoId: video.id, fps: videoFile.fps, resolution: videoFile.resolution })
    if (existingFile) await video.removeWebVideoFile(existingFile)

    await retryTransactionWrapper(() => {
      return runTransaction(async t => {
        videoFile = await VideoFileModel.customUpsert(videoFile, 'video', t)
        await VideoInfohashModel.replaceFileInfohash(videoFile.id, infoHashOfFile, t)
      })
    })

    video.VideoFiles = await video.$get('VideoFiles')

    if (wasAudioFile) {
      await addLocalOrRemoteStoryboardJobIfNeeded({ video, federate: false })
    }

    return { videoFile }
  } catch (err) {
    await rollbackNewVideoFile?.()
    throw err
  } finally {
    mutexReleaser()
  }
}
