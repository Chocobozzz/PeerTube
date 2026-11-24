/* oxlint-disable @typescript-eslint/no-unused-expressions */
import { ObjectStorageRetryStrategy } from '@peertube/peertube-server/core/lib/object-storage/shared/retry-strategy.js'
import { expect } from 'chai'

describe('Object storage retry strategy', function () {
  const serviceUnavailable = { errorType: 'TRANSIENT' as const }

  async function countRetries (strategy: ObjectStorageRetryStrategy, errorInfo: Parameters<typeof strategy.refreshRetryTokenForRetry>[1]) {
    let token = await strategy.acquireInitialRetryToken('')

    while (true) {
      try {
        token = await strategy.refreshRetryTokenForRetry(token, errorInfo)
      } catch {
        return token.getRetryCount()
      }
    }
  }

  it('Should retry transient and throttling errors until max attempts', async function () {
    const strategy = new ObjectStorageRetryStrategy(5)

    expect(await countRetries(strategy, serviceUnavailable)).to.equal(4)
    expect(await countRetries(strategy, { errorType: 'THROTTLING', retryAfterHint: new Date() })).to.equal(4)
  })

  it('Should not retry when max attempts is 1', async function () {
    expect(await countRetries(new ObjectStorageRetryStrategy(1), serviceUnavailable)).to.equal(0)
  })

  it('Should not retry client and server errors', async function () {
    const strategy = new ObjectStorageRetryStrategy(5)

    expect(await countRetries(strategy, { errorType: 'CLIENT_ERROR' })).to.equal(0)
    expect(await countRetries(strategy, { errorType: 'SERVER_ERROR' })).to.equal(0)
  })

  it('Should not have a retry budget shared between requests', async function () {
    // The AWS SDK standard retry strategy would stop retrying after ~100 retries
    const strategy = new ObjectStorageRetryStrategy(3)

    for (let i = 0; i < 500; i++) {
      expect(await countRetries(strategy, serviceUnavailable)).to.equal(2)
    }
  })

  it('Should cap the backoff delay', async function () {
    const strategy = new ObjectStorageRetryStrategy(100)

    let token = await strategy.acquireInitialRetryToken('')
    for (let i = 0; i < 50; i++) {
      token = await strategy.refreshRetryTokenForRetry(token, serviceUnavailable)

      expect(token.getRetryDelay()).to.be.at.least(0)
      expect(token.getRetryDelay()).to.be.at.most(20000)
    }
  })

  it('Should honor the retry after hint, capped to the maximum delay', async function () {
    const strategy = new ObjectStorageRetryStrategy(5)
    const initialToken = await strategy.acquireInitialRetryToken('')

    {
      const token = await strategy.refreshRetryTokenForRetry(initialToken, {
        ...serviceUnavailable,
        retryAfterHint: new Date(Date.now() + 5000)
      })
      expect(token.getRetryDelay()).to.be.within(4000, 5000)
    }

    {
      const token = await strategy.refreshRetryTokenForRetry(initialToken, {
        ...serviceUnavailable,
        retryAfterHint: new Date(Date.now() + 60000)
      })
      expect(token.getRetryDelay()).to.equal(20000)
    }
  })
})
