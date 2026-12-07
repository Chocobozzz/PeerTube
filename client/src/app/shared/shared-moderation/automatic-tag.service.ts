import { HttpClient } from '@angular/common/http'
import { Injectable, inject } from '@angular/core'
import { RestExtractor } from '@app/core'
import {
  AutomaticTagAvailable,
  AutomaticTagAvailableType,
  CommentAutomaticTagPolicies,
  VideoAutoTagPolicies,
  VideoAutomaticTagPoliciesUpdate
} from '@peertube/peertube-models'
import { catchError } from 'rxjs/operators'
import { environment } from '../../../environments/environment'

@Injectable({ providedIn: 'root' })
export class AutomaticTagService {
  private authHttp = inject(HttpClient)
  private restExtractor = inject(RestExtractor)

  private static BASE_AUTOMATIC_TAGS_URL = environment.apiUrl + '/api/v1/automatic-tags/'

  static getPolicyLabelUnsafeHTML (tag: { name: string, type: AutomaticTagAvailableType }) {
    switch (tag.type) {
      case 'watched-words-list':
        return $localize`That contain any word from your <strong>${tag.name}</strong> watched word list`

      case 'plugin':
        return $localize`That are tagged <strong>${tag.name}</strong> by a plugin`

      default:
        if (tag.name === 'external-link') return $localize`That contain <strong>an external link</strong>`

        return $localize`That are tagged <strong>${tag.name}</strong>`
    }
  }

  listAvailable (options: {
    accountName: string
  }) {
    const url = AutomaticTagService.BASE_AUTOMATIC_TAGS_URL + 'accounts/' + options.accountName + '/available'

    return this.authHttp.get<AutomaticTagAvailable>(url)
      .pipe(catchError(res => this.restExtractor.handleError(res)))
  }

  getCommentPolicies (options: {
    accountName: string
  }) {
    const url = AutomaticTagService.BASE_AUTOMATIC_TAGS_URL + 'policies/accounts/' + options.accountName + '/comments'

    return this.authHttp.get<CommentAutomaticTagPolicies>(url)
      .pipe(catchError(res => this.restExtractor.handleError(res)))
  }

  updateCommentPolicies (options: {
    accountName: string
    review: string[]
  }) {
    const url = AutomaticTagService.BASE_AUTOMATIC_TAGS_URL + 'policies/accounts/' + options.accountName + '/comments'

    return this.authHttp.put(url, { review: options.review })
      .pipe(catchError(res => this.restExtractor.handleError(res)))
  }

  // ---------------------------------------------------------------------------

  getServerAutomaticTagAvailable () {
    const url = AutomaticTagService.BASE_AUTOMATIC_TAGS_URL + 'server/available'

    return this.authHttp.get<AutomaticTagAvailable>(url)
      .pipe(catchError(res => this.restExtractor.handleError(res)))
  }

  getServerVideoPolicies () {
    const url = AutomaticTagService.BASE_AUTOMATIC_TAGS_URL + 'policies/server/videos'

    return this.authHttp.get<VideoAutoTagPolicies>(url)
      .pipe(catchError(res => this.restExtractor.handleError(res)))
  }

  updateServerVideoPolicies (options: VideoAutomaticTagPoliciesUpdate) {
    const url = AutomaticTagService.BASE_AUTOMATIC_TAGS_URL + 'policies/server/videos'

    return this.authHttp.put(url, options)
      .pipe(catchError(res => this.restExtractor.handleError(res)))
  }
}
