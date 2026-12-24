import { ffprobePromise } from '@peertube/peertube-ffmpeg'
import { VideoAudioTrackState, VideoAudioTrackTranscodingPayload } from '@peertube/peertube-models'
import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { VideoAudioTrackModel } from '@server/models/video/video-audio-track.js'
import { VideoFileModel } from '@server/models/video/video-file.js'
import {
  MStreamingPlaylist,
  MStreamingPlaylistVideo,
  MUserId,
  MVideo,
  MVideoAudioTrack,
  MVideoWithAllFiles
} from '@server/types/models/index.js'
import { Job } from 'bullmq'
import { move, remove } from 'fs-extra/esm'
import { stat } from 'fs/promises'
import maxBy from 'lodash-es/maxBy.js'
import { basename, join } from 'path'
import { scheduleVideoFederation } from './activitypub/videos/federate.js'
import { updateM3U8AndShaPlaylistUnderLock, updateM3U8AndShaPlaylistUnderLockOrThrow } from './hls.js'
import { JobQueue } from './job-queue/index.js'
import { buildStagingKey, downloadStagingObject, removeStagingObject, storeStagingObject } from './object-storage/staging.js'
import { getHLSResolutionPlaylistFilename } from './paths.js'
import { removeHLSOutput, splitHLSAudioAndVideoUnderLock, storeHLSOutput, transcodeHLSAudioTrack } from './transcoding/hls-transcoding.js'
import { getTranscodingJobPriority } from './transcoding/transcoding-priority.js'
import { VideoPathManager } from './video-path-manager.js'

const logger = createLogger('audio-track')

type InputFile = Pick<VideoAudioTrackTranscodingPayload, 'inputFile' | 'inputFileStaged'>

// If the video already has an audio track in this language, viewers can listen to it until the new one is transcoded
export async function createLocalAudioTrack (options: {
  video: MVideoWithAllFiles
  user: MUserId
  language: string
  label: string | undefined
  file: Express.Multer.File
}): Promise<MVideoAudioTrack> {
  const { video, user, language, label, file } = options

  const input = await persistInputFile(file)

  try {
    const audioTrack = await retryTransactionWrapper(() => {
      return runTransaction(async t => {
        const audioTrack: MVideoAudioTrack = await VideoAudioTrackModel.loadByVideoIdAndLanguage(video.id, language, t) ??
          new VideoAudioTrackModel({ language, videoStreamingPlaylistId: video.getHLSPlaylist().id })

        audioTrack.label = label ?? VideoAudioTrackModel.getLanguageLabel(language)
        audioTrack.state = VideoAudioTrackState.TO_TRANSCODE

        return audioTrack.save({ transaction: t })
      })
    })

    await JobQueue.Instance.createJob({
      type: 'video-audio-track-transcoding',
      payload: { videoUUID: video.uuid, audioTrackId: audioTrack.id, ...input },
      priority: await getTranscodingJobPriority({ user, type: 'vod-optional' })
    })

    return audioTrack
  } catch (err) {
    await removeInputFile(input)

    throw err
  }
}

export async function deleteLocalAudioTrack (audioTrackId: number) {
  await runWithLockedAudioTrack(audioTrackId, async ({ audioTrack, playlist, video }) => {
    await audioTrack.destroy()

    if (!audioTrack.filename) return

    await updateM3U8AndShaPlaylistUnderLock(video, playlist)
    await removeAudioTrackFiles({ video, playlist, filename: audioTrack.filename })
  })
}

// ---------------------------------------------------------------------------

export async function transcodeLocalAudioTrack (options: {
  payload: VideoAudioTrackTranscodingPayload
  job: Job
  abortSignal: AbortSignal
}) {
  const { payload, job, abortSignal } = options

  const audioTrack = await VideoAudioTrackModel.loadWithPlaylistAndVideo(payload.audioTrackId)

  if (audioTrack) {
    const duration = await getPlaylistDuration(audioTrack.VideoStreamingPlaylist)

    const output = await makeInputFileAvailable(payload, inputPath => {
      return transcodeHLSAudioTrack({ inputPath, duration, job, abortSignal })
    })

    try {
      await publishAudioTrack({ audioTrackId: audioTrack.id, output, abortSignal })
    } finally {
      removeHLSOutput(output)
    }
  } else {
    logger.info('Do not transcode audio track %d, it does not exist anymore.', payload.audioTrackId)
  }

  await removeInputFile(payload)
}

export async function onLocalAudioTrackTranscodingFailure (payload: VideoAudioTrackTranscodingPayload) {
  await removeInputFile(payload)

  await VideoAudioTrackModel.update(
    { state: VideoAudioTrackState.TRANSCODING_FAILED },
    { where: { id: payload.audioTrackId, state: VideoAudioTrackState.TO_TRANSCODE } }
  )
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function publishAudioTrack (options: {
  audioTrackId: number
  output: Awaited<ReturnType<typeof transcodeHLSAudioTrack>>
  abortSignal: AbortSignal
}) {
  const { audioTrackId, output, abortSignal } = options

  await runWithLockedAudioTrack(audioTrackId, async ({ audioTrack, playlist, video }) => {
    // Players cannot replace the audio that is muxed in a video file
    const { localFiles, cleanup } = await splitHLSAudioAndVideoUnderLock({ video, playlist, abortSignal })

    try {
      const oldFilename = audioTrack.filename
      const filename = basename(output.videoOutputPath)

      const localFile = await storeHLSOutput({ video, playlist, filename, ...output })
      const { size } = await stat(localFile.videoPath)

      await audioTrack.update({ filename, size, state: VideoAudioTrackState.PUBLISHED })

      await updateM3U8AndShaPlaylistUnderLockOrThrow(video, playlist, { ...localFiles, [filename]: localFile })

      if (oldFilename) await removeAudioTrackFiles({ video, playlist, filename: oldFilename })
    } finally {
      cleanup()
    }

    logger.info('Published audio track %s of video %s.', audioTrack.language, video.uuid)

    scheduleVideoFederation({ video })
  })
}

// The track could have been deleted, or its files could have been moved, before we get the lock
async function runWithLockedAudioTrack (
  audioTrackId: number,
  cb: (options: { audioTrack: MVideoAudioTrack, playlist: MStreamingPlaylistVideo, video: MVideo }) => Promise<void>
) {
  const unlockedTrack = await VideoAudioTrackModel.loadWithPlaylistAndVideo(audioTrackId)
  if (!unlockedTrack) return

  const videoFileMutexReleaser = await VideoPathManager.Instance.lockFiles(unlockedTrack.VideoStreamingPlaylist.Video.uuid)

  try {
    const audioTrack = await VideoAudioTrackModel.loadWithPlaylistAndVideo(audioTrackId)
    if (!audioTrack) return

    await cb({ audioTrack, playlist: audioTrack.VideoStreamingPlaylist, video: audioTrack.VideoStreamingPlaylist.Video })
  } finally {
    videoFileMutexReleaser()
  }
}

async function removeAudioTrackFiles (options: {
  video: MVideo
  playlist: MStreamingPlaylist
  filename: string
}) {
  const { video, playlist, filename } = options

  await video.removeStreamingPlaylistFile(playlist, filename)
  await video.removeStreamingPlaylistFile(playlist, getHLSResolutionPlaylistFilename(filename))
}

async function getPlaylistDuration (playlist: MStreamingPlaylistVideo) {
  const videoFiles = await VideoFileModel.listByStreamingPlaylist(playlist.id)
  const videoFile = maxBy(videoFiles.filter(f => f.hasVideo()), 'resolution')

  const { metadata } = await VideoFileModel.loadWithMetadata(videoFile.id)
  if (metadata?.format?.duration) return metadata.format.duration

  return VideoPathManager.Instance.makeAvailableVideoFile(videoFile.withVideoOrPlaylist(playlist), async path => {
    const { format } = await ffprobePromise(path)

    return format.duration
  })
}

// ---------------------------------------------------------------------------

// The process that runs the job does not have access to the uploaded file if it is not the one that received it
async function persistInputFile (file: Express.Multer.File): Promise<InputFile> {
  const filename = basename(file.path)

  if (CONFIG.OBJECT_STORAGE.ENABLED) {
    const key = buildStagingKey('VIDEO_AUDIO_TRACKS', filename)

    await storeStagingObject({ key, inputPath: file.path, contentType: file.mimetype })
    await remove(file.path)

    return { inputFile: key, inputFileStaged: true }
  }

  const destination = join(CONFIG.STORAGE.TMP_PERSISTENT_DIR, filename)
  await move(file.path, destination)

  return { inputFile: destination, inputFileStaged: false }
}

async function makeInputFileAvailable<T> (input: InputFile, cb: (path: string) => Promise<T>) {
  if (!input.inputFileStaged) return cb(input.inputFile)

  const destination = VideoPathManager.Instance.buildTMPDestination(input.inputFile)

  try {
    await downloadStagingObject({ key: input.inputFile, destination })

    return await cb(destination)
  } finally {
    await remove(destination)
  }
}

async function removeInputFile (input: InputFile) {
  try {
    if (input.inputFileStaged) await removeStagingObject(input.inputFile)
    else await remove(input.inputFile)
  } catch (err) {
    logger.error('Cannot remove input file of an audio track.', { input, err })
  }
}
