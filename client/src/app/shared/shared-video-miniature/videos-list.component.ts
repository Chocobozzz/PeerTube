import { CommonModule } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  booleanAttribute,
  inject,
  input,
  output,
  viewChild
} from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { ActivatedRoute } from '@angular/router'
import {
  ComponentPagination,
  ComponentPaginationLight,
  Notifier,
  PeerTubeRouterService,
  ScreenService,
  User,
  UserService,
  resetCurrentPage,
  updatePaginationOnDelete
} from '@app/core'
import { GlobalIconComponent, GlobalIconName } from '@app/shared/shared-icons/global-icon.component'
import { ResultList, VideoSortField } from '@peertube/peertube-models'
import { logger } from '@root-helpers/logger'
import debug from 'debug'
import { Observable, Subject, forkJoin, fromEvent, of } from 'rxjs'
import { concatMap, debounceTime, map, switchMap } from 'rxjs/operators'
import { ButtonComponent } from '../shared-main/buttons/button.component'
import { InfiniteScrollerDirective } from '../shared-main/common/infinite-scroller.directive'
import { DateGroupLabelComponent, GroupDate, GroupDateLabels } from '../shared-main/date/date-group-label.component'
import { Syndication } from '../shared-main/feeds/syndication.model'
import { Video } from '../shared-main/video/video.model'
import { VideoFiltersHeaderComponent } from './video-filters-header.component'
import { VideoFilterScope, VideoFilters } from './video-filters.model'
import { MiniatureDisplayOptions, VideoMiniatureComponent } from './video-miniature.component'

const debugLogger = debug('peertube:videos:VideosListComponent')

export type HeaderAction = {
  iconName: GlobalIconName
  label: string
  routerLink?: string
}

@Component({
  selector: 'my-videos-list',
  templateUrl: './videos-list.component.html',
  styleUrls: [ './videos-list.component.scss' ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    CommonModule,
    ButtonComponent,
    ButtonComponent,
    VideoFiltersHeaderComponent,
    InfiniteScrollerDirective,
    VideoMiniatureComponent,
    GlobalIconComponent,
    DateGroupLabelComponent
  ]
})
export class VideosListComponent implements OnInit {
  private destroyRef = inject(DestroyRef)
  private notifier = inject(Notifier)
  private userService = inject(UserService)
  private route = inject(ActivatedRoute)
  private screenService = inject(ScreenService)
  private peertubeRouter = inject(PeerTubeRouterService)

  // dprint-ignore
  // eslint-disable-next-line max-len
  readonly getVideosObservableFunction = input<(pagination: ComponentPaginationLight, filters: VideoFilters) => Observable<ResultList<Video>>>(undefined)
  readonly getSyndicationItemsFunction = input<(filters: VideoFilters) => Promise<Syndication[]> | Syndication[]>(undefined)

  readonly defaultSort = input<VideoSortField>(undefined)
  readonly defaultScope = input<VideoFilterScope>('federated')
  readonly displayFilters = input(false, { transform: booleanAttribute })
  readonly displayBy = input(true, { transform: booleanAttribute })
  readonly hideScopeFilter = input(false, { transform: booleanAttribute })

  readonly loadUserVideoPreferences = input(false, { transform: booleanAttribute })

  readonly displayAsRow = input(false, { transform: booleanAttribute })
  readonly displayVideoActions = input(true, { transform: booleanAttribute })
  readonly groupByDate = input(false, { transform: booleanAttribute })
  readonly highlightLives = input(false, { transform: booleanAttribute })

  readonly headerActions = input<HeaderAction[]>([])

  readonly disabled = input(false, { transform: booleanAttribute })

  readonly filtersChanged = output<VideoFilters>()
  readonly videosLoaded = output<Video[]>()

  readonly videosContainer = viewChild<ElementRef<HTMLElement>>('videosContainer')

  videos: Video[] = []
  highlightedLives: Video[] = []

  filters: VideoFilters
  syndicationItems: Syndication[]

  onVideosDataSubject = new Subject<any[]>()
  hasDoneFirstQuery = false

  user: User

  displayOptions: MiniatureDisplayOptions = {
    date: true,
    views: true,
    by: true,
    avatar: true,
    privacyLabel: true
  }
  displayModerationBlock = true

  groupByDateStore = new Set<number>()
  groupedDateLabels: GroupDateLabels = {
    [GroupDate.TODAY]: $localize`Today's videos`,
    [GroupDate.YESTERDAY]: $localize`Yesterday's videos`,
    [GroupDate.THIS_WEEK]: $localize`This week's videos`,
    [GroupDate.THIS_MONTH]: $localize`This month's videos`,
    [GroupDate.LAST_MONTH]: $localize`Last month's videos`,
    [GroupDate.OLDER]: $localize`Older videos`
  }

  private pagination: ComponentPagination = {
    currentPage: 1,
    itemsPerPage: 25,
    totalItems: null
  }

  // Only need the first page since lives are displayed in 1 row
  private livesPagination: ComponentPaginationLight = {
    currentPage: 1,
    itemsPerPage: 25
  }

  // Number of lives that fit in 1 row, so we don't render (and expose to keyboard and screen reader users) hidden lives
  private livesPerRow = this.livesPagination.itemsPerPage

  private lastQueryLength: number

  private videoRequests = new Subject<{
    reset: boolean
    obsVideos: Observable<Pick<ResultList<Video>, 'data'>>
    obsHighlightedLives: Observable<Pick<ResultList<Video>, 'data'>>
  }>()

  ngOnInit () {
    this.displayOptions.by = this.displayBy()
    this.displayOptions.avatar = this.displayBy()

    this.subscribeToVideoRequests()

    const hiddenFilters = this.hideScopeFilter()
      ? [ 'scope' ]
      : []

    this.filters = new VideoFilters(this.defaultSort(), this.defaultScope(), hiddenFilters)

    fromEvent(window, 'resize')
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        debounceTime(500)
      )
      .subscribe(() => {
        this.calcPageSizes()
        this.calcLivesPerRow()
      })

    this.calcPageSizes()

    this.userService.getAnonymousOrLoggedUser()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(user => {
        this.user = user

        if (this.loadUserVideoPreferences()) {
          this.loadUserSettings(user)
        }

        this.subscribeToAnonymousUpdate()
        this.subscribeToQueryParamsChange()

        this.filters.load(this.route.snapshot.queryParams)

        this.filters.onChange(() => {
          debugLogger('Filters changed', this.filters)

          // We'll reload videos, but avoid weird UI effect
          this.videos = []
          this.highlightedLives = []

          this.updateUrl()

          this.reloadSyndicationItems()
          this.reloadVideos()

          this.filtersChanged.emit(this.filters)
        })

        this.handlePagination()
        this.reloadSyndicationItems()

        this.loadMoreVideos({ reset: true })
      })
  }

  getDisplayedLives () {
    return this.highlightedLives.slice(0, this.livesPerRow)
  }

  videoById (_index: number, video: Video) {
    return video.id
  }

  // The "Videos" section title is only rendered when a "Lives" section precedes it, so don't introduce a heading level gap otherwise
  getVideosHeadingLevel () {
    return this.highlightedLives.length !== 0
      ? 3
      : 2
  }

  onNearOfBottom () {
    if (this.disabled()) return

    if (window.location.pathname === '/') {
      this.peertubeRouter.silentNavigate([], this.route.snapshot.queryParams)
    }

    // No more results
    if (!this.hasMoreResults()) return

    this.pagination.currentPage += 1

    this.loadMoreVideos()
  }

  hasMoreResults () {
    if (this.lastQueryLength !== undefined && this.lastQueryLength < this.pagination.itemsPerPage) return false

    return true
  }

  loadMoreVideos (options: {
    reset?: boolean
  } = {}) {
    const { reset = false } = options

    let liveFilters: VideoFilters
    let videoFilters: VideoFilters

    if (reset) {
      this.hasDoneFirstQuery = false
      this.videos = []
      this.highlightedLives = []
      this.groupByDateStore.clear()

      if (this.highlightLives() && (!this.filters.live || this.filters.live === 'both')) {
        liveFilters = this.filters.clone()
        liveFilters.live = 'true'

        videoFilters = this.filters.clone()
        videoFilters.live = 'false'
      }
    }

    this.videoRequests.next({
      reset,
      obsVideos: this.getVideosObservableFunction()(this.pagination, videoFilters ?? this.filters),

      obsHighlightedLives: liveFilters
        ? this.getVideosObservableFunction()(this.livesPagination, liveFilters)
        : of({ data: this.highlightedLives })
    })
  }

  reloadVideos () {
    resetCurrentPage(this.pagination)

    this.loadMoreVideos({ reset: true })
  }

  removeVideoFromArray (video: Video) {
    if (this.videos.some(v => v.id === video.id)) {
      this.videos = this.videos.filter(v => v.id !== video.id)

      updatePaginationOnDelete(this.pagination)
    }

    this.highlightedLives = this.highlightedLives.filter(v => v.id !== video.id)
  }

  getNextPageQueryParams () {
    return {
      ...this.route.snapshot.queryParams,

      page: (this.pagination.currentPage + 1) + ''
    }
  }

  private calcPageSizes () {
    if (this.screenService.isInMobileView()) {
      this.pagination.itemsPerPage = 5
    }
  }

  private calcLivesPerRow () {
    const container = this.videosContainer()?.nativeElement
    if (!container) return

    const columns = getComputedStyle(container).gridTemplateColumns

    // none in mobile view
    this.livesPerRow = columns && columns !== 'none'
      ? columns.split(' ').length
      : 1
  }

  private loadUserSettings (user: User) {
    this.filters.setNSFWPolicy(user)
    this.filters.setAIUsagesHidden(user)

    this.filters.setDefaultLanguages(user.videoLanguages)
    this.filters.setDefaultCategories(user.videoCategories)
    this.filters.setDefaultLive(user.videoLive)
  }

  private reloadSyndicationItems () {
    Promise.resolve(this.getSyndicationItemsFunction()(this.filters))
      .then(items => {
        if (!items || items.length === 0) this.syndicationItems = undefined
        else this.syndicationItems = items
      })
      .catch(err => logger.error('Cannot get syndication items.', err))
  }

  private updateUrl () {
    const queryParams = this.filters.toUrlObject()

    debugLogger('Will inject URL query', { queryParams })

    if (Object.keys(queryParams).length !== 0 || this.filters.hasBeenCustomizedByUser()) {
      this.peertubeRouter.silentNavigate([], queryParams)
    }
  }

  private subscribeToAnonymousUpdate () {
    this.userService.listenAnonymousUpdate()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        switchMap(() => this.userService.getAnonymousOrLoggedUser())
      )
      .subscribe(user => {
        debugLogger('User changed', { user })

        this.user = user

        let filtersChanged = false

        if (this.loadUserVideoPreferences()) {
          this.loadUserSettings(user)

          // Apply new default values, URL query params still have priority
          filtersChanged = this.filters.load(this.route.snapshot.queryParams)
        }

        // Videos are reloaded by the filters change callback if needed
        if (this.hasDoneFirstQuery && !filtersChanged) {
          this.reloadVideos()
        }
      })
  }

  private subscribeToQueryParamsChange () {
    this.route.queryParams
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        if (Object.keys(params).length === 0 && !this.filters.hasBeenCustomizedByUser()) return

        debugLogger('Query params changed', params)

        this.filters.load(params)
      })
  }

  private subscribeToVideoRequests () {
    this.videoRequests
      .pipe(
        concatMap(({ reset, obsHighlightedLives, obsVideos }) => {
          return forkJoin([ obsHighlightedLives, obsVideos ])
            .pipe(
              map(([ resHighlightedLives, resVideos ]) => ({ highlightedLives: resHighlightedLives.data, videos: resVideos.data, reset }))
            )
        })
      )
      .subscribe({
        next: ({ videos, highlightedLives, reset }) => {
          this.hasDoneFirstQuery = true
          this.lastQueryLength = videos.length

          if (reset) {
            this.videos = []
            this.highlightedLives = highlightedLives

            this.calcLivesPerRow()
          }

          // Videos can move between pages (offset pagination) if a video is published in the meantime
          const existingIds = new Set(this.videos.map(v => v.id))
          this.videos = this.videos.concat(videos.filter(v => !existingIds.has(v.id)))

          this.onVideosDataSubject.next(videos)
          this.videosLoaded.emit(this.videos)
        },

        error: err => {
          const message = $localize`Cannot load more videos. Please try again later.`

          logger.error(message, err)
          this.notifier.error(message)
        }
      })
  }

  // Handle "Load more" button for SEO
  private handlePagination () {
    const initPage = this.route.snapshot.queryParams['page']

    this.pagination.currentPage = initPage
      ? +initPage
      : 1

    this.route.queryParams
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(queryParams => {
        const page = queryParams['page']
        if (!page || +page === this.pagination.currentPage) return

        resetCurrentPage(this.pagination)
        this.pagination.currentPage = +page

        this.loadMoreVideos({ reset: true })
      })
  }
}
