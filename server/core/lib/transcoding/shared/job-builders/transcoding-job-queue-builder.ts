import { pick } from '@peertube/peertube-core-utils'
import {
  HLSTranscodingPayload,
  MergeAudioTranscodingPayload,
  NewWebVideoResolutionTranscodingPayload,
  OptimizeTranscodingPayload,
  VideoFileStreamType,
  VideoTranscodingPayload
} from '@peertube/peertube-models'
import { CreateJobTypeAndPayload, JobQueue } from '@server/lib/job-queue/index.js'
import { VideoJobInfoModel } from '@server/models/video/video-job-info.js'
import { MUserId, MVideo } from '@server/types/models/index.js'
import { MVideoSource } from '@server/types/models/video/video-source.js'
import { getTranscodingJobPriority } from '../../transcoding-priority.js'
import { AbstractJobBuilder, TranscodingPriorityType } from './abstract-job-builder.js'

type BasePayload =
  | MergeAudioTranscodingPayload
  | OptimizeTranscodingPayload
  | NewWebVideoResolutionTranscodingPayload
  | HLSTranscodingPayload

type FullPayload = BasePayload & { transcodingPriority: TranscodingPriorityType }

export class TranscodingJobQueueBuilder extends AbstractJobBuilder<FullPayload> {
  protected async createJobs (options: {
    video: MVideo
    payloads: {
      parent: FullPayload | null
      children: FullPayload[][]
    }
    user: MUserId | null
  }): Promise<void> {
    const { video, payloads: { parent, children }, user } = options

    const requiredPriority = await getTranscodingJobPriority({ user, type: 'vod-required' })
    const optionalPriority = await getTranscodingJobPriority({ user, type: 'vod-optional' })

    const nextTranscodingSequentialJobs = children.map(p => {
      return p.map(payload => {
        return this.buildTranscodingJob({
          payload,

          priority: payload.transcodingPriority === 'required'
            ? requiredPriority
            : optionalPriority
        })
      })
    })

    // No parent job to wait for: directly create the transcoding jobs so the video is immediately considered as being transcoded
    if (!parent) {
      for (const sequentialJobs of nextTranscodingSequentialJobs) {
        await JobQueue.Instance.createSequentialJobFlow(...sequentialJobs)

        await VideoJobInfoModel.increaseOrCreate(video.uuid, 'pendingTranscode', sequentialJobs.length)
      }

      return
    }

    const transcodingJobBuilderJob: CreateJobTypeAndPayload = {
      type: 'transcoding-job-builder',
      payload: {
        videoUUID: video.uuid,
        releaseParentPendingTranscode: true,
        sequentialJobs: nextTranscodingSequentialJobs
      }
    }

    const parentJob = this.buildTranscodingJob({
      payload: { ...parent, pendingTranscodeReleasedByJobBuilder: true },

      priority: parent.transcodingPriority === 'required'
        ? requiredPriority
        : optionalPriority
    })

    await JobQueue.Instance.createSequentialJobFlow(parentJob, transcodingJobBuilderJob)

    // transcoding-job-builder job will increase pendingTranscode for the next jobs, and then release the one of the parent job
    await VideoJobInfoModel.increaseOrCreate(video.uuid, 'pendingTranscode')
  }

  private buildTranscodingJob (options: {
    payload: VideoTranscodingPayload
    priority: number
  }) {
    const { priority, payload } = options

    return {
      type: 'video-transcoding' as 'video-transcoding',
      priority,
      payload
    }
  }

  // ---------------------------------------------------------------------------

  protected buildHLSJobPayload (options: {
    video: MVideo
    resolution: number
    fps: number
    separatedAudio: boolean

    transcodingPriority: TranscodingPriorityType

    transcodingRequestAt: string
    canMoveVideoState: boolean
    inputStreams: VideoFileStreamType[]
    keptOriginalSource?: MVideoSource | null

    deleteWebVideoFiles?: boolean // default false
  }): HLSTranscodingPayload & { transcodingPriority: TranscodingPriorityType } {
    const { video, deleteWebVideoFiles = false, keptOriginalSource } = options

    return {
      type: 'new-resolution-to-hls',
      videoUUID: video.uuid,

      ...pick(options, [
        'resolution',
        'fps',
        'separatedAudio',
        'canMoveVideoState',
        'transcodingPriority',
        'transcodingRequestAt',
        'inputStreams'
      ]),

      deleteWebVideoFiles,
      ...(keptOriginalSource ? { useKeptOriginalFile: true } : {})
    }
  }

  protected buildWebVideoJobPayload (options: {
    video: MVideo
    resolution: number
    fps: number

    keptOriginalSource?: MVideoSource | null

    transcodingPriority: TranscodingPriorityType
    canMoveVideoState: boolean
  }): NewWebVideoResolutionTranscodingPayload & { transcodingPriority: TranscodingPriorityType } {
    const { video, keptOriginalSource } = options

    return {
      type: 'new-resolution-to-web-video',
      videoUUID: video.uuid,

      ...pick(options, [
        'resolution',
        'fps',
        'transcodingPriority',
        'canMoveVideoState'
      ]),

      ...(keptOriginalSource ? { useKeptOriginalFile: true } : {})
    }
  }

  protected buildMergeAudioPayload (options: {
    video: MVideo
    fps: number
    resolution: number

    transcodingPriority: TranscodingPriorityType
    canMoveVideoState: boolean
  }): MergeAudioTranscodingPayload & { transcodingPriority: TranscodingPriorityType } {
    const { video } = options

    return {
      type: 'merge-audio-to-web-video',
      videoUUID: video.uuid,

      ...pick(options, [
        'resolution',
        'fps',
        'transcodingPriority',
        'canMoveVideoState'
      ])
    }
  }

  protected buildOptimizePayload (options: {
    video: MVideo

    transcodingPriority: TranscodingPriorityType
    canMoveVideoState: boolean
  }): OptimizeTranscodingPayload & { transcodingPriority: TranscodingPriorityType } {
    const { video } = options

    return {
      type: 'optimize-to-web-video',

      videoUUID: video.uuid,

      ...pick(options, [
        'transcodingPriority',
        'canMoveVideoState'
      ])
    }
  }

  // ---------------------------------------------------------------------------

  protected reassignCanMoveVideoState (payload: FullPayload, canMoveVideoState: boolean): void {
    payload.canMoveVideoState = canMoveVideoState
  }
}
