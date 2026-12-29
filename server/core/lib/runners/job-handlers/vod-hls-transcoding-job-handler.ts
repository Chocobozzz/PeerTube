import { pick } from '@peertube/peertube-core-utils'
import {
  RunnerJobUpdatePayload,
  RunnerJobVODHLSTranscodingPayload,
  RunnerJobVODHLSTranscodingPrivatePayload,
  VideoFileStreamType,
  VideoResolution,
  VODHLSTranscodingSuccess
} from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { onTranscodingEnded } from '@server/lib/transcoding/ended-transcoding.js'
import { onHLSVideoFileTranscoding } from '@server/lib/transcoding/hls-transcoding.js'
import { getUsableKeptOriginalSource } from '@server/lib/transcoding/transcoding-original-file.js'
import { removeAllWebVideoFiles } from '@server/lib/video-file.js'
import { VideoJobInfoModel } from '@server/models/video/video-job-info.js'
import { MVideoWithFile } from '@server/types/models/index.js'
import { MRunnerJob } from '@server/types/models/runners/index.js'
import { MVideoSource } from '@server/types/models/video/video-source.js'
import { generateRunnerTranscodingInputFileUrl } from '../runner-urls.js'
import { AbstractVODTranscodingJobHandler } from './abstract-vod-transcoding-job-handler.js'
import { hasMissingHLSStreams, loadRunnerVideo } from './shared/utils.js'

const logger = createLogger('vod', 'transcoding')

type CreateOptions = {
  video: MVideoWithFile
  deleteWebVideoFiles: boolean
  resolution: number
  fps: number
  priority: number
  separatedAudio: boolean

  inputStreams: VideoFileStreamType[]
  transcodingRequestAt: string
  canMoveVideoState: boolean
  keptOriginalSource?: MVideoSource | null

  dependsOnRunnerJob?: MRunnerJob
}

// oxlint-disable-next-line max-len
export class VODHLSTranscodingJobHandler
  extends AbstractVODTranscodingJobHandler<CreateOptions, RunnerJobUpdatePayload, VODHLSTranscodingSuccess>
{
  create (options: CreateOptions) {
    const { video, resolution, fps, dependsOnRunnerJob, separatedAudio, priority } = options

    const jobUUID = buildUUID()

    return logger.withContext([ jobUUID, video.uuid ], async () => {
      const keptOriginalSource = options.keptOriginalSource !== undefined
        ? options.keptOriginalSource
        : await getUsableKeptOriginalSource(video)
      const { separatedAudioFile } = keptOriginalSource
        ? { separatedAudioFile: undefined }
        : video.getMaxQualityAudioAndVideoFiles()

      const payload: RunnerJobVODHLSTranscodingPayload = {
        input: {
          videoFileUrl: generateRunnerTranscodingInputFileUrl({
            jobUUID,
            videoUUID: video.uuid,
            type: keptOriginalSource
              ? 'original'
              : (resolution === VideoResolution.H_NOVIDEO ? 'audio' : 'video')
          }),

          separatedAudioFileUrl: separatedAudioFile
            ? [ generateRunnerTranscodingInputFileUrl({ jobUUID, videoUUID: video.uuid, type: 'audio' }) ]
            : []
        },
        output: {
          resolution,
          fps,
          separatedAudio
        }
      }

      const privatePayload: RunnerJobVODHLSTranscodingPrivatePayload = {
        ...pick(options, [ 'deleteWebVideoFiles', 'inputStreams', 'canMoveVideoState', 'transcodingRequestAt' ]),

        videoUUID: video.uuid
      }

      const job = await this.createRunnerJob({
        type: 'vod-hls-transcoding',
        jobUUID,
        payload,
        privatePayload,
        priority,
        dependsOnRunnerJob
      })

      await VideoJobInfoModel.increaseOrCreate(video.uuid, 'pendingTranscode')

      return job
    })
  }

  // ---------------------------------------------------------------------------

  protected async specificComplete (options: {
    runnerJob: MRunnerJob
    resultPayload: VODHLSTranscodingSuccess
  }) {
    const { runnerJob, resultPayload } = options
    const privatePayload = runnerJob.privatePayload as RunnerJobVODHLSTranscodingPrivatePayload

    const video = await loadRunnerVideo(runnerJob)
    if (!video) return

    await logger.withContext([ video.uuid ], async () => {
      const videoFilePath = resultPayload.videoFile as string
      const resolutionPlaylistFilePath = resultPayload.resolutionPlaylistFile as string

      await onHLSVideoFileTranscoding({
        video,
        m3u8OutputPath: resolutionPlaylistFilePath,
        videoOutputPath: videoFilePath
      })

      // Splitted audio? Wait audio generation before moving the video in its next state
      const missingStream = await hasMissingHLSStreams({
        inputStreams: privatePayload.inputStreams,
        transcodingRequestAt: privatePayload.transcodingRequestAt,
        videoId: video.uuid
      })

      if (!missingStream && privatePayload.deleteWebVideoFiles === true) {
        const resolutionExceptions = CONFIG.TRANSCODING.ALWAYS_TRANSCODE_PODCAST_OPTIMIZED_AUDIO
          ? [ VideoResolution.H_NOVIDEO ]
          : []

        logger.info('Removing web video files of %s now we have a HLS version of it.', video.uuid, { resolutionExceptions })

        await removeAllWebVideoFiles(video, { resolutionExceptions })
      }

      await onTranscodingEnded({
        moveVideoToNextState: privatePayload.canMoveVideoState && !missingStream,
        video
      })

      logger.info('Runner VOD HLS job %s for %s ended.', runnerJob.uuid, video.uuid)
    })
  }
}
