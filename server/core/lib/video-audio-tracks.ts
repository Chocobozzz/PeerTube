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
  MUser,
  MVideo,
  MVideoAudioTrack,
  MVideoFile,
  MVideoFull,
  MVideoWithFile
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
import { autoBlacklistVideoIfNeeded } from './video-blacklist.js'
import { VideoPathManager } from './video-path-manager.js'

const logger = createLogger('audio-track')

type InputFile = Pick<VideoAudioTrackTranscodingPayload, 'inputFile' | 'inputFileStaged'>

export class AudioTrackBeingTranscodedError extends Error {
}

// If the video already has an audio track in this language, viewers can listen to it until the new one is transcoded
export async function createLocalAudioTrack (options: {
  video: MVideoFull
  user: MUser
  language: string
  label: string | undefined
  file: Express.Multer.File
}): Promise<MVideoAudioTrack> {
  const { video, user, language, file } = options
  const label = options.label ?? VideoAudioTrackModel.getLanguageLabel(language)

  const input = await persistInputFile(file)

  let audioTrack: MVideoAudioTrack

  try {
    await autoBlacklistVideoIfNeeded({
      video,
      user,
      // The name and the description of the video did not change, so its automatic tags are still up to date
      holdIfAutoTagPolicy: false,
      isRemote: false,
      isNew: false,
      isNewFile: true
    })

    audioTrack = await retryTransactionWrapper(() => {
      return runTransaction(async transaction => {
        const existingTrack = await VideoAudioTrackModel.loadByVideoIdAndLanguage(video.id, language, transaction)

        // Another request could have added this track after the checks of the validator
        if (existingTrack?.isBeingTranscoded()) throw new AudioTrackBeingTranscodedError()

        const audioTrack: MVideoAudioTrack = existingTrack ??
          new VideoAudioTrackModel({ language, videoStreamingPlaylistId: video.getHLSPlaylist().id })

        // The label is replaced at the same time as the audio
        if (!audioTrack.filename) audioTrack.label = label

        audioTrack.state = VideoAudioTrackState.TO_TRANSCODE
        audioTrack.inputFileSize = file.size

        return audioTrack.save({ transaction })
      })
    }, { retryUniqueConstraintViolation: true })
  } catch (err) {
    await removeInputFile(input)

    throw err
  }

  const payload: VideoAudioTrackTranscodingPayload = { videoUUID: video.uuid, audioTrackId: audioTrack.id, label, ...input }

  try {
    await JobQueue.Instance.createJob({
      type: 'video-audio-track-transcoding',
      payload,
      priority: await getTranscodingJobPriority({ user, type: 'vod-optional' })
    })
  } catch (err) {
    await onLocalAudioTrackTranscodingFailure(payload)

    throw err
  }

  return audioTrack
}

export async function deleteLocalAudioTrack (audioTrackId: number) {
  const removedJobs = await JobQueue.Instance.removeOrCancelJobs(
    'video-audio-track-transcoding',
    job => (job.data as VideoAudioTrackTranscodingPayload).audioTrackId === audioTrackId
  )

  for (const job of removedJobs) {
    await removeInputFile(job.data as VideoAudioTrackTranscodingPayload)
  }

  await runWithLockedAudioTrack(audioTrackId, async ({ audioTrack, playlist, video }) => {
    const { filename } = audioTrack

    if (filename) {
      try {
        // Do not list the track in the playlist anymore
        await audioTrack.update({ filename: null })

        await updateM3U8AndShaPlaylistUnderLockOrThrow(video, playlist)
      } catch (err) {
        logger.error('Cannot remove audio track %s of video %s from the master playlist.', audioTrack.language, video.uuid, { err })

        // The user can delete the track again, or add another file because we already removed the previous one from the queue
        await audioTrack.update({
          filename,

          ...(removedJobs.length !== 0 && audioTrack.isBeingTranscoded()
            ? { state: VideoAudioTrackState.TRANSCODING_FAILED, inputFileSize: 0 }
            : {})
        })

        // The master playlist may have been updated before the error
        await updateM3U8AndShaPlaylistUnderLock(video, playlist)

        throw err
      }

      await removeOldFiles({ video, playlist, oldFiles: [], oldFilename: filename })
    }

    await audioTrack.destroy()
  })
}

// Size that is added to the quota of a user who receives a copy of all the files of the video
export async function getMaxQualityBytesWithAudioTracks (video: MVideoWithFile) {
  const playlistIds = video.VideoStreamingPlaylists.map(p => p.id)

  return video.getMaxQualityBytes() + await VideoAudioTrackModel.getTotalSizeOfPlaylists(playlistIds)
}

// Size that is added to the quota of a user who receives the video, with the audio files that are waiting for their transcoding
export async function getMaxQualityBytesWithPendingAudioTracks (video: MVideoWithFile) {
  const playlistIds = video.VideoStreamingPlaylists.map(p => p.id)

  return await getMaxQualityBytesWithAudioTracks(video) + await VideoAudioTrackModel.getTotalInputFileSizeOfPlaylists(playlistIds)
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
      await publishAudioTrack({ audioTrackId: audioTrack.id, label: payload.label, output, abortSignal })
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
    { state: VideoAudioTrackState.TRANSCODING_FAILED, inputFileSize: 0 },
    { where: { id: payload.audioTrackId, state: VideoAudioTrackState.TO_TRANSCODE } }
  )
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

// The files that are listed by the current master playlist are removed at the end, so the video still works if a step fails
async function publishAudioTrack (options: {
  audioTrackId: number
  label: string
  output: Awaited<ReturnType<typeof transcodeHLSAudioTrack>>
  abortSignal: AbortSignal
}) {
  const { audioTrackId, label, output, abortSignal } = options

  await runWithLockedAudioTrack(audioTrackId, async ({ audioTrack, playlist, video }) => {
    // The job could have been cancelled while we were waiting for the lock
    abortSignal.throwIfAborted()

    // Players cannot replace the audio that is muxed in a video file
    const { localFiles, oldFiles, cleanup } = await splitHLSAudioAndVideoUnderLock({ video, playlist, abortSignal })

    try {
      const oldFilename = audioTrack.filename
      const filename = basename(output.videoOutputPath)

      const localFile = await storeHLSOutput({ video, playlist, filename, ...output })
      const { size } = await stat(localFile.videoPath)

      await audioTrack.update({ label, filename, size })
      await updateM3U8AndShaPlaylistUnderLockOrThrow(video, playlist, { ...localFiles, [filename]: localFile })
      await audioTrack.update({ state: VideoAudioTrackState.PUBLISHED, inputFileSize: 0 })

      logger.info('Published audio track %s of video %s.', audioTrack.language, video.uuid)

      scheduleVideoFederation({ video })

      await removeOldFiles({ video, playlist, oldFiles, oldFilename })
    } finally {
      cleanup()
    }
  })
}

// The master playlist does not list these files anymore, so the publication or the deletion of the audio track must not fail
async function removeOldFiles (options: {
  video: MVideo
  playlist: MStreamingPlaylist
  oldFiles: MVideoFile[]
  oldFilename: string | null
}) {
  const { video, playlist, oldFiles, oldFilename } = options

  const removals = oldFiles.map(oldFile => ({
    filename: oldFile.filename,
    removeFile: () => video.removeStreamingPlaylistVideoFile(playlist, oldFile)
  }))

  if (oldFilename) {
    removals.push({
      filename: oldFilename,
      removeFile: () => removeAudioTrackFiles({ video, playlist, filename: oldFilename })
    })
  }

  for (const { filename, removeFile } of removals) {
    try {
      await removeFile()
    } catch (err) {
      logger.error('Cannot remove old file %s after the update of an audio track of video %s.', filename, video.uuid, { err })
    }
  }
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

    try {
      await storeStagingObject({ key, inputPath: file.path, contentType: file.mimetype })
    } finally {
      await remove(file.path)
    }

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
