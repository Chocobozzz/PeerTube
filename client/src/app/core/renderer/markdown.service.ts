import { inject, Injectable } from '@angular/core'
import {
  buildVideoLink,
  COMPLETE_RULES,
  decorateVideoLink,
  ENHANCED_RULES,
  ENHANCED_WITH_HTML_RULES,
  TEXT_RULES,
  TEXT_WITH_HTML_RULES
} from '@peertube/peertube-core-utils'
import type { MarkdownIt } from 'markdown-it'
import { HtmlRendererService } from './html-renderer.service'
import { LinkifierService } from './linkifier.service'

type MarkdownParsers = {
  textMarkdownIt: MarkdownIt
  textWithHTMLMarkdownIt: MarkdownIt

  enhancedMarkdownIt: MarkdownIt
  enhancedWithHTMLMarkdownIt: MarkdownIt

  unsafeMarkdownIt: MarkdownIt

  customPageMarkdownIt: MarkdownIt
}

type MarkdownConfig = {
  rules: string[]
  html: boolean
  breaks: boolean
  escape?: boolean
}

type MarkdownParserConfigs = {
  [id in keyof MarkdownParsers]: MarkdownConfig
}

@Injectable()
export class MarkdownService {
  private htmlRenderer = inject(HtmlRendererService)
  private linkifier = inject(LinkifierService)

  private markdownParsers: MarkdownParsers = {
    textMarkdownIt: null,
    textWithHTMLMarkdownIt: null,

    enhancedMarkdownIt: null,
    enhancedWithHTMLMarkdownIt: null,

    unsafeMarkdownIt: null,

    customPageMarkdownIt: null
  }
  private parsersConfig: MarkdownParserConfigs = {
    textMarkdownIt: { rules: TEXT_RULES, breaks: true, html: false },
    textWithHTMLMarkdownIt: { rules: TEXT_WITH_HTML_RULES, breaks: true, html: true, escape: true },

    enhancedMarkdownIt: { rules: ENHANCED_RULES, breaks: true, html: false },
    enhancedWithHTMLMarkdownIt: { rules: ENHANCED_WITH_HTML_RULES, breaks: true, html: true, escape: true },

    unsafeMarkdownIt: { rules: COMPLETE_RULES, breaks: true, html: true, escape: false },

    customPageMarkdownIt: { rules: COMPLETE_RULES, breaks: false, html: true, escape: true }
  }

  private emojiModule: any

  textMarkdownToHTML (options: {
    markdown: string
    withHtml?: boolean // default false
    withEmoji?: boolean // default false
    userGeneratedLinks?: boolean // default true
  }) {
    const { markdown, withHtml = false, withEmoji = false, userGeneratedLinks = true } = options

    if (withHtml) return this.render({ name: 'textWithHTMLMarkdownIt', markdown, withEmoji, userGeneratedLinks })

    return this.render({ name: 'textMarkdownIt', markdown, withEmoji, userGeneratedLinks })
  }

  enhancedMarkdownToHTML (options: {
    markdown: string
    withHtml?: boolean // default false
    withEmoji?: boolean // default false
    userGeneratedLinks?: boolean // default true
  }) {
    const { markdown, withHtml = false, withEmoji = false, userGeneratedLinks = true } = options

    if (withHtml) return this.render({ name: 'enhancedWithHTMLMarkdownIt', markdown, withEmoji, userGeneratedLinks })

    return this.render({ name: 'enhancedMarkdownIt', markdown, withEmoji, userGeneratedLinks })
  }

  markdownToUnsafeHTML (options: { markdown: string }) {
    return this.render({ name: 'unsafeMarkdownIt', markdown: options.markdown, withEmoji: true, userGeneratedLinks: true })
  }

  customPageMarkdownToHTML (options: {
    markdown: string
    additionalAllowedTags: string[]
  }) {
    const { markdown, additionalAllowedTags } = options

    return this.render({ name: 'customPageMarkdownIt', markdown, withEmoji: true, additionalAllowedTags, userGeneratedLinks: false })
  }

  // ---------------------------------------------------------------------------

  processVideoTimestamps (videoShortUUID: string, html: string) {
    if (!html) return html

    const template = document.createElement('template')
    template.innerHTML = html

    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
    const textNodes: Text[] = []

    while (walker.nextNode()) {
      const node = walker.currentNode as Text

      // Don't create nested links
      if (node.parentElement?.closest('a')) continue

      textNodes.push(node)
    }

    for (const node of textNodes) {
      const text = node.data
      const fragment = document.createDocumentFragment()
      let lastIndex = 0

      for (const match of text.matchAll(/\b((\d{1,2}):)?(\d{1,2}):(\d{1,2})\b/g)) {
        const [ str, , h, m, s ] = match
        const t = (3600 * +(h || 0)) + (60 * +(m || 0)) + (+(s || 0))

        const url = decorateVideoLink({
          url: buildVideoLink({ shortUUID: videoShortUUID }),
          startTime: t
        })

        const link = document.createElement('a')
        // Sync class name with timestamp-route-transformer directive
        link.className = 'video-timestamp'
        link.setAttribute('href', url)
        link.textContent = str

        fragment.append(text.slice(lastIndex, match.index), link)
        lastIndex = match.index + str.length
      }

      if (lastIndex === 0) continue

      fragment.append(text.slice(lastIndex))
      node.replaceWith(fragment)
    }

    return template.innerHTML
  }

  private async render (options: {
    name: keyof MarkdownParsers
    markdown: string
    withEmoji: boolean
    additionalAllowedTags?: string[]
    userGeneratedLinks: boolean
  }) {
    const { name, markdown, withEmoji, additionalAllowedTags, userGeneratedLinks } = options
    if (!markdown) return ''

    const config = this.parsersConfig[name]
    if (!this.markdownParsers[name]) {
      // Load lazy modules in parallel
      const [ markdownIt, emojiModule ] = await Promise.all([
        this.createMarkdownIt(config, { userGeneratedLinks }),

        withEmoji
          ? this.loadEmojiModule()
          : Promise.resolve(undefined),

        // Used to add links to the escaped HTML
        config.escape
          ? this.linkifier.loadModules()
          : Promise.resolve()
      ])

      if (emojiModule) markdownIt.use(emojiModule)

      this.markdownParsers[name] = markdownIt
    }

    const html = this.markdownParsers[name].render(markdown)

    if (config.escape) {
      if (name === 'customPageMarkdownIt') {
        return this.htmlRenderer.toCustomPageSafeHtml(html, additionalAllowedTags)
      }

      if (name === 'enhancedMarkdownIt' || name === 'enhancedWithHTMLMarkdownIt') {
        return this.htmlRenderer.toSimpleSafeHtmlWithLinks(html, { allowImages: true })
      }

      return this.htmlRenderer.toSimpleSafeHtmlWithLinks(html)
    }

    return html
  }

  private async loadEmojiModule () {
    if (!this.emojiModule) {
      this.emojiModule = (await import('markdown-it-emoji/lib/light.mjs')).default
    }

    return this.emojiModule
  }

  private async createMarkdownIt (config: MarkdownConfig, options: { userGeneratedLinks: boolean }) {
    const MarkdownItClass = (await import('markdown-it')).default

    const markdownIt = new MarkdownItClass('zero', { linkify: true, breaks: config.breaks, html: config.html })
    markdownIt.linkify.set({ fuzzyLink: true })

    for (const rule of config.rules) {
      markdownIt.enable(rule)
    }

    this.setTargetToLinks(markdownIt, options)

    return markdownIt
  }

  private setTargetToLinks (markdownIt: MarkdownIt, { userGeneratedLinks }: { userGeneratedLinks: boolean }) {
    // Snippet from markdown-it documentation: https://github.com/markdown-it/markdown-it/blob/master/docs/architecture.md#renderer
    const defaultRender = markdownIt.renderer.rules.link_open || function (tokens, idx, options, env, self) {
      return self.renderToken(tokens, idx, options)
    }

    markdownIt.renderer.rules.link_open = function (tokens, index, options, env, self) {
      const token = tokens[index]

      const targetIndex = token.attrIndex('target')
      if (targetIndex < 0) token.attrPush([ 'target', '_blank' ])
      else token.attrs[targetIndex][1] = '_blank'

      const relValues = 'noopener noreferrer '.concat(userGeneratedLinks ? 'ugc' : '')
      const relIndex = token.attrIndex('rel')
      if (relIndex < 0) token.attrPush([ 'rel', relValues ])
      else token.attrs[relIndex][1] = relValues

      // pass token to default renderer.*
      return defaultRender(tokens, index, options, env, self)
    }
  }
}
