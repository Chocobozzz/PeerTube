import { Response } from 'express'
import { VideoCaptionModel } from '@server/models/video/video-caption.js'
import { MVideoCaptionVideo } from '@server/types/models/index.js'
import { HttpStatusCode } from '@peertube/peertube-models'

async function doesVideoCaptionExist (video: MVideoCaptionVideo['Video'], language: string, res: Response) {
  const videoCaption = await VideoCaptionModel.loadByVideoIdAndLanguage(video.id, language)

  if (!videoCaption) {
    res.fail({
      status: HttpStatusCode.NOT_FOUND_404,
      message: 'Video caption not found'
    })
    return false
  }

  res.locals.videoCaption = Object.assign(videoCaption, { Video: video })
  return true
}

// ---------------------------------------------------------------------------

export {
  doesVideoCaptionExist
}
