import { createWriteStream } from 'fs'
import { remove } from 'fs-extra/esm'
import { RequestOptions } from 'https'
import { http, https } from 'follow-redirects'
import { logger } from './logger.js'

export type DownloadFileResult = {
  notModified: boolean
  etag?: string
}

// When ifNoneMatch is set and the server answers 304, nothing is written to destination
export function downloadFile (options: {
  url: string
  destination: string
  runnerToken: string
  jobToken: string
  ifNoneMatch?: string
}) {
  const { url, destination, runnerToken, jobToken, ifNoneMatch } = options

  logger.debug(`Downloading file ${url}`)

  return new Promise<DownloadFileResult>((res, rej) => {
    const parsed = new URL(url)

    const body = JSON.stringify({
      runnerToken,
      jobToken
    })

    const getOptions: RequestOptions = {
      method: 'POST',
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body, 'utf-8'),
        ...(ifNoneMatch ? { 'If-None-Match': ifNoneMatch } : {})
      },
      // Our tokens are in the body, that is sent again on 307/308 redirects
      beforeRedirect: (redirectOptions: RequestOptions & { protocol?: string }) => {
        if (redirectOptions.hostname !== parsed.hostname || (redirectOptions.protocol && redirectOptions.protocol !== parsed.protocol)) {
          throw new Error(`Refusing to follow the redirection of ${url} to another origin`)
        }
      }
    } as RequestOptions

    const request = getRequest(url)(getOptions, response => {
      const code = response.statusCode ?? 0

      if (code === 304) {
        response.resume()

        return res({ notModified: true })
      }

      if (code >= 400) {
        return rej(new Error(response.statusMessage))
      }

      const file = createWriteStream(destination)

      file.on('error', err => {
        remove(destination)
          .catch(err => logger.error(err))

        return rej(err)
      })

      const etag = response.headers.etag

      file.on('finish', () => res({ notModified: false, etag }))

      response.pipe(file)
    })

    request.on('error', err => {
      remove(destination)
        .catch(err => logger.error(err))

      return rej(err)
    })

    request.write(body)
    request.end()

    setTimeout(() => {
      request.destroy(new Error('Global request timeout'))
    }, 2 * 3600 * 1000) // 2 hours
  })
}

// ---------------------------------------------------------------------------

function getRequest (url: string) {
  if (url.startsWith('https://')) return https.request.bind(https)

  return http.request.bind(http)
}
