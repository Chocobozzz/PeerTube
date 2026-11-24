import type { S3ClientConfig } from '@aws-sdk/client-s3'

type RetryStrategyV2 = Extract<NonNullable<S3ClientConfig['retryStrategy']>, { acquireInitialRetryToken: unknown }>
type RetryToken = Awaited<ReturnType<RetryStrategyV2['acquireInitialRetryToken']>>
type RetryErrorInfo = Parameters<RetryStrategyV2['refreshRetryTokenForRetry']>[1]

// Same values as the AWS SDK standard retry strategy
const TRANSIENT_DELAY_BASE = 100
const THROTTLING_DELAY_BASE = 500
const MAXIMUM_RETRY_DELAY = 20 * 1000

/**
 * The AWS SDK standard retry strategy shares a retry budget between all requests of a client
 * When ~100 retries have been made without enough successful requests, it stops retrying entirely (whatever maxAttempts is)
 * Some providers (Backblaze for example) frequently return 503 errors and expect the client to retry, which drains the shared budget
 * So only limit the attempts of each request, using the same exponential backoff as the AWS SDK
 */
export class ObjectStorageRetryStrategy implements RetryStrategyV2 {
  constructor (private readonly maxAttempts: number) {
  }

  acquireInitialRetryToken (_retryTokenScope: string) {
    return Promise.resolve(buildToken(0, 0))
  }

  refreshRetryTokenForRetry (token: RetryToken, errorInfo: RetryErrorInfo) {
    const errorType = errorInfo.errorType

    if (errorType !== 'TRANSIENT' && errorType !== 'THROTTLING') {
      return Promise.reject(new Error('Error is not retryable'))
    }

    const retryCount = token.getRetryCount() + 1
    if (retryCount >= this.maxAttempts) {
      return Promise.reject(new Error('Max attempts reached'))
    }

    const delayBase = errorType === 'THROTTLING'
      ? THROTTLING_DELAY_BASE
      : TRANSIENT_DELAY_BASE

    // Full jitter
    let delay = Math.floor(Math.random() * Math.min(delayBase * 2 ** retryCount, MAXIMUM_RETRY_DELAY))

    if (errorInfo.retryAfterHint instanceof Date) {
      delay = Math.max(delay, errorInfo.retryAfterHint.getTime() - Date.now())
    }

    return Promise.resolve(buildToken(retryCount, Math.min(delay, MAXIMUM_RETRY_DELAY)))
  }

  recordSuccess (_token: RetryToken) {
    // No retry budget to refill
  }
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function buildToken (retryCount: number, delay: number): RetryToken {
  return {
    getRetryCount: () => retryCount,
    // The SDK retry middleware waits this delay before retrying
    getRetryDelay: () => delay
  }
}
