import { Injectable, inject } from '@angular/core'
import { Router } from '@angular/router'
import { RestExtractor } from '@app/core'
import { HttpStatusCode } from '@peertube/peertube-models'
import { catchError } from 'rxjs/operators'
import { AbstractLazyLoadResolver } from './abstract-lazy-load.resolver'
import { Video } from '@app/shared/shared-main/video/video.model'
import { SearchService } from '@app/shared/shared-search/search.service'

@Injectable()
export class VideoLazyLoadResolver extends AbstractLazyLoadResolver<Video> {
  protected router = inject(Router)
  private searchService = inject(SearchService)
  private restExtractor = inject(RestExtractor)

  protected finder (url: string) {
    return this.searchService.searchVideos({ search: url, skipUnauthenticatedRedirect: true })
      .pipe(
        // Same behaviour as the watch page: the video may be private or blocked by moderators
        catchError(err => {
          // Anonymous users get a 401 for a video blocked by moderators, but this should be treated as a 403 for the page
          const errorForPage = err.status === HttpStatusCode.UNAUTHORIZED_401
            ? { ...err, status: HttpStatusCode.FORBIDDEN_403 }
            : err

          return this.restExtractor.redirectTo404IfNotFound(errorForPage, 'video', [
            HttpStatusCode.BAD_REQUEST_400,
            HttpStatusCode.FORBIDDEN_403,
            HttpStatusCode.NOT_FOUND_404
          ])
        })
      )
  }

  protected buildUrl (video: Video) {
    return Video.buildWatchUrl(video)
  }
}
