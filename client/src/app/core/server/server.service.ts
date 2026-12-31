import { HttpClient, HttpHeaders } from '@angular/common/http'
import { inject, Injectable, LOCALE_ID } from '@angular/core'
import { getDevLocale, isOnDevLocale } from '@app/helpers'
import { getCompleteLocale, isDefaultLocale, peertubeTranslate } from '@peertube/peertube-core-utils'
import {
  ConstantLabel,
  HTMLServerConfig,
  ServerConfig,
  ServerStats,
  VideoAIUsage,
  VideoCommercialContent,
  VideoCommentPolicy,
  VideoEmbedPrivacyPolicy,
  VideoEmbedPrivacyPolicyType,
  VideoLicenceType,
  VideoPlaylistPrivacyType,
  VideoPrivacyType,
  VideoRecommendationScope
} from '@peertube/peertube-models'
import { logger } from '@root-helpers/logger'
import { Observable, of, Subject } from 'rxjs'
import { first, map, share, shareReplay, switchMap, tap } from 'rxjs/operators'
import { environment } from '../../../environments/environment'

@Injectable()
export class ServerService {
  private http = inject(HttpClient)
  private localeId = inject(LOCALE_ID)

  private static BASE_CONFIG_URL = environment.apiUrl + '/api/v1/config/'
  private static BASE_VIDEO_URL = environment.apiUrl + '/api/v1/videos/'
  private static BASE_VIDEO_PLAYLIST_URL = environment.apiUrl + '/api/v1/video-playlists/'
  private static BASE_LOCALE_URL = environment.apiUrl + '/client/locales/'
  private static BASE_STATS_URL = environment.apiUrl + '/api/v1/server/stats'

  configReloaded = new Subject<ServerConfig>()

  private localeObservable: Observable<any>
  private videoLicensesObservable: Observable<ConstantLabel<VideoLicenceType>[]>
  private videoCategoriesObservable: Observable<ConstantLabel<number>[]>
  private videoPrivaciesObservable: Observable<ConstantLabel<VideoPrivacyType>[]>
  private videoPlaylistPrivaciesObservable: Observable<ConstantLabel<VideoPlaylistPrivacyType>[]>
  private videoLanguagesObservable: Observable<ConstantLabel<string>[]>
  private videoTextLanguagesObservable: Observable<ConstantLabel<string>[]>
  private configObservable: Observable<ServerConfig>

  private configLoaded = false
  private config: ServerConfig
  private htmlConfig: HTMLServerConfig

  loadHTMLConfig () {
    try {
      this.loadHTMLConfigLocally()
    } catch (err) {
      // Expected in dev mode since we can't inject the config in the HTML
      if (environment.production !== false) {
        logger.error('Cannot load config locally. Fallback to API.')
      }

      return this.getConfig()
    }
  }

  getServerVersionAndCommit () {
    const serverVersion = this.config.serverVersion
    const commit = this.config.serverCommit || ''

    let result = serverVersion
    if (commit) result += '...' + commit

    return result
  }

  resetConfig () {
    this.configLoaded = false
    this.configObservable = undefined

    // Notify config update
    return this.getConfig({ isReset: true })
  }

  getConfig (options: {
    isReset?: boolean
  } = {}) {
    if (this.configLoaded) return of(this.config)

    if (!this.configObservable) {
      const completeLocale = isOnDevLocale() ? getDevLocale() : getCompleteLocale(this.localeId)
      const headers = new HttpHeaders().set('x-peertube-language', completeLocale)

      this.configObservable = this.http.get<ServerConfig>(ServerService.BASE_CONFIG_URL, { headers })
        .pipe(
          tap(config => {
            this.config = config
            this.htmlConfig = config
            this.configLoaded = true
          }),
          tap(config => {
            if (options.isReset) {
              this.configReloaded.next(config)
            }
          }),
          share()
        )
    }

    return this.configObservable
  }

  getHTMLConfig () {
    return this.htmlConfig
  }

  isRemoteRunnersEnabled () {
    const config = this.getHTMLConfig()

    return config.transcoding.remoteRunners.enabled ||
      config.live.transcoding.remoteRunners.enabled ||
      config.videoStudio.remoteRunners.enabled ||
      config.videoTranscription.remoteRunners.enabled ||
      config.storyboards.remoteRunners.enabled
  }

  // ---------------------------------------------------------------------------

  getCommentPolicies () {
    return of([
      {
        id: VideoCommentPolicy.DISABLED,
        label: $localize`Comments are disabled`
      },
      {
        id: VideoCommentPolicy.ENABLED,
        label: $localize`Comments are enabled`,
        description: $localize`Comments may require approval depending on your auto tag policies`
      },
      {
        id: VideoCommentPolicy.REQUIRES_APPROVAL,
        label: $localize`Any new comment requires approval`
      }
    ])
  }

  getEmbedPrivacyPolicies (): Observable<ConstantLabel<VideoEmbedPrivacyPolicyType>[]> {
    return of([
      {
        id: VideoEmbedPrivacyPolicy.ALL_ALLOWED,
        label: $localize`Anyone can embed this video`
      },
      {
        id: VideoEmbedPrivacyPolicy.ALLOWLIST,
        label: $localize`Only allowed domains can embed this video`
      },
      {
        id: VideoEmbedPrivacyPolicy.DISABLED,
        label: $localize`Nobody can embed this video`
      }
    ])
  }

  getRecommendationScopes () {
    return of([
      {
        id: VideoRecommendationScope.ALL,
        label: $localize`Recommend any video`
      },
      {
        id: VideoRecommendationScope.LOCAL,
        label: $localize`Only recommend videos of this platform`
      },
      {
        id: VideoRecommendationScope.ACCOUNT,
        label: $localize`Only recommend videos of the same account`
      },
      {
        id: VideoRecommendationScope.CHANNEL,
        label: $localize`Only recommend videos of the same channel`
      }
    ])
  }

  getVideoAIUsages () {
    return of([
      {
        id: VideoAIUsage.NOT_SPECIFIED,
        label: $localize`Not specified`
      },
      {
        id: VideoAIUsage.NO_AI,
        label: $localize`No AI-generated content`,
        description: $localize`Nothing seen or heard in the video has been generated by AI`
      },
      {
        id: VideoAIUsage.CONTAINS_AI,
        label: $localize`Contains AI-generated content`,
        description: $localize`Some parts of the video have been generated by AI: images, shots, voice, music, script...`
      },
      {
        id: VideoAIUsage.AI_GENERATED,
        label: $localize`AI-generated`,
        description: $localize`The whole video, or most of it, has been generated by AI`
      }
    ])
  }

  getVideoCommercialContents () {
    return of([
      {
        id: VideoCommercialContent.NONE,
        label: $localize`None`
      },
      {
        id: VideoCommercialContent.PROMOTIONAL,
        label: $localize`Promotional content`,
        description: $localize`You promote your own products, services or business`
      },
      {
        id: VideoCommercialContent.PAID_PARTNERSHIP,
        label: $localize`Paid partnership`,
        description: $localize`A brand or a third party paid you, or gave you products or services, in exchange for the promotion`
      }
    ])
  }

  getVideoCategories () {
    if (!this.videoCategoriesObservable) {
      this.videoCategoriesObservable = this.loadAttributeEnum<number>({
        baseUrl: ServerService.BASE_VIDEO_URL,
        attributeName: 'categories',
        sort: true
      })
    }

    return this.videoCategoriesObservable.pipe(first())
  }

  getVideoLicences () {
    if (!this.videoLicensesObservable) {
      this.videoLicensesObservable = this.loadAttributeEnum<VideoLicenceType>({
        baseUrl: ServerService.BASE_VIDEO_URL,
        attributeName: 'licences'
      })
    }

    return this.videoLicensesObservable.pipe(first())
  }

  getVideoLanguages () {
    if (!this.videoLanguagesObservable) {
      this.videoLanguagesObservable = this.loadAttributeEnum<string>({
        baseUrl: ServerService.BASE_VIDEO_URL,
        attributeName: 'languages',
        sort: true
      })
    }

    return this.videoLanguagesObservable.pipe(first())
  }

  getVideoTextLanguages () {
    if (!this.videoTextLanguagesObservable) {
      this.videoTextLanguagesObservable = this.loadAttributeEnum<string>({
        baseUrl: ServerService.BASE_VIDEO_URL,
        attributeName: 'languages',
        query: { scope: 'subtitle' },
        sort: true
      })
    }

    return this.videoTextLanguagesObservable.pipe(first())
  }

  getVideoPrivacies () {
    if (!this.videoPrivaciesObservable) {
      this.videoPrivaciesObservable = this.loadAttributeEnum<VideoPrivacyType>({
        baseUrl: ServerService.BASE_VIDEO_URL,
        attributeName: 'privacies'
      })
    }

    return this.videoPrivaciesObservable.pipe(first())
  }

  getVideoPlaylistPrivacies () {
    if (!this.videoPlaylistPrivaciesObservable) {
      this.videoPlaylistPrivaciesObservable = this.loadAttributeEnum<VideoPlaylistPrivacyType>(
        { baseUrl: ServerService.BASE_VIDEO_PLAYLIST_URL, attributeName: 'privacies' }
      )
    }

    return this.videoPlaylistPrivaciesObservable.pipe(first())
  }

  getServerLocale (): Observable<{ [id: string]: string }> {
    if (!this.localeObservable) {
      const completeLocale = isOnDevLocale() ? getDevLocale() : getCompleteLocale(this.localeId)

      // Default locale, nothing to translate
      if (isDefaultLocale(completeLocale)) {
        this.localeObservable = of({}).pipe(shareReplay())
      } else {
        this.localeObservable = this.http
          .get(ServerService.BASE_LOCALE_URL + completeLocale + '/server.json')
          .pipe(shareReplay())
      }
    }

    return this.localeObservable.pipe(first())
  }

  getServerStats () {
    return this.http.get<ServerStats>(ServerService.BASE_STATS_URL)
  }

  private loadAttributeEnum<T extends string | number> (options: {
    baseUrl: string
    attributeName: 'categories' | 'licences' | 'languages' | 'privacies'
    query?: Record<string, string>
    sort?: boolean
  }) {
    const { baseUrl, attributeName, query, sort = false } = options

    return this.getServerLocale()
      .pipe(
        switchMap(translations => {
          return this.http.get<{ [id: string]: string }>(baseUrl + attributeName, { params: query })
            .pipe(map(data => ({ data, translations })))
        }),
        map(({ data, translations }) => {
          const hashToPopulate: ConstantLabel<T>[] = Object.keys(data)
            .map(dataKey => {
              const label = data[dataKey]

              const id = attributeName === 'languages'
                ? dataKey as T
                : parseInt(dataKey, 10) as T

              return {
                id,
                label: peertubeTranslate(label, translations)
              }
            })

          if (sort === true) {
            // Same ordering as localeCompare, but a single collator is much faster for large lists (languages)
            const collator = new Intl.Collator()

            hashToPopulate.sort((a, b) => collator.compare(a.label, b.label))
          }

          return hashToPopulate
        }),
        shareReplay()
      )
  }

  private loadHTMLConfigLocally () {
    const configString = (window as any)['PeerTubeServerConfig']
    if (!configString) {
      throw new Error('Could not find PeerTubeServerConfig in HTML')
    }

    this.htmlConfig = JSON.parse(configString)
  }
}
