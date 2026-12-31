import { ComponentRef, Injectable, inject } from '@angular/core'
import { AuthService, MarkdownService } from '@app/core'
import { GlobalIconName } from '@app/shared/shared-icons/global-icon.component'
import {
  ButtonMarkupData,
  CardMarkupData,
  ChannelMiniatureMarkupData,
  ContainerMarkupData,
  CustomMarkupVisibility,
  EmbedMarkupData,
  HeroMarkupData,
  InstanceAvatarMarkupData,
  PlaylistMiniatureMarkupData,
  VideoMiniatureMarkupData,
  VideosListMarkupData,
  VisibilityMarkupData
} from '@peertube/peertube-models'
import { logger } from '@root-helpers/logger'
import { DynamicElementService } from './dynamic-element.service'
import {
  ButtonMarkupComponent,
  ChannelMiniatureMarkupComponent,
  EmbedMarkupComponent,
  InstanceAvatarMarkupComponent,
  InstanceBannerMarkupComponent,
  PlaylistMiniatureMarkupComponent,
  VideoMiniatureMarkupComponent,
  VideosListMarkupComponent
} from './peertube-custom-tags'
import { CustomMarkupComponent } from './peertube-custom-tags/shared'

type AngularBuilderFunction = (el: HTMLElement) => { component: ComponentRef<CustomMarkupComponent>, loadedPromise: Promise<boolean> }
type HTMLBuilderFunction = (el: HTMLElement) => HTMLElement

export type CustomMarkupBuildResult = {
  rootElement: HTMLDivElement
  componentsLoaded: Promise<boolean[]>
  componentRefs: ComponentRef<CustomMarkupComponent>[]

  // Visibility used to filter the blocks
  visibility: CustomMarkupVisibility
}

export type CustomMarkupPrebuilt = {
  markup: string
  buildResult: CustomMarkupBuildResult
}

@Injectable()
export class CustomMarkupService {
  private dynamicElementService = inject(DynamicElementService)
  private markdown = inject(MarkdownService)
  private auth = inject(AuthService)

  private angularBuilders: { [selector: string]: AngularBuilderFunction } = {
    'peertube-instance-banner': el => this.instanceBannerBuilder(el),
    'peertube-instance-avatar': el => this.instanceAvatarBuilder(el),
    'peertube-button': el => this.buttonBuilder(el),
    'peertube-video-embed': el => this.embedBuilder(el, 'video'),
    'peertube-playlist-embed': el => this.embedBuilder(el, 'playlist'),
    'peertube-video-miniature': el => this.videoMiniatureBuilder(el),
    'peertube-playlist-miniature': el => this.playlistMiniatureBuilder(el),
    'peertube-channel-miniature': el => this.channelMiniatureBuilder(el),
    'peertube-videos-list': el => this.videosListBuilder(el)
  }

  private htmlBuilders: { [selector: string]: HTMLBuilderFunction } = {
    'peertube-container': el => this.containerBuilder(el),
    'peertube-hero': el => this.heroBuilder(el),
    'peertube-card': el => this.cardBuilder(el)
  }

  private customMarkdownRenderers = new Map<CustomMarkupVisibility, (text: string) => Promise<HTMLElement>>()

  getCustomMarkdownRenderer (visibility: CustomMarkupVisibility) {
    if (!this.customMarkdownRenderers.has(visibility)) {
      this.customMarkdownRenderers.set(visibility, (text: string) => {
        return this.buildElement(text, { visibility })
          .then(({ rootElement }) => rootElement)
      })
    }

    return this.customMarkdownRenderers.get(visibility)
  }

  getCurrentVisibility (): CustomMarkupVisibility {
    return this.auth.isLoggedIn()
      ? 'logged-in'
      : 'logged-out'
  }

  async buildElement (text: string, options: {
    visibility?: CustomMarkupVisibility // default to the current user visibility
  } = {}): Promise<CustomMarkupBuildResult> {
    const { visibility = this.getCurrentVisibility() } = options

    const html = await this.markdown.customPageMarkdownToHTML({ markdown: text, additionalAllowedTags: this.getSupportedTags() })

    const rootElement = document.createElement('div')
    rootElement.innerHTML = html

    // Before building components, so hidden ones don't fetch data
    this.removeHiddenElements(rootElement, visibility)

    for (const selector of Object.keys(this.htmlBuilders)) {
      rootElement.querySelectorAll<HTMLElement>(selector)
        .forEach(e => {
          try {
            const element = this.execHTMLBuilder(selector, e)
            // Insert as first child
            e.insertBefore(element, e.firstChild)
          } catch (err) {
            logger.error(`Cannot inject component ${selector}`, err)
          }
        })
    }

    const loadedPromises: Promise<boolean>[] = []

    const componentRefs: ComponentRef<CustomMarkupComponent>[] = []

    for (const selector of Object.keys(this.angularBuilders)) {
      rootElement.querySelectorAll<HTMLElement>(selector)
        .forEach(e => {
          try {
            const { component, loadedPromise } = this.execAngularBuilder(selector, e)
            if (loadedPromise) loadedPromises.push(loadedPromise)

            componentRefs.push(component)
            this.dynamicElementService.injectElement(e, component)
          } catch (err) {
            logger.error(`Cannot inject component ${selector}`, err)
          }
        })
    }

    return { rootElement, componentsLoaded: Promise.all(loadedPromises), componentRefs, visibility }
  }

  private removeHiddenElements (rootElement: HTMLElement, currentVisibility: CustomMarkupVisibility) {
    rootElement.querySelectorAll<HTMLElement>('[data-visibility]')
      .forEach(e => {
        const { visibility } = e.dataset as VisibilityMarkupData

        if (visibility !== 'logged-in' && visibility !== 'logged-out') {
          logger.warn(`Unknown custom markup visibility "${visibility}", element is displayed`)
          return
        }

        if (visibility !== currentVisibility) e.remove()
      })
  }

  private getSupportedTags () {
    return Object.keys(this.angularBuilders)
      .concat(Object.keys(this.htmlBuilders))
  }

  private execHTMLBuilder (selector: string, el: HTMLElement) {
    return this.htmlBuilders[selector](el)
  }

  private execAngularBuilder (selector: string, el: HTMLElement) {
    return this.angularBuilders[selector](el)
  }

  private embedBuilder (el: HTMLElement, type: 'video' | 'playlist') {
    const data = el.dataset as EmbedMarkupData
    const { component, loadedPromise } = this.dynamicElementService.createElement(EmbedMarkupComponent)

    this.dynamicElementService.setModel(component, {
      uuid: data.uuid,
      type,
      responsive: this.buildBoolean(data.responsive),
      startAt: data.startAt,
      stopAt: data.stopAt,
      subtitle: data.subtitle,
      autoplay: this.buildBoolean(data.autoplay),
      muted: this.buildBoolean(data.muted),
      loop: this.buildBoolean(data.loop),
      title: this.buildBoolean(data.title),
      p2p: this.buildBoolean(data.p2p),
      warningTitle: this.buildBoolean(data.warningTitle),
      controlBar: this.buildBoolean(data.controlBar),
      peertubeLink: this.buildBoolean(data.peertubeLink),
      playlistPosition: this.buildNumber(data.playlistPosition)
    })

    return { component, loadedPromise }
  }

  private playlistMiniatureBuilder (el: HTMLElement) {
    const data = el.dataset as PlaylistMiniatureMarkupData
    const { component, loadedPromise } = this.dynamicElementService.createElement(PlaylistMiniatureMarkupComponent)

    this.dynamicElementService.setModel(component, { uuid: data.uuid })

    return { component, loadedPromise }
  }

  private channelMiniatureBuilder (el: HTMLElement) {
    const data = el.dataset as ChannelMiniatureMarkupData
    const { component, loadedPromise } = this.dynamicElementService.createElement(ChannelMiniatureMarkupComponent)

    const model = {
      name: data.name,
      displayLatestVideo: this.buildBoolean(data.displayLatestVideo) ?? true,
      displayDescription: this.buildBoolean(data.displayDescription) ?? true,
      sort: data.sort || '-publishedAt'
    }

    this.dynamicElementService.setModel(component, model)

    return { component, loadedPromise }
  }

  private buttonBuilder (el: HTMLElement) {
    const data = el.dataset as ButtonMarkupData
    const { component, loadedPromise } = this.dynamicElementService.createElement(ButtonMarkupComponent)

    const model = {
      theme: data.theme ?? 'primary',
      href: data.href,
      path: data.path,
      label: data.label,
      blankTarget: this.buildBoolean(data.blankTarget) ?? false,
      icon: (data.icon || undefined) as GlobalIconName
    }
    this.dynamicElementService.setModel(component, model)

    return { component, loadedPromise }
  }

  private instanceBannerBuilder (el: HTMLElement) {
    const { component, loadedPromise } = this.dynamicElementService.createElement(InstanceBannerMarkupComponent)

    return { component, loadedPromise }
  }

  private instanceAvatarBuilder (el: HTMLElement) {
    const data = el.dataset as InstanceAvatarMarkupData
    const { component, loadedPromise } = this.dynamicElementService.createElement(InstanceAvatarMarkupComponent)

    const model = {
      size: this.buildNumber(data.size)
    }

    this.dynamicElementService.setModel(component, model)

    return { component, loadedPromise }
  }

  private videoMiniatureBuilder (el: HTMLElement) {
    const data = el.dataset as VideoMiniatureMarkupData
    const { component, loadedPromise } = this.dynamicElementService.createElement(VideoMiniatureMarkupComponent)

    const model = {
      uuid: data.uuid,
      onlyDisplayTitle: this.buildBoolean(data.onlyDisplayTitle) ?? false
    }

    this.dynamicElementService.setModel(component, model)

    return { component, loadedPromise }
  }

  private videosListBuilder (el: HTMLElement) {
    const data = el.dataset as VideosListMarkupData
    const { component, loadedPromise } = this.dynamicElementService.createElement(VideosListMarkupComponent)

    const model = {
      onlyDisplayTitle: this.buildBoolean(data.onlyDisplayTitle) ?? false,
      displayDate: this.buildBoolean(data.displayDate) ?? false,
      maxRows: this.buildNumber(data.maxRows) ?? -1,

      sort: data.sort || undefined,
      count: this.buildNumber(data.count) || 10,

      categoryOneOf: this.buildArrayNumber(data.categoryOneOf) ?? [],
      languageOneOf: this.buildArrayString(data.languageOneOf) ?? [],

      accountHandle: data.accountHandle || undefined,
      channelHandle: data.channelHandle || undefined,
      playlistId: data.playlistId || undefined,

      host: data.host || undefined,

      isLive: this.buildBoolean(data.isLive),

      isLocal: this.buildBoolean(data.onlyLocal) ? true : undefined,

      moreHref: data.moreHref || undefined,
      morePath: data.morePath || undefined,
      moreLabel: data.moreLabel || undefined
    }

    this.dynamicElementService.setModel(component, model)

    return { component, loadedPromise }
  }

  private containerBuilder (el: HTMLElement) {
    const data = el.dataset as ContainerMarkupData

    const root = this.moveChildrenInNewElement(el)

    const layoutClass = data.layout
      ? 'layout-' + data.layout
      : 'layout-column'

    root.classList.add('peertube-container', layoutClass)

    root.style.justifyContent = data.justifyContent || 'space-between'

    if (data.width) {
      root.setAttribute('width', data.width)
    }

    if (data.title || data.description) {
      const headerElement = document.createElement('div')
      headerElement.classList.add('header')

      const headerContentElement = document.createElement('div')
      headerContentElement.classList.add('header-content')
      headerElement.appendChild(headerContentElement)

      if (data.title) {
        const titleElement = document.createElement('h4')
        titleElement.innerText = data.title
        headerContentElement.appendChild(titleElement)
      }

      if (data.description) {
        const descriptionElement = document.createElement('div')
        descriptionElement.classList.add('description')
        descriptionElement.innerText = data.description
        headerContentElement.append(descriptionElement)
      }

      root.insertBefore(headerElement, root.firstChild)
    }

    return root
  }

  private heroBuilder (el: HTMLElement) {
    const data = el.dataset as HeroMarkupData

    const actions = this.moveChildrenInNewElement(el)
    actions.classList.add('hero-actions')

    const root = document.createElement('div')
    root.classList.add('peertube-hero')

    const content = document.createElement('div')
    content.classList.add('hero-content')
    root.appendChild(content)

    if (data.title) {
      const titleElement = document.createElement('h2')
      titleElement.classList.add('hero-title')
      titleElement.innerText = data.title
      content.appendChild(titleElement)
    }

    if (data.description) {
      const descriptionElement = document.createElement('div')
      descriptionElement.classList.add('hero-description')
      descriptionElement.innerText = data.description
      content.appendChild(descriptionElement)
    }

    if (actions.childElementCount !== 0) root.appendChild(actions)

    return root
  }

  private cardBuilder (el: HTMLElement) {
    const data = el.dataset as CardMarkupData

    const actions = this.moveChildrenInNewElement(el)
    actions.classList.add('card-actions')

    const root = document.createElement('div')
    root.classList.add('peertube-card')

    if (this.buildBoolean(data.bordered)) root.classList.add('bordered')

    if (data.title) {
      const titleElement = document.createElement('div')
      titleElement.classList.add('card-title')
      titleElement.innerText = data.title
      root.appendChild(titleElement)
    }

    if (data.description) {
      const descriptionElement = document.createElement('div')
      descriptionElement.classList.add('card-description')
      descriptionElement.innerText = data.description
      root.appendChild(descriptionElement)
    }

    if (actions.childElementCount !== 0) root.appendChild(actions)

    return root
  }

  private moveChildrenInNewElement (el: HTMLElement) {
    const root = document.createElement('div')

    while (el.firstChild) {
      root.appendChild(el.firstChild)
    }

    return root
  }

  private buildNumber (value: string) {
    if (!value) return undefined

    return parseInt(value, 10)
  }

  private buildBoolean (value: string) {
    if (value === 'true') return true
    if (value === 'false') return false

    return undefined
  }

  private buildArrayNumber (value: string) {
    if (!value) return undefined

    return value.split(',').map(v => parseInt(v, 10))
  }

  private buildArrayString (value: string) {
    if (!value) return undefined

    return value.split(',')
  }
}
