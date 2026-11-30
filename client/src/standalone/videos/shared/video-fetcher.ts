import { HttpStatusCode, LiveVideo, VideoDetails, VideoEmbedPrivacyAllowed, VideoToken } from '@peertube/peertube-models'
import { logger } from '../../../root-helpers'
import { AuthHTTP } from './auth-http'
import { buildResponseError, parseJSONResponse } from './http-response'
import { getBackendUrl } from './url'

const VIDEO_FETCH_ERROR = 'We cannot fetch the video. Please try again later.'

export class VideoFetcher {
  constructor (private readonly http: AuthHTTP) {
  }

  async loadVideo ({ videoId, videoPassword }: { videoId: string, videoPassword?: string }) {
    const videoPromise = this.loadVideoInfo({ videoId, videoPassword })

    let videoResponse: Response
    let isResponseOk: boolean

    try {
      videoResponse = await videoPromise
      isResponseOk = videoResponse.status === HttpStatusCode.OK_200
    } catch (err: any) {
      logger.error(err)

      isResponseOk = false
    }

    if (!isResponseOk) {
      const status = videoResponse?.status

      if (status === HttpStatusCode.NOT_FOUND_404) {
        throw new Error('This video does not exist.')
      }

      if (videoResponse) throw await buildResponseError(videoResponse, VIDEO_FETCH_ERROR)

      throw new Error(VIDEO_FETCH_ERROR)
    }

    const captionsPromise = this.loadVideoCaptions({ videoId, videoPassword })
    const chaptersPromise = this.loadVideoChapters({ videoId, videoPassword })
    const storyboardsPromise = this.loadStoryboards(videoId)
    const playerSettingsPromise = this.loadPlayerSettings({ videoId, videoPassword })

    return { captionsPromise, chaptersPromise, storyboardsPromise, videoResponse, playerSettingsPromise }
  }

  loadLive (video: VideoDetails, videoPassword?: string) {
    return this.http.fetch(this.getLiveUrl(video.uuid), { optionalAuth: true }, videoPassword)
      .then(res => parseJSONResponse<LiveVideo>(res, VIDEO_FETCH_ERROR))
  }

  loadVideoToken (video: VideoDetails, videoPassword?: string) {
    return this.http.fetch(this.getVideoTokenUrl(video.uuid), { optionalAuth: true, method: 'POST' }, videoPassword)
      .then(res => parseJSONResponse<VideoToken>(res, VIDEO_FETCH_ERROR))
      .then(token => token.files.token)
  }

  loadEmbedAllowed (video: VideoDetails): Promise<boolean> {
    if (!document.referrer) return Promise.resolve(false)

    const params = new URLSearchParams()
    params.append('domain', new URL(document.referrer).host)

    // Send auth so the owner can embed their private/internal video
    return this.http.fetch(this.getVideoUrl(video.uuid) + '/embed-privacy/allowed?' + params.toString(), { optionalAuth: true })
      .then(res => parseJSONResponse<VideoEmbedPrivacyAllowed>(res, VIDEO_FETCH_ERROR))
      .then(({ domainAllowed }) => domainAllowed)
  }

  getVideoViewsUrl (videoUUID: string) {
    return this.getVideoUrl(videoUUID) + '/views'
  }

  private loadVideoInfo ({ videoId, videoPassword }: { videoId: string, videoPassword?: string }): Promise<Response> {
    return this.http.fetch(this.getVideoUrl(videoId), { optionalAuth: true }, videoPassword)
  }

  private loadVideoCaptions ({ videoId, videoPassword }: { videoId: string, videoPassword?: string }): Promise<Response> {
    return this.http.fetch(this.getVideoUrl(videoId) + '/captions', { optionalAuth: true }, videoPassword)
  }

  private loadVideoChapters ({ videoId, videoPassword }: { videoId: string, videoPassword?: string }): Promise<Response> {
    return this.http.fetch(this.getVideoUrl(videoId) + '/chapters', { optionalAuth: true }, videoPassword)
  }

  private loadPlayerSettings ({ videoId, videoPassword }: { videoId: string, videoPassword?: string }): Promise<Response> {
    return this.http.fetch(this.getPlayerSettingsUrl(videoId), { optionalAuth: true }, videoPassword)
  }

  private getVideoUrl (id: string) {
    return getBackendUrl() + '/api/v1/videos/' + id
  }

  private getPlayerSettingsUrl (id: string) {
    return getBackendUrl() + '/api/v1/player-settings/videos/' + id
  }

  private getLiveUrl (videoId: string) {
    return getBackendUrl() + '/api/v1/videos/live/' + videoId
  }

  private loadStoryboards (videoUUID: string): Promise<Response> {
    return this.http.fetch(this.getStoryboardsUrl(videoUUID), { optionalAuth: true })
  }

  private getStoryboardsUrl (videoId: string) {
    return getBackendUrl() + '/api/v1/videos/' + videoId + '/storyboards'
  }

  private getVideoTokenUrl (id: string) {
    return this.getVideoUrl(id) + '/token'
  }
}
