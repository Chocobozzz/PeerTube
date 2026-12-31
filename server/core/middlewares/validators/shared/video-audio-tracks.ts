import { HttpStatusCode } from '@peertube/peertube-models'
import { VideoAudioTrackModel } from '@server/models/video/video-audio-track.js'
import { MVideoId } from '@server/types/models/index.js'
import { Response } from 'express'

export async function doesVideoAudioTrackExist (video: MVideoId, language: string, res: Response) {
  const videoAudioTrack = await VideoAudioTrackModel.loadByVideoIdAndLanguage(video.id, language)

  if (!videoAudioTrack) {
    res.fail({
      status: HttpStatusCode.NOT_FOUND_404,
      message: 'Video audio track not found'
    })
    return false
  }

  res.locals.videoAudioTrack = videoAudioTrack
  return true
}
