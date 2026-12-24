import { HttpClient } from '@angular/common/http'
import { Injectable, inject } from '@angular/core'
import { RestExtractor, ServerService } from '@app/core'
import { objectToFormData } from '@app/helpers'
import { peertubeTranslate, sortBy } from '@peertube/peertube-core-utils'
import { ResultList, VideoAudioTrack } from '@peertube/peertube-models'
import { forkJoin, from, Observable } from 'rxjs'
import { catchError, concatMap, map, tap, toArray } from 'rxjs/operators'
import { VideoAudioTrackEdit } from '../../../+videos-publish-manage/shared-manage/common/video-audio-track-edit.model'
import { VideoService } from '../video/video.service'

@Injectable()
export class VideoAudioTrackService {
  private authHttp = inject(HttpClient)
  private serverService = inject(ServerService)
  private restExtractor = inject(RestExtractor)

  listAudioTracks (videoId: number | string): Observable<ResultList<VideoAudioTrack>> {
    return forkJoin({
      result: this.authHttp.get<ResultList<VideoAudioTrack>>(`${VideoService.BASE_VIDEO_URL}/${videoId}/audio-tracks`),
      translations: this.serverService.getServerLocale()
    }).pipe(
      map(({ result, translations }) => {
        for (const audioTrack of result.data) {
          const hasDefaultLabel = audioTrack.label === audioTrack.language.label

          audioTrack.language.label = peertubeTranslate(audioTrack.language.label, translations)
          if (hasDefaultLabel) audioTrack.label = audioTrack.language.label
        }

        return { ...result, data: sortBy(result.data, 'language', 'label') }
      }),
      catchError(res => this.restExtractor.handleError(res))
    )
  }

  removeAudioTrack (videoId: number | string, language: string) {
    return this.authHttp.delete(`${VideoService.BASE_VIDEO_URL}/${videoId}/audio-tracks/${language}`)
      .pipe(catchError(res => this.restExtractor.handleError(res)))
  }

  addAudioTrack (options: {
    videoId: number | string
    language: string
    label?: string
    audiofile: File
  }) {
    const { videoId, language, label, audiofile } = options

    return this.authHttp.put(`${VideoService.BASE_VIDEO_URL}/${videoId}/audio-tracks/${language}`, objectToFormData({ label, audiofile }))
      .pipe(catchError(res => this.restExtractor.handleError(res)))
  }

  updateAudioTracks (options: {
    videoId: number | string
    audioTracks: VideoAudioTrackEdit[]
    onSaved: (audioTrack: VideoAudioTrackEdit) => void
  }) {
    const { videoId, audioTracks, onSaved } = options

    return from(audioTracks.filter(a => !!a.action))
      .pipe(
        concatMap(audioTrack => {
          const language = audioTrack.language.id

          const obs = audioTrack.action === 'REMOVE'
            ? this.removeAudioTrack(videoId, language)
            : this.addAudioTrack({ videoId, language, label: audioTrack.newLabel, audiofile: audioTrack.audiofile })

          return obs.pipe(tap(() => onSaved(audioTrack)))
        }),
        toArray()
      )
  }
}
