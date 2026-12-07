import { ChangeDetectionStrategy, Component, LOCALE_ID, OnChanges, booleanAttribute, inject, input, model } from '@angular/core'
import { dateTimeToHuman, dayToHuman } from '@app/helpers'
import { FromNowPipe } from './from-now.pipe'

@Component({
  selector: 'my-date-toggle',
  templateUrl: './date-toggle.component.html',
  styleUrls: [ './date-toggle.component.scss' ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true
})
export class DateToggleComponent implements OnChanges {
  private fromNowPipe = inject(FromNowPipe)
  private localeId = inject(LOCALE_ID)

  readonly date = input<Date>(undefined)
  readonly toggled = model(false)

  // Display the absolute date without the time
  readonly dateOnly = input(false, { transform: booleanAttribute })

  // Additional information displayed in the title, before the toggle hint
  readonly tooltip = input<string>(undefined)

  dateRelative: string
  dateAbsolute: string

  ngOnChanges () {
    this.updateDates()
  }

  toggle () {
    this.toggled.update(toggled => !toggled)
  }

  getTitle () {
    const target = this.toggled()
      ? this.dateRelative
      : this.dateAbsolute

    const toggleHint = $localize`Toggle this date format to "${target}"`

    return this.tooltip()
      ? this.tooltip() + '\n' + toggleHint
      : toggleHint
  }

  getContent () {
    return this.toggled()
      ? this.dateAbsolute
      : this.dateRelative
  }

  private updateDates () {
    this.dateRelative = this.fromNowPipe.transform(this.date())
    this.dateAbsolute = this.dateOnly()
      ? dayToHuman(this.localeId, this.date())
      : dateTimeToHuman(this.localeId, this.date())
  }
}
