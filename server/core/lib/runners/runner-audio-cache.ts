import { wait } from '@peertube/peertube-core-utils'
import { FFmpegCommandWrapper } from '@peertube/peertube-ffmpeg'
import { getFFmpegCommandWrapperOptions } from '@server/helpers/ffmpeg/ffmpeg-options.js'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { VideoPathManager } from '@server/lib/video-path-manager.js'
import { MVideo, MVideoFileStreamingPlaylistVideo, MVideoFileVideo } from '@server/types/models/index.js'
import { ensureDir, pathExists, remove } from 'fs-extra/esm'
import { readdir, rename } from 'fs/promises'
import { join } from 'path'

// Audio-only copies of a video's source file, used to serve runners that only need the audio
// Each cached file is named after the source file it was extracted from, so a replaced source never serves stale audio
// Cached files are removed along with the source file (or with the video)

const logger = createLogger('runner', 'audio-cache')

const POLL_INTERVAL_MS = 500
// After a failed extraction (ffmpeg missing, broken file...), do not retry on every runner request
const RETRY_FAILED_EXTRACTION_MS = 10 * 60 * 1000

const extractionsInProgress = new Map<string, Promise<void>>()
const failedExtractionsAt = new Map<string, number>()

export async function getRunnerAudioFile (video: MVideo, sourceFile: MVideoFileVideo | MVideoFileStreamingPlaylistVideo): Promise<string | undefined> {
  if (CONFIG.REMOTE_RUNNERS.AUDIO_EXTRACTION.ENABLED !== true) return undefined

  const path = getAudioCachePath(video.uuid, sourceFile.filename)
  if (await pathExists(path)) return path

  startExtraction(video, sourceFile, path)

  const deadline = Date.now() + CONFIG.REMOTE_RUNNERS.AUDIO_EXTRACTION.WAIT_BEFORE_FALLBACK_MS

  while (extractionsInProgress.has(path) && Date.now() < deadline) {
    await wait(POLL_INTERVAL_MS)
  }

  // Extraction keeps running in background if it is not ready yet: the next request gets the audio file
  return await pathExists(path) ? path : undefined
}

export function removeRunnerAudioFile (videoUUID: string, sourceFilename: string) {
  const path = getAudioCachePath(videoUUID, sourceFilename)

  return Promise.all([
    remove(path),
    remove(getPartialPath(path))
  ])
}

export function removeRunnerAudioFiles (videoUUID: string) {
  return removeMatchingAudioFiles(videoUUID)
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function getAudioCacheDirectory () {
  return join(CONFIG.STORAGE.CACHE_DIR, 'runner-audio')
}

function getAudioCachePath (videoUUID: string, sourceFilename: string) {
  return join(getAudioCacheDirectory(), `${videoUUID}-${sourceFilename}.m4a`)
}

function getPartialPath (path: string) {
  return `${path}.partial`
}

function startExtraction (video: MVideo, sourceFile: MVideoFileVideo | MVideoFileStreamingPlaylistVideo, path: string) {
  if (extractionsInProgress.has(path)) return

  const failedAt = failedExtractionsAt.get(path)
  if (failedAt !== undefined && Date.now() - failedAt < RETRY_FAILED_EXTRACTION_MS) return

  const extraction = extractAudio(video, sourceFile, path)
    .then(() => {
      failedExtractionsAt.delete(path)
    })
    .catch(err => {
      failedExtractionsAt.set(path, Date.now())

      logger.withContext([ video.uuid ], () => {
        logger.warn('Cannot extract audio of video %s, runners will download the full video instead', video.uuid, { err })
      })
    })
    .finally(() => {
      extractionsInProgress.delete(path)
    })

  extractionsInProgress.set(path, extraction)
}

async function extractAudio (video: MVideo, sourceFile: MVideoFileVideo | MVideoFileStreamingPlaylistVideo, path: string) {
  await ensureDir(getAudioCacheDirectory())

  const partialPath = getPartialPath(path)

  // Same lock as the other readers/writers of the video files: the source must not be removed while ffmpeg reads it
  const releaser = await VideoPathManager.Instance.lockFiles(video.uuid)

  try {
    await VideoPathManager.Instance.makeAvailableVideoFile(sourceFile, async videoPath => {
      const wrapper = new FFmpegCommandWrapper(getFFmpegCommandWrapperOptions('vod'))

      const command = wrapper.buildCommand(videoPath)

      command
        .noVideo()
        .audioCodec('aac')
        .audioBitrate('128k')
        .outputOptions([ '-movflags', '+faststart', '-f', 'ipod' ])
        .output(partialPath)

      await wrapper.runCommand()
    })

    // Only a complete file is visible to readers
    await rename(partialPath, path)
  } finally {
    releaser()

    await remove(partialPath)
  }
}

async function removeMatchingAudioFiles (videoUUID: string) {
  const directory = getAudioCacheDirectory()

  if (!await pathExists(directory)) return

  for (const filename of await readdir(directory)) {
    if (!filename.startsWith(`${videoUUID}-`)) continue

    await remove(join(directory, filename))
  }
}
