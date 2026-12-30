import { ffprobePromise } from '@peertube/peertube-ffmpeg'
import { VideoAudioTrackState, VideoAudioTrackTranscodingPayload, VideoState } from '@peertube/peertube-models'
import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { VideoAudioTrackModel } from '@server/models/video/video-audio-track.js'
import { VideoFileModel } from '@server/models/video/video-file.js'
import { VideoJobInfoModel } from '@server/models/video/video-job-info.js'
import { VideoStreamingPlaylistModel } from '@server/models/video/video-streaming-playlist.js'
import { VideoModel } from '@server/models/video/video.js'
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
import { readFile, stat } from 'fs/promises'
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
type HLSSplit = Awaited<ReturnType<typeof splitHLSAudioAndVideoUnderLock>>

export class AudioTrackBeingTranscodedError extends Error {
}

export class VideoBeingTranscodedError extends Error {
}

export async function createLocalAudioTrack (options: {
  video: MVideoFull
  user: MUser
  language: string
  label: string | undefined
  file: Express.Multer.File
}): Promise<MVideoAudioTrack> {
  const { user, language, file } = options
  const label = options.label ?? VideoAudioTrackModel.getLanguageLabel(language)

  const input = await persistInputFile(file)

  let audioTrack: MVideoAudioTrack

  try {
    audioTrack = await retryTransactionWrapper(() => {
      return runTransaction(async transaction => {
        // A request that transcodes the video updates its state before looking for pending audio tracks
        // So with this lock, either this request sees our track or we see the new state
        await VideoModel.unscoped().findByPk(options.video.id, { attributes: [ 'id' ], lock: true, transaction })

        const video = await VideoModel.loadFull(options.video.id, transaction)
        const jobInfo = await VideoJobInfoModel.load(video.id, transaction)

        if (video.state === VideoState.TO_TRANSCODE || jobInfo?.pendingTranscode > 0) throw new VideoBeingTranscodedError()

        const existingTrack = await VideoAudioTrackModel.loadByVideoIdAndLanguage(video.id, language, transaction)

        if (existingTrack?.isBeingTranscoded()) throw new AudioTrackBeingTranscodedError()

        await autoBlacklistVideoIfNeeded({
          video,
          user,
          holdIfAutoTagPolicy: false,
          isRemote: false,
          isNew: false,
          isNewFile: true,
          transaction
        })

        const audioTrack: MVideoAudioTrack = existingTrack ??
          new VideoAudioTrackModel({ language, videoStreamingPlaylistId: video.getHLSPlaylist().id })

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

  const payload: VideoAudioTrackTranscodingPayload = { videoUUID: options.video.uuid, audioTrackId: audioTrack.id, label, ...input }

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
        await audioTrack.update({ filename: null })

        await updateM3U8AndShaPlaylistUnderLockOrThrow(video, playlist)
      } catch (err) {
        logger.error('Cannot remove audio track %s of video %s from the master playlist.', audioTrack.language, video.uuid, { err })

        await audioTrack.update({
          filename,

          ...(removedJobs.length !== 0 && audioTrack.isBeingTranscoded()
            ? { state: VideoAudioTrackState.TRANSCODING_FAILED, inputFileSize: 0 }
            : {})
        })

        await updateM3U8AndShaPlaylistUnderLock(video, playlist)

        throw err
      }

      await removeOldFiles({ video, playlist, oldFiles: [], oldFilename: filename })
    }

    await audioTrack.destroy()
  })
}

export async function getMaxQualityBytesWithAudioTracks (video: MVideoWithFile) {
  const playlistIds = video.VideoStreamingPlaylists.map(p => p.id)

  return video.getMaxQualityBytes() + await VideoAudioTrackModel.getTotalSizeOfPlaylists(playlistIds)
}

export async function getMaxQualityBytesWithPendingAudioTracks (video: MVideoWithFile) {
  const playlistIds = video.VideoStreamingPlaylists.map(p => p.id)

  return await getMaxQualityBytesWithAudioTracks(video) + await VideoAudioTrackModel.getTotalInputFileSizeOfPlaylists(playlistIds)
}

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

async function publishAudioTrack (options: {
  audioTrackId: number
  label: string
  output: Awaited<ReturnType<typeof transcodeHLSAudioTrack>>
  abortSignal: AbortSignal
}) {
  const { audioTrackId, label, output, abortSignal } = options

  await runWithLockedAudioTrack(audioTrackId, async ({ audioTrack, playlist, video }) => {
    abortSignal.throwIfAborted()

    const previous = { label: audioTrack.label, filename: audioTrack.filename, size: audioTrack.size }
    const filename = basename(output.videoOutputPath)

    let split: HLSSplit

    try {
      const localFile = await storeHLSOutput({ video, playlist, filename, ...output })
      const { size } = await stat(localFile.videoPath)

      split = await splitHLSAudioAndVideoUnderLock({
        video,
        playlist,
        abortSignal,
        saveInTransaction: transaction => audioTrack.update({ label, filename, size }, { transaction })
      })

      await updateM3U8AndShaPlaylistUnderLockOrThrow(video, playlist, { ...split.localFiles, [filename]: localFile })

      // The track may already belong to another job if this one has been cancelled or timed out in the meantime
      abortSignal.throwIfAborted()

      await audioTrack.update({ state: VideoAudioTrackState.PUBLISHED, inputFileSize: 0 })
    } catch (err) {
      if (split) await revertAudioTrackPublication({ audioTrack, playlist, video, previous, filename, split })
      else await removeOldFiles({ video, playlist, oldFiles: [], oldFilename: filename })

      throw err
    } finally {
      split?.cleanup()
    }

    logger.info('Published audio track %s of video %s.', audioTrack.language, video.uuid)

    scheduleVideoFederation({ video })

    await removeOldFiles({ video, playlist, oldFiles: split.oldFiles, oldFilename: previous.filename })
  })
}

// The muxed files have already been replaced in database: keep the new ones, but restore the previous audio track
async function revertAudioTrackPublication (options: {
  audioTrack: MVideoAudioTrack
  playlist: MStreamingPlaylistVideo
  video: MVideo
  previous: Pick<MVideoAudioTrack, 'label' | 'filename' | 'size'>
  filename: string
  split: HLSSplit
}) {
  const { audioTrack, playlist, video, previous, filename, split } = options

  try {
    await audioTrack.update(previous)
    await updateM3U8AndShaPlaylistUnderLock(video, playlist, split.localFiles)

    scheduleVideoFederation({ video })

    // If this update also failed, viewers still use a master playlist that references the files we want to remove
    const { playlistFilename } = await VideoStreamingPlaylistModel.loadWithVideo(playlist.id)
    const masterPlaylist = await VideoPathManager.Instance.makeAvailablePlaylistFile(playlist, playlistFilename, path => {
      return readFile(path, 'utf8')
    })
    const isReferenced = (name: string) => masterPlaylist.includes(getHLSResolutionPlaylistFilename(name))

    await removeOldFiles({
      video,
      playlist,
      oldFiles: split.oldFiles.filter(f => !isReferenced(f.filename)),
      oldFilename: isReferenced(filename) ? null : filename
    })

    // Also for the files we keep: without database row, nothing else can remove their torrent
    for (const oldFile of split.oldFiles) {
      await oldFile.removeTorrent()
    }
  } catch (err) {
    logger.error('Cannot revert the publication of audio track %s of video %s.', audioTrack.language, video.uuid, { err })
  }
}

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
