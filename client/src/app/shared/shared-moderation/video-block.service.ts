import { HttpClient, HttpParams } from '@angular/common/http'
import { Injectable, inject } from '@angular/core'
import { RestExtractor, RestPagination, RestService } from '@app/core'
import { arrayify } from '@peertube/peertube-core-utils'
import { ResultList, VideoBlacklist, VideoBlacklistCreate, VideoBlacklistType_Type, VideoBlacklistUpdate } from '@peertube/peertube-models'
import { SortMeta } from 'primeng/api'
import { Observable, from as observableFrom } from 'rxjs'
import { catchError, concatMap, toArray } from 'rxjs/operators'
import { environment } from '../../../environments/environment'

@Injectable()
export class VideoBlockService {
  private authHttp = inject(HttpClient)
  private restService = inject(RestService)
  private restExtractor = inject(RestExtractor)

  private static BASE_VIDEOS_URL = environment.apiUrl + '/api/v1/videos/'

  listBlocks (options: {
    pagination: RestPagination
    sort: SortMeta
    search?: string
    type?: VideoBlacklistType_Type
  }): Observable<ResultList<VideoBlacklist>> {
    const { pagination, sort, search, type } = options

    let params = new HttpParams()
    params = this.restService.addRestGetParams(params, pagination, sort)

    if (search) params = params.append('search', search)
    if (type) params = params.append('type', type.toString())

    return this.authHttp.get<ResultList<VideoBlacklist>>(VideoBlockService.BASE_VIDEOS_URL + 'blacklist', { params })
      .pipe(catchError(res => this.restExtractor.handleError(res)))
  }

  unblockVideos (videoIdArgs: number | number[]) {
    const videoIds = arrayify(videoIdArgs)

    return observableFrom(videoIds)
      .pipe(
        concatMap(id => this.authHttp.delete(VideoBlockService.BASE_VIDEOS_URL + id + '/blacklist')),
        toArray(),
        catchError(err => this.restExtractor.handleError(err))
      )
  }

  blockVideos (options: {
    videoId: number
    reason?: string
    internalNote?: string
    unfederate: boolean
  }[]) {
    return observableFrom(options)
      .pipe(
        concatMap(({ videoId, unfederate, reason, internalNote }) => {
          const body: VideoBlacklistCreate = { unfederate, reason, internalNote }

          return this.authHttp.post(VideoBlockService.BASE_VIDEOS_URL + videoId + '/blacklist', body)
        }),
        toArray(),
        catchError(res => this.restExtractor.handleError(res))
      )
  }

  updateBlocks (options: {
    videoId: number | string
    reason?: string
    internalNote?: string
  }[]) {
    return observableFrom(options)
      .pipe(
        concatMap(({ videoId, reason, internalNote }) => {
          const body: VideoBlacklistUpdate = {}

          if (reason !== undefined) body.reason = reason
          if (internalNote !== undefined) body.internalNote = internalNote

          return this.authHttp.put(VideoBlockService.BASE_VIDEOS_URL + videoId + '/blacklist', body)
        }),
        toArray(),
        catchError(res => this.restExtractor.handleError(res))
      )
  }
}
