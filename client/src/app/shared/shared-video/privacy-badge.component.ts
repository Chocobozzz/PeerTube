import { CommonModule } from '@angular/common'
import { booleanAttribute, Component, inject, input, LOCALE_ID, OnChanges, ChangeDetectionStrategy } from '@angular/core'
import { dateTimeToHuman } from '@app/helpers'
import { NgbTooltipModule } from '@ng-bootstrap/ng-bootstrap'
import { Video, VideoPlaylistPrivacy, VideoPlaylistPrivacyType, VideoPrivacy, VideoPrivacyType } from '@peertube/peertube-models'
import { VideoPlaylist } from '../shared-video-playlist/video-playlist.model'

@Component({
  selector: 'my-privacy-badge',
  templateUrl: './privacy-badge.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [ CommonModule, NgbTooltipModule ]
})
export class PrivacyBadgeComponent implements OnChanges {
  private readonly localeId = inject(LOCALE_ID)

  readonly video = input<Pick<Video, 'privacy' | 'scheduledUpdate'>>(undefined)
  readonly playlist = input<Pick<VideoPlaylist, 'privacy'>>(undefined)
  readonly displayTooltip = input(true, { transform: booleanAttribute })

  private videoBadges: { [id in VideoPrivacyType]: string } = {
    [VideoPrivacy.PUBLIC]: 'badge-green',
    [VideoPrivacy.INTERNAL]: 'badge-yellow',
    [VideoPrivacy.INTERNAL_UNLISTED]: 'badge-yellow',
    [VideoPrivacy.PRIVATE]: 'badge-grey',
    [VideoPrivacy.PASSWORD_PROTECTED]: 'badge-purple',
    [VideoPrivacy.UNLISTED]: 'badge-blue'
  }

  private playlistBadges: { [id in VideoPlaylistPrivacyType]: string } = {
    [VideoPlaylistPrivacy.PUBLIC]: 'badge-green',
    [VideoPlaylistPrivacy.PRIVATE]: 'badge-grey',
    [VideoPlaylistPrivacy.UNLISTED]: 'badge-blue'
  }

  label: string
  badgeClass: string
  tooltip: string

  ngOnChanges (): void {
    this.label = this.buildLabel()
    this.badgeClass = this.buildBadgeClass()

    this.tooltip = this.displayTooltip()
      ? this.buildTooltip()
      : undefined
  }

  buildBadgeClass () {
    if (this.video()) return this.videoBadges[this.video().privacy.id]

    if (this.playlist()) return this.playlistBadges[this.playlist().privacy.id]

    throw new Error('Missing video or playlist input in PrivacyBadgeComponent')
  }

  private buildLabel () {
    if (this.video()) {
      if (this.video().scheduledUpdate) return $localize`Scheduled`

      return this.video().privacy.label
    }

    if (this.playlist()) {
      return this.playlist().privacy.label
    }

    return ''
  }

  private buildTooltip () {
    if (this.video()?.scheduledUpdate) {
      const updateAt = dateTimeToHuman(this.localeId, this.video().scheduledUpdate.updateAt)
      return $localize`Scheduled on ${updateAt}`
    }

    return this.buildLabel()
  }
}
