import { pick } from '@peertube/peertube-core-utils'
import { HttpStatusCode, ResultList, VideoAudioTrack } from '@peertube/peertube-models'
import { buildAbsoluteFixturePath } from '@peertube/peertube-node-utils'
import { AbstractCommand, OverrideCommandOptions } from '../shared/index.js'

export class AudioTracksCommand extends AbstractCommand {
  add (
    options: OverrideCommandOptions & {
      videoId: string | number
      language: string
      label?: string
      fixture?: string
    }
  ) {
    const { videoId, language, fixture = 'sample.ogg' } = options

    return this.putUploadRequest({
      ...options,

      path: this.buildPath(videoId, language),
      fields: pick(options, [ 'label' ]),
      attaches: {
        audiofile: buildAbsoluteFixturePath(fixture)
      },
      implicitToken: true,
      defaultExpectedStatus: HttpStatusCode.NO_CONTENT_204
    })
  }

  list (
    options: OverrideCommandOptions & {
      videoId: string | number
      videoPassword?: string
    }
  ) {
    const { videoId, videoPassword } = options

    return this.getRequestBody<ResultList<VideoAudioTrack>>({
      ...options,

      path: this.buildPath(videoId),
      headers: this.buildVideoPasswordHeader(videoPassword),
      implicitToken: false,
      defaultExpectedStatus: HttpStatusCode.OK_200
    })
  }

  delete (
    options: OverrideCommandOptions & {
      videoId: string | number
      language: string
    }
  ) {
    const { videoId, language } = options

    return this.deleteRequest({
      ...options,

      path: this.buildPath(videoId, language),
      implicitToken: true,
      defaultExpectedStatus: HttpStatusCode.NO_CONTENT_204
    })
  }

  private buildPath (videoId: string | number, language?: string) {
    const base = '/api/v1/videos/' + videoId + '/audio-tracks'

    return language
      ? base + '/' + language
      : base
  }
}
