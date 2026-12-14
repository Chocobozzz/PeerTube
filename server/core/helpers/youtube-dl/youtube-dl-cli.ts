import { randomInt, redactUrlCredentials } from '@peertube/peertube-core-utils'
import { VideoResolution, VideoResolutionType } from '@peertube/peertube-models'
import { CONFIG } from '@server/initializers/config.js'
import { execa, ExecaError, Options as ExecaNodeOptions } from 'execa'
import { ensureDir, pathExists } from 'fs-extra/esm'
import { chmod, readdir, stat, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { REQUEST_TIMEOUTS } from '../../initializers/constants.js'
import { createLogger } from '../logger.js'
import { getProxy, isProxyEnabled } from '../proxy.js'
import { doBufferRequest, isBinaryResponse, PeerTubeRequestOptions } from '../requests.js'

const logger = createLogger('youtube-dl')

type ProcessOptions = Pick<ExecaNodeOptions, 'cwd' | 'maxBuffer'>

const youtubeDLBinaryPath = join(CONFIG.STORAGE.BIN_DIR, CONFIG.IMPORT.VIDEOS.HTTP.YOUTUBE_DL_RELEASE.NAME)

const YOUTUBE_DL_SIZE_CHECK_INTERVAL_MS = 2000

// Its message is displayed to users, so redact a few things
export class YoutubeDLCLIError extends Error {
  // To detect the error type (unavailable video, rate limit...)
  readonly stderr: string

  static fromExecaError (err: ExecaError, options: { timedOut: boolean }) {
    // The original error is kept as cause for the logs
    this.redactError(err)

    const stderr = typeof err.stderr === 'string'
      ? err.stderr
      : ''

    return new YoutubeDLCLIError({ message: this.buildMessage(err, stderr, options.timedOut), stderr, cause: err })
  }

  private static redactError (err: unknown, depth = 0) {
    if (!err || typeof err !== 'object' || depth > 3) return

    for (const key of Object.getOwnPropertyNames(err)) {
      if (key === 'cause') continue

      const value = err[key]

      if (typeof value === 'string') {
        err[key] = redactUrlCredentials(value)
      } else if (Array.isArray(value)) {
        err[key] = value.map(v => typeof v === 'string' ? redactUrlCredentials(v) : v)
      }
    }

    this.redactError((err as Error).cause, depth + 1)
  }

  private static buildMessage (err: ExecaError, stderr: string, timedOut: boolean) {
    if (timedOut) return 'youtube-dl did not finish before the import timeout'
    if (err.isMaxBuffer) return 'youtube-dl output is too large'

    const errorLines = stderr.split(/\r?\n/).filter(line => line.startsWith('ERROR:'))
    if (errorLines.length !== 0) return errorLines.join('\n')

    if (typeof err.exitCode === 'number') return `youtube-dl exited with code ${err.exitCode}`

    return 'Cannot run youtube-dl'
  }

  private constructor (options: { message: string, stderr: string, cause: Error }) {
    super(options.message, { cause: options.cause })

    this.stderr = options.stderr
  }
}

export class YoutubeDLCLI {
  static async safeGet (options: { cookiesPath?: string } = {}) {
    if (!await pathExists(youtubeDLBinaryPath)) {
      await ensureDir(dirname(youtubeDLBinaryPath))

      await this.updateYoutubeDLBinary()
    }

    return new YoutubeDLCLI(options.cookiesPath)
  }

  static async updateYoutubeDLBinary () {
    const url = CONFIG.IMPORT.VIDEOS.HTTP.YOUTUBE_DL_RELEASE.URL

    logger.info('Updating youtubeDL binary from %s.', url)

    const requestOptions: PeerTubeRequestOptions & { preventSSRF?: false } = {
      bodyKBLimit: 100_000,
      timeout: REQUEST_TIMEOUTS.FILE,
      preventSSRF: false
    }

    if (process.env.YOUTUBE_DL_DOWNLOAD_BEARER_TOKEN) {
      requestOptions.headers = {
        authorization: 'Bearer ' + process.env.YOUTUBE_DL_DOWNLOAD_BEARER_TOKEN
      }
    }

    try {
      let gotResult = await doBufferRequest(url, requestOptions)

      if (!isBinaryResponse(gotResult)) {
        const json = JSON.parse(Buffer.from(gotResult.rawBody).toString())
        const latest = json.filter(release => release.prerelease === false)[0]
        if (!latest) throw new Error('Cannot find latest release')

        const releaseName = CONFIG.IMPORT.VIDEOS.HTTP.YOUTUBE_DL_RELEASE.NAME
        const releaseAsset = latest.assets.find(a => a.name === releaseName)
        if (!releaseAsset) throw new Error(`Cannot find appropriate release with name ${releaseName} in release assets`)

        gotResult = await doBufferRequest(releaseAsset.browser_download_url, requestOptions)
      }

      if (!isBinaryResponse(gotResult)) {
        throw new Error('Not a binary response')
      }

      await writeFile(youtubeDLBinaryPath, gotResult.body)

      if (!CONFIG.IMPORT.VIDEOS.HTTP.YOUTUBE_DL_RELEASE.PYTHON_PATH) {
        await chmod(youtubeDLBinaryPath, '744')
      }

      logger.info('youtube-dl updated %s.', youtubeDLBinaryPath)
    } catch (err) {
      logger.error('Cannot update youtube-dl from %s.', url, { err })
    }
  }

  static getYoutubeDLVideoFormat (enabledResolutions: VideoResolutionType[], useBestFormat: boolean) {
    /**
     * list of format selectors in order or preference
     * see https://github.com/ytdl-org/youtube-dl#format-selection
     *
     * case #1 asks for a mp4 using h264 (avc1) and the exact resolution in the hope
     * of being able to do a "quick-transcode"
     * case #2 is the first fallback. No "quick-transcode" means we can get anything else (like vp9)
     * case #3 is the resolution-degraded equivalent of #1, and already a pretty safe fallback
     *
     * in any case we avoid AV1, see https://github.com/Chocobozzz/PeerTube/issues/3499
     */

    let result: string[] = []

    if (!useBestFormat) {
      const resolution = enabledResolutions.length === 0
        ? VideoResolution.H_720P
        : Math.max(...enabledResolutions)

      result = [
        `bestvideo[vcodec^=avc1][height=${resolution}]+bestaudio[ext=m4a]`, // case #1
        `bestvideo[vcodec!*=av01][vcodec!*=vp9.2][height=${resolution}]+bestaudio`, // case #2
        `bestvideo[vcodec^=avc1][height<=${resolution}]+bestaudio[ext=m4a]` // case #
      ]
    }

    return result.concat([
      'bestvideo[vcodec!*=av01][vcodec!*=vp9.2]+bestaudio',
      'best[vcodec!*=av01][vcodec!*=vp9.2]', // case fallback for known formats
      'bestvideo[ext=mp4]+bestaudio[ext=m4a]',
      'best' // Ultimate fallback
    ]).join('/')
  }

  private constructor (private readonly cookiesPath?: string) {
  }

  download (options: {
    url: string
    format: string
    output: string
    processOptions: ProcessOptions
    timeout?: number
    maxFileSize?: number // In bytes
    additionalYoutubeDLArgs?: string[]
  }) {
    let args = options.additionalYoutubeDLArgs || []
    args = args.concat([ '--merge-output-format', 'mp4', '-f', options.format, '-o', options.output ])

    let maxDirectorySize: { directory: string, maxBytes: number }

    if (Number.isFinite(options.maxFileSize)) {
      args = args.concat([ '--max-filesize', Math.max(0, Math.floor(options.maxFileSize)) + '' ])

      // youtube-dl only checks the Content-Length header of the response
      // Video and audio are downloaded separately and then merged: allow twice the size
      maxDirectorySize = { directory: dirname(options.output), maxBytes: Math.max(0, options.maxFileSize) * 2 }
    }

    return this.run({
      url: options.url,
      processOptions: options.processOptions,
      timeout: options.timeout,
      maxDirectorySize,
      args
    })
  }

  async getInfo (options: {
    url: string
    format: string
    processOptions: ProcessOptions
    additionalYoutubeDLArgs?: string[]
    timeout?: number
  }) {
    const { url, format, additionalYoutubeDLArgs = [], processOptions, timeout } = options

    const completeArgs = additionalYoutubeDLArgs.concat([ '--dump-json', '-f', format ])

    const data = await this.run({ url, args: completeArgs, processOptions, timeout })
    if (!data) return undefined

    const info = data.map(d => JSON.parse(d))

    return info.length === 1
      ? info[0]
      : info
  }

  async getListInfo (options: {
    url: string
    latestVideosCount?: number
    processOptions: ProcessOptions
  }): Promise<{ upload_date: string, webpage_url: string }[]> {
    const additionalYoutubeDLArgs = [ '--skip-download', '--playlist-reverse' ]

    if (CONFIG.IMPORT.VIDEOS.HTTP.YOUTUBE_DL_RELEASE.NAME === 'yt-dlp') {
      // Optimize listing videos only when using yt-dlp because it is bugged with youtube-dl when fetching a channel
      additionalYoutubeDLArgs.push('--flat-playlist')
    }

    if (options.latestVideosCount !== undefined) {
      additionalYoutubeDLArgs.push('--playlist-end', options.latestVideosCount.toString())
    }

    const result = await this.getInfo({
      url: options.url,
      format: YoutubeDLCLI.getYoutubeDLVideoFormat([], false),
      processOptions: options.processOptions,
      additionalYoutubeDLArgs
    })

    if (!result) return result
    if (!Array.isArray(result)) return [ result ]

    return result
  }

  async getSubs (options: {
    url: string
    format: 'vtt'
    processOptions: ProcessOptions
    timeout?: number
  }) {
    const { url, format, processOptions, timeout } = options

    const args = [ '--skip-download', '--all-subs', `--sub-format=${format}` ]

    const data = await this.run({ url, args, processOptions, timeout })
    const files: string[] = []

    const skipString = '[info] Writing video subtitles to: '

    for (let i = 0, len = data.length; i < len; i++) {
      const line = data[i]

      if (line.startsWith(skipString)) {
        files.push(line.slice(skipString.length))
      }
    }

    return files
  }

  private async run (options: {
    url: string
    args: string[]
    timeout?: number
    // Kill youtube-dl if the files of this directory exceed this size
    maxDirectorySize?: { directory: string, maxBytes: number }
    processOptions: ProcessOptions
  }) {
    const { url, args, timeout, maxDirectorySize, processOptions } = options

    let completeArgs = this.wrapWithJSRuntimeOptions(args)
    completeArgs = this.wrapWithProxyOptions(completeArgs)
    completeArgs = this.wrapWithCookiesOptions(completeArgs)
    completeArgs = this.wrapWithIPOptions(completeArgs)
    completeArgs = this.wrapWithFFmpegOptions(completeArgs)

    const subProcessBinary = CONFIG.IMPORT.VIDEOS.HTTP.YOUTUBE_DL_RELEASE.PYTHON_PATH || youtubeDLBinaryPath
    const subProcessArgs = [ ...completeArgs, '--', url ]
    if (subProcessBinary !== youtubeDLBinaryPath) subProcessArgs.unshift(youtubeDLBinaryPath)

    const subProcess = execa(subProcessBinary, subProcessArgs, processOptions)

    let timedOut = false
    const timer = timeout
      ? setTimeout(() => {
        timedOut = true
        subProcess.kill()
      }, timeout)
      : undefined

    let sizeExceeded = false
    let checkingSize = false
    const sizeInterval = maxDirectorySize
      ? setInterval(() => {
        if (checkingSize) return
        checkingSize = true

        getDirectorySize(maxDirectorySize.directory)
          .then(size => {
            if (size <= maxDirectorySize.maxBytes) return

            sizeExceeded = true
            subProcess.kill()
          })
          .catch(err => logger.debug('Cannot get size of youtube-dl directory %s.', maxDirectorySize.directory, { err }))
          .finally(() => {
            checkingSize = false
          })
      }, YOUTUBE_DL_SIZE_CHECK_INTERVAL_MS)
      : undefined

    let output: Awaited<typeof subProcess>

    try {
      output = await subProcess
    } catch (err) {
      // Also redacts err, kept as cause
      const cliError = err instanceof ExecaError
        ? YoutubeDLCLIError.fromExecaError(err, { timedOut })
        : undefined

      if (sizeExceeded) {
        throw new Error(`The user video quota is exceeded: youtube-dl downloaded more than ${maxDirectorySize.maxBytes} bytes`, {
          cause: err
        })
      }

      if (cliError) throw cliError

      throw err
    } finally {
      if (timer) clearTimeout(timer)
      if (sizeInterval) clearInterval(sizeInterval)
    }

    logger.debug('Run youtube-dl command.', { command: redactUrlCredentials(output.command) })

    return output.stdout
      ? output.stdout.trim().split(/\r?\n/)
      : undefined
  }

  private wrapWithJSRuntimeOptions (args: string[]) {
    if (CONFIG.IMPORT.VIDEOS.HTTP.YOUTUBE_DL_RELEASE.NAME === 'yt-dlp') {
      return [ '--js-runtimes', 'node:' + process.execPath ].concat(args)
    }

    return args
  }

  private wrapWithProxyOptions (args: string[]) {
    const config = CONFIG.IMPORT.VIDEOS.HTTP.PROXIES
    const configProxyEnabled = Array.isArray(config) && config.length !== 0

    if (!configProxyEnabled && !isProxyEnabled()) return args

    let proxy = configProxyEnabled
      ? config[randomInt(0, config.length)]
      : getProxy()

    // youtube-dl defaults to http: add the scheme so the credentials are redacted
    if (!proxy.includes('://')) proxy = 'http://' + proxy

    logger.debug('Using proxy %s for YoutubeDL', redactUrlCredentials(proxy))

    return [ '--proxy', proxy ].concat(args)
  }

  private wrapWithIPOptions (args: string[]) {
    if (CONFIG.IMPORT.VIDEOS.HTTP.FORCE_IPV4) {
      logger.debug('Force ipv4 for YoutubeDL')

      return [ '--force-ipv4' ].concat(args)
    }

    return args
  }

  private wrapWithCookiesOptions (args: string[]) {
    if (!this.cookiesPath) return args

    logger.debug('Using cookies file %s for YoutubeDL', this.cookiesPath)

    return [ '--cookies', this.cookiesPath ].concat(args)
  }

  private wrapWithFFmpegOptions (args: string[]) {
    if (process.env.FFMPEG_PATH) {
      logger.debug('Using ffmpeg location %s for YoutubeDL', process.env.FFMPEG_PATH)

      return [ '--ffmpeg-location', process.env.FFMPEG_PATH ].concat(args)
    }

    return args
  }
}

// ---------------------------------------------------------------------------

async function getDirectorySize (directory: string) {
  let size = 0

  for (const file of await readdir(directory, { withFileTypes: true })) {
    if (!file.isFile()) continue

    size += (await stat(join(directory, file.name))).size
  }

  return size
}
