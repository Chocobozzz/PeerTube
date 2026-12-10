import { ChangeDetectionStrategy, Component, computed, inject, input, LOCALE_ID } from '@angular/core'
import { dateTimeToHuman, dayToHuman } from '@app/helpers'
import { DateToggleComponent } from '../date/date-toggle.component'
import { Video } from './video.model'

// Videos imported from another platform (or re-uploaded) can have an original publication date
// Display it instead of the date they were published on this platform, that is not relevant for historical content
@Component({
  selector: 'my-video-publication-date',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ DateToggleComponent ],
  template: `
    @if (originallyPublishedAt(); as originallyPublishedAt) {
      <ng-container i18n>Originally published <my-date-toggle
        [date]="originallyPublishedAt" dateOnly="true" [tooltip]="tooltip()"
      ></my-date-toggle></ng-container>
    } @else {
      <my-date-toggle [date]="video().publishedAt"></my-date-toggle>
    }
  `
})
export class VideoPublicationDateComponent {
  private localeId = inject(LOCALE_ID)

  readonly video = input.required<Pick<Video, 'publishedAt' | 'originallyPublishedAt'>>()

  readonly originallyPublishedAt = computed(() => {
    const originallyPublishedAt = this.video().originallyPublishedAt
    if (!originallyPublishedAt) return undefined

    return new Date(originallyPublishedAt)
  })

  readonly tooltip = computed(() => {
    const originalDate = dayToHuman(this.localeId, this.originallyPublishedAt())
    const publicationDate = dateTimeToHuman(this.localeId, this.video().publishedAt)

    return $localize`Original publication date: ${originalDate}:originalDate:` + '\n' +
      $localize`Published on this platform: ${publicationDate}:publicationDate:`
  })
}
