import { NgClass } from '@angular/common'
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  OnChanges,
  output,
  signal,
  viewChild
} from '@angular/core'
import { MarkdownService } from '@app/core'
import { VideoDetails } from '@app/shared/shared-main/video/video-details.model'
import { TimestampRouteTransformerDirective } from '../timestamp-route-transformer.directive'

@Component({
  selector: 'my-video-description',
  templateUrl: './video-description.component.html',
  styleUrls: [ './video-description.component.scss' ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [ TimestampRouteTransformerDirective, NgClass ]
})
export class VideoDescriptionComponent implements OnChanges {
  private markdownService = inject(MarkdownService)
  private injector = inject(Injector)

  readonly descriptionHTML = viewChild<ElementRef<HTMLElement>>('descriptionHTML')

  readonly video = input<VideoDetails>(undefined)

  readonly timestampClicked = output<number>()

  readonly hasEllipsis = signal(false)

  completeDescriptionShown = false

  videoHTMLDescription = ''

  constructor () {
    const destroyRef = inject(DestroyRef)

    afterNextRender({
      read: () => {
        const el = this.descriptionHTML()?.nativeElement
        if (!el) return

        const observer = new ResizeObserver(() => this.updateEllipsis())
        observer.observe(el)

        destroyRef.onDestroy(() => observer.disconnect())
      }
    })
  }

  ngOnChanges () {
    this.completeDescriptionShown = false

    this.setVideoDescriptionHTML()
  }

  showMoreDescription () {
    this.completeDescriptionShown = true
  }

  showLessDescription () {
    this.completeDescriptionShown = false
  }

  onTimestampClicked (timestamp: number) {
    this.timestampClicked.emit(timestamp)
  }

  private async setVideoDescriptionHTML () {
    const html = await this.markdownService.textMarkdownToHTML({ markdown: this.video().description, withHtml: true, withEmoji: true })

    this.videoHTMLDescription = this.markdownService.processVideoTimestamps(this.video().shortUUID, html)

    afterNextRender({ read: () => this.updateEllipsis() }, { injector: this.injector })
  }

  private updateEllipsis () {
    const el = this.descriptionHTML()?.nativeElement
    if (!el) return

    this.hasEllipsis.set(el.offsetHeight < el.scrollHeight)
  }
}
