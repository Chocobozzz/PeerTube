import { Component, DestroyRef, OnInit, inject, viewChild, ChangeDetectionStrategy } from '@angular/core'
import { ActivatedRoute, Router } from '@angular/router'
import { ServerService } from '@app/core'
import { CustomMarkupPrebuilt } from '@app/shared/shared-custom-markup/custom-markup.service'
import { AboutHTML } from '@app/shared/shared-main/instance/instance.service'
import { SupportModalComponent } from '@app/shared/shared-support-modal/support-modal.component'
import { HTMLServerConfig } from '@peertube/peertube-models'
import { CustomMarkupContainerComponent } from '../../../shared/shared-custom-markup/custom-markup-container.component'
import { ResolverData } from '../about-instance.resolver'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'

@Component({
  templateUrl: './about-instance-home.component.html',
  styleUrls: [ './about-instance-common.component.scss' ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    CustomMarkupContainerComponent,
    SupportModalComponent
  ]
})
export class AboutInstanceHomeComponent implements OnInit {
  private destroyRef = inject(DestroyRef)
  private router = inject(Router)
  private route = inject(ActivatedRoute)
  private serverService = inject(ServerService)

  readonly supportModal = viewChild<SupportModalComponent>('supportModal')

  aboutHTML: AboutHTML
  description: CustomMarkupPrebuilt

  languages: string[] = []
  categories: string[] = []

  config: HTMLServerConfig
  supportText: string

  ngOnInit () {
    this.config = this.serverService.getHTMLConfig()

    const {
      about,
      languages,
      categories,
      aboutHTML,
      description
    }: ResolverData = this.route.parent.snapshot.data.instanceData

    this.supportText = about.instance.support.text
    this.aboutHTML = aboutHTML
    this.description = description

    this.languages = languages
    this.categories = categories

    this.route.data
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(data => {
        if (!data?.isSupport) return

        setTimeout(() => {
          const modal = this.supportModal().show()

          modal.hidden.subscribe(() => this.router.navigateByUrl('/about/instance/home'))
        }, 0)
      })
  }
}
