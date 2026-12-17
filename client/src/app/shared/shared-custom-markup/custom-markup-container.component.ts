import {
  ChangeDetectionStrategy,
  Component,
  ComponentRef,
  DestroyRef,
  ElementRef,
  OnChanges,
  OnDestroy,
  OnInit,
  booleanAttribute,
  inject,
  input,
  viewChild
} from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { AuthService } from '@app/core'
import { CustomMarkupPrebuilt, CustomMarkupService } from './custom-markup.service'
import { CustomMarkupComponent } from './peertube-custom-tags/shared'

@Component({
  selector: 'my-custom-markup-container',
  templateUrl: './custom-markup-container.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: true,
  host: {
    '[class.full-width-on-mobile]': 'fullWidthOnMobile()'
  }
})
export class CustomMarkupContainerComponent implements OnInit, OnChanges, OnDestroy {
  private customMarkupService = inject(CustomMarkupService)
  private auth = inject(AuthService)
  private destroyRef = inject(DestroyRef)

  readonly contentWrapper = viewChild<ElementRef<HTMLInputElement>>('contentWrapper')

  readonly content = input<string | CustomMarkupPrebuilt>(undefined)

  readonly fullWidthOnMobile = input(false, { transform: booleanAttribute })

  displayed = false

  private dynamicComponentRefs: ComponentRef<CustomMarkupComponent>[] = []
  private buildId = 0

  ngOnInit () {
    this.auth.loginChangedSource
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.rebuild())
  }

  async ngOnChanges () {
    await this.rebuild()
  }

  ngOnDestroy () {
    // Invalidate a build in progress
    this.buildId++

    this.destroyDynamicComponents()
  }

  private async rebuild () {
    const buildId = ++this.buildId
    const content = this.content()

    if (typeof content === 'string' || !content) {
      return this.buildAndLoad(content as string, buildId)
    }

    if (content.buildResult.visibility !== this.customMarkupService.getCurrentVisibility()) {
      return this.buildAndLoad(content.markup, buildId)
    }

    // Synchronously, to avoid a layout shift
    // Prebuilt components are owned by their builder
    this.destroyDynamicComponents()
    this.replaceContent(content.buildResult.rootElement)
  }

  private async buildAndLoad (markup: string, buildId: number) {
    const { rootElement, componentsLoaded, componentRefs } = await this.customMarkupService.buildElement(markup)
    await componentsLoaded

    if (buildId !== this.buildId) {
      for (const ref of componentRefs) ref.destroy()
      return
    }

    // Replace previous content only now, to avoid a blank flash during the rebuild
    this.destroyDynamicComponents()
    this.dynamicComponentRefs = componentRefs

    this.replaceContent(rootElement)
  }

  private destroyDynamicComponents () {
    for (const ref of this.dynamicComponentRefs) {
      ref.destroy()
    }

    this.dynamicComponentRefs = []
  }

  private replaceContent (el: HTMLDivElement) {
    const wrapper = this.contentWrapper().nativeElement

    wrapper.innerHTML = ''
    wrapper.appendChild(el)

    this.displayed = true
  }
}
