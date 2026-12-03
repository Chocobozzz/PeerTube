import { HttpStatusCode } from '@peertube/peertube-models'
import { logger } from '../../../root-helpers'
import { PeerTubeServerError } from '../../../types'

// Fallback when the 429 does not come from PeerTube (reverse proxy...)
export const TOO_MANY_REQUESTS_MESSAGE = 'Too many requests, please try again later.'

// Throw a displayable error if the response is not a success (rate limit, server error...)
export async function parseJSONResponse<T> (res: Response, errorMessage: string): Promise<T> {
  if (!res.ok) throw await buildResponseError(res, errorMessage)

  try {
    return await res.json() as T
  } catch (err) {
    // Body is not JSON (reverse proxy page...)
    logger.error('Cannot parse JSON response of ' + res.url, err)

    throw new Error(errorMessage, { cause: err })
  }
}

// For optional data: log the error and return the fallback value instead of breaking the player
export async function parseOptionalJSONResponse<T> (res: Response, fallback: T): Promise<T> {
  try {
    return await parseJSONResponse<T>(res, 'Cannot fetch ' + res.url)
  } catch (err: any) {
    logger.error(err)

    return fallback
  }
}

export async function buildResponseError (res: Response, errorMessage: string) {
  if (res.status >= HttpStatusCode.INTERNAL_SERVER_ERROR_500) return new Error(errorMessage)

  try {
    // PeerTube errors (including rate limit) have a message translated by the server
    const body = await res.json()
    const message = body?.detail || body?.message || body?.error

    if (typeof message === 'string' && message) {
      return new PeerTubeServerError(message, body.code)
    }
  } catch {
    // Body is not JSON (reverse proxy error page...)
  }

  if (res.status === HttpStatusCode.TOO_MANY_REQUESTS_429) {
    return new Error(TOO_MANY_REQUESTS_MESSAGE)
  }

  return new Error(errorMessage)
}
