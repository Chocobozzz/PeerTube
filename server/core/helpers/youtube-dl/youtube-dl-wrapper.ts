import { VideoResolutionType } from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import { CONFIG } from '@server/initializers/config.js'
import { REQUEST_TIMEOUTS } from '@server/initializers/constants.js'
import { ensureDir, move, pathExists, remove } from 'fs-extra/esm'
import { extname, join } from 'path'
import { inspect } from 'util'
import { isVideoFileExtnameValid } from '../custom-validators/videos.js'
import { isResolvingToUnicastOnly } from '../dns.js'
import { t } from '../i18n.js'
import { createLogger } from '../logger.js'
import { YoutubeDLCLI, YoutubeDLCLIError } from './youtube-dl-cli.js'
import { YoutubeDLInfo, YoutubeDLInfoBuilder } from './youtube-dl-info-builder.js'

const logger = createLogger('youtube-dl')

export const YoutubeDlImportErrorCode = {
  FETCH_ERROR: 0,
  NOT_ONLY_UNICAST_URL: 1,
  SKIP_PUBLICATION_DATE: 2,
  IS_LIVE: 3,
  AGE_RESTRICTION: 4
}

export type YoutubeDlImportErrorCodeType = typeof YoutubeDlImportErrorCode[keyof typeof YoutubeDlImportErrorCode]

export class YoutubeDlImportError extends Error {
  static fromError (options: {
    err: Error
    code: YoutubeDlImportErrorCodeType
    message?: string
  }) {
    const { err, code, message } = options

    const ytDlErr = new this({ message: message ?? err.message, code })
    ytDlErr.cause = err

    return ytDlErr
  }

  code: YoutubeDlImportErrorCodeType

  constructor ({ message, code }) {
    super(message)

    this.code = code
  }

  isUnavailableVideoError () {
    const stderr = this.getStderr()

    return stderr.includes('Video unavailable')
  }

  isAgeLimitError () {
    const stderr = this.getStderr()

    return stderr.includes('Sign in to confirm your age')
  }

  isRemovedVideoError () {
    const stderr = this.getStderr()

    return stderr.includes('This video has been removed')
  }

  isRateLimitError () {
    const stderr = this.getStderr()

    // yt-dlp reports "HTTP Error 429: Too Many Requests (caused by <HTTPError 429: Too Many Requests>)"
    return stderr.includes('Sign in to confirm you’re not a bot') || /HTTP ?Error 429\b/.test(stderr) || stderr.includes(' 429 ')
  }

  private getStderr () {
    const stderr = (this.cause as YoutubeDLCLIError)?.stderr

    if (typeof stderr === 'string') return stderr

    return ''
  }
}

export type YoutubeDLSubs = {
  language: string
  filename: string
  path: string
}[]

const processOptions = {
  maxBuffer: 1024 * 1024 * 30 // 30MB
}

export class YoutubeDLWrapper {
  constructor (
    private readonly url: string,
    private readonly enabledResolutions: VideoResolutionType[],
    private readonly useBestFormat: boolean,
    private readonly cookiesPath?: string
  ) {
  }

  async getInfoForDownload (options: {
    userLanguage: string
    youtubeDLArgs?: string[]
  }): Promise<YoutubeDLInfo> {
    const { userLanguage, youtubeDLArgs = [] } = options

    await this.checkUnicastOrThrow(userLanguage)

    const youtubeDL = await YoutubeDLCLI.safeGet({ cookiesPath: this.cookiesPath })

    try {
      const info = await youtubeDL.getInfo({
        url: this.url,
        format: YoutubeDLCLI.getYoutubeDLVideoFormat(this.enabledResolutions, this.useBestFormat),
        additionalYoutubeDLArgs: youtubeDLArgs,
        processOptions,
        timeout: REQUEST_TIMEOUTS.YOUTUBE_DL_INFO
      })

      if (!info) {
        throw new YoutubeDlImportError({
          message: t(`Cannot fetch information from import for URL {targetUrl}`, userLanguage, { targetUrl: this.url }),
          code: YoutubeDlImportErrorCode.FETCH_ERROR
        })
      }

      if (info.is_live === true || [ 'is_live', 'post_live', 'is_upcoming' ].includes(info.live_status)) {
        throw new YoutubeDlImportError({
          message: t('Cannot download a live streaming for URL {targetUrl}', userLanguage, { targetUrl: this.url }),
          code: YoutubeDlImportErrorCode.IS_LIVE
        })
      }

      const infoBuilder = new YoutubeDLInfoBuilder(info)

      return infoBuilder.getInfo()
    } catch (err) {
      if (err instanceof YoutubeDlImportError) throw err

      throw this.buildFetchError({ err, userLanguage, message: t(`Cannot get info from {targetUrl}`, userLanguage, { targetUrl: this.url }) })
    }
  }

  async getInfoForListImport (options: {
    userLanguage: string
    latestVideosCount?: number
  }) {
    const { userLanguage } = options

    await this.checkUnicastOrThrow(userLanguage)

    const youtubeDL = await YoutubeDLCLI.safeGet({ cookiesPath: this.cookiesPath })

    let list: Awaited<ReturnType<YoutubeDLCLI['getListInfo']>>

    try {
      list = await youtubeDL.getListInfo({
        url: this.url,
        latestVideosCount: options.latestVideosCount,
        processOptions
      })
    } catch (err) {
      throw this.buildFetchError({ err, userLanguage, message: t(`Cannot get list info from {targetUrl}`, userLanguage, { targetUrl: this.url }) })
    }

    if (!Array.isArray(list)) {
      logger.debug(`List info from youtube-dl is not an array for ${this.url}.`, { info: inspect(list) })

      throw new YoutubeDlImportError({
        message: t(`YoutubeDL could not get list info from ${this.url}: ${inspect(list)}`, userLanguage, { targetUrl: this.url }),
        code: YoutubeDlImportErrorCode.FETCH_ERROR
      })
    }

    return list.map(info => info.webpage_url)
  }

  async getSubtitles (options: {
    userLanguage: string
    directory: string
  }): Promise<YoutubeDLSubs> {
    const { userLanguage, directory: cwd } = options

    await this.checkUnicastOrThrow(userLanguage)

    const youtubeDL = await YoutubeDLCLI.safeGet({ cookiesPath: this.cookiesPath })

    const files = await youtubeDL.getSubs({
      url: this.url,
      format: 'vtt',
      processOptions: { cwd },
      timeout: REQUEST_TIMEOUTS.YOUTUBE_DL_SUBTITLES
    })
    if (!files) return []

    logger.debug('Get subtitles from youtube dl.', { url: this.url, files })

    const subtitles = files.reduce((acc, filename) => {
      const matched = filename.match(/\.([a-z]{2})(-[a-z]+)?\.(vtt|ttml)/i)
      if (!matched?.[1]) return acc

      return [
        ...acc,
        {
          language: matched[1],
          path: join(cwd, filename),
          filename
        }
      ]
    }, [])

    return subtitles
  }

  async downloadVideo (options: {
    fileExt: string
    timeout: number
    userLanguage: string
    maxFileSize?: number // In bytes
  }): Promise<string> {
    const { fileExt, timeout, userLanguage, maxFileSize } = options

    await this.checkUnicastOrThrow(userLanguage)

    const directory = join(CONFIG.STORAGE.TMP_DIR, 'youtube-dl-import-' + buildUUID())

    // Leave empty the extension, youtube-dl will add it
    const pathWithoutExtension = join(directory, 'video')

    logger.info('Importing youtubeDL video %s to %s', this.url, pathWithoutExtension)

    try {
      await ensureDir(directory)

      const youtubeDL = await YoutubeDLCLI.safeGet({ cookiesPath: this.cookiesPath })

      const output = await youtubeDL.download({
        url: this.url,
        format: YoutubeDLCLI.getYoutubeDLVideoFormat(this.enabledResolutions, this.useBestFormat),
        output: pathWithoutExtension,
        timeout,
        maxFileSize,
        processOptions
      })

      // If youtube-dl did not guess an extension for our file, just use .mp4 as default
      if (await pathExists(pathWithoutExtension)) {
        await move(pathWithoutExtension, pathWithoutExtension + '.mp4')
      }

      const path = await this.guessVideoPathWithExtension(pathWithoutExtension, fileExt)
      if (!path) {
        // youtube-dl exits successfully without downloading anything when the file exceeds --max-filesize
        if (Number.isFinite(maxFileSize) && (output || []).some(line => line.includes('max-filesize'))) {
          throw new Error(`The user video quota is exceeded: the file of ${this.url} is larger than the ${maxFileSize} remaining bytes`)
        }

        logger.debug('youtube-dl did not create the file %s.', pathWithoutExtension, { output })

        throw new Error(`Cannot find the file downloaded by youtube-dl for ${this.url}`)
      }

      // The caller removes this file
      const destination = join(CONFIG.STORAGE.TMP_DIR, buildUUID() + '-import' + extname(path))
      await move(path, destination)

      return destination
    } finally {
      await remove(directory)
        .catch(err => logger.error('Cannot remove youtube-dl directory %s.', directory, { err }))
    }
  }

  // Users only see this message: add the reason given by youtube-dl
  private buildFetchError (options: {
    err: Error
    userLanguage: string
    message: string
  }) {
    const { err, userLanguage, message } = options

    const importError = YoutubeDlImportError.fromError({ err, message, code: YoutubeDlImportErrorCode.FETCH_ERROR })

    if (importError.isRateLimitError()) {
      importError.message = t(
        `{targetUrl} refuses requests from this PeerTube instance for now (rate limited). Please try again later.`,
        userLanguage,
        { targetUrl: this.url }
      )
    } else if (err instanceof YoutubeDLCLIError) {
      importError.message += ` (${err.message})`
    }

    return importError
  }

  private async guessVideoPathWithExtension (tmpPath: string, sourceExt: string) {
    if (!isVideoFileExtnameValid(sourceExt)) {
      throw new Error('Invalid video extension ' + sourceExt)
    }

    const extensions = [ sourceExt, '.mp4', '.mkv', '.webm' ]

    for (const extension of extensions) {
      const path = tmpPath + extension

      if (await pathExists(path)) return path
    }

    return undefined
  }

  private async checkUnicastOrThrow (userLanguage: string) {
    let host: string

    try {
      host = new URL(this.url).hostname
    } catch {
      host = undefined
    }

    if (!host || !await isResolvingToUnicastOnly(host)) {
      throw new YoutubeDlImportError({
        message: t(`URL {targetUrl} is not a unicast URL.`, userLanguage, { targetUrl: this.url }),
        code: YoutubeDlImportErrorCode.NOT_ONLY_UNICAST_URL
      })
    }
  }
}
