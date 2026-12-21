import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import { logger } from '@root-helpers/logger'
import { isWebShareSupported } from '@root-helpers/web-browser'
import { GlobalIconComponent } from '../../shared-icons/global-icon.component'

@Component({
  selector: 'my-web-share-button',
  styleUrls: [ './web-share-button.component.scss' ],
  templateUrl: './web-share-button.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [ GlobalIconComponent ]
})
export class WebShareButtonComponent {
  readonly url = input.required<string>()
  readonly title = input<string>(undefined)

  readonly isSupported = isWebShareSupported()

  share () {
    navigator.share({ title: this.title(), url: this.url() })
      .catch(err => {
        // AbortError: the user closed the share sheet
        if (err.name !== 'AbortError') logger.error('Cannot share', err)
      })
  }
}
