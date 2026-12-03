import { ActivityPubOrderedCollection } from '@peertube/peertube-models'
import { retryTransactionWrapper } from '@server/helpers/database-utils.js'
import { URL } from 'url'
import validator from 'validator'
import { createLogger } from '../../helpers/logger.js'
import { ACTIVITY_PUB, WEBSERVER } from '../../initializers/constants.js'
import { fetchAP } from './activity.js'

const logger = createLogger()

type HandlerFunction<T> = (items: T[]) => Promise<any>
type CleanerFunction = (startedDate: Date) => Promise<any>

export async function crawlCollectionPage<T> (
  argUrl: string,
  handler: HandlerFunction<T>,
  cleaner?: CleanerFunction,
  abortSignal?: AbortSignal
) {
  let url = argUrl

  logger.info('Crawling ActivityPub data on %s.', url)

  const startDate = new Date()

  const response = await fetchAP<ActivityPubOrderedCollection<T>>(url, { signal: abortSignal })
  const firstBody = response.body

  const limit = ACTIVITY_PUB.FETCH_PAGE_LIMIT
  let i = 0
  let nextLink = firstBody.first
  while (nextLink && i < limit) {
    // Check if abort signal has been triggered
    if (abortSignal?.aborted) {
      throw new Error('ActivityPub crawl aborted')
    }

    i++

    let body: any

    if (typeof nextLink === 'string') {
      // Don't crawl ourselves
      const remoteHost = new URL(nextLink).host
      if (remoteHost === WEBSERVER.HOST) break

      url = nextLink

      const res = await fetchAP<ActivityPubOrderedCollection<T>>(url, { signal: abortSignal })
      body = res.body
    } else {
      // nextLink is already the object we want
      body = nextLink
    }

    nextLink = body.next

    if (Array.isArray(body.orderedItems)) {
      const items = body.orderedItems
      logger.info('Processing %i ActivityPub items for %s collection.', items.length, argUrl)

      await handler(items)
    }
  }

  if (cleaner) await retryTransactionWrapper(() => cleaner(startDate))
}

// Returns undefined if the collection has an invalid totalItems, throws if it cannot be fetched
export async function fetchCollectionTotalItems (url: string) {
  const { body } = await fetchAP<ActivityPubOrderedCollection<unknown>>(url, { preventCrossHostRedirect: false })

  const totalItems = body?.totalItems

  // Some implementations hide counts
  if (totalItems === undefined || totalItems === null) {
    logger.debug('Cannot get total items of collection %s: totalItems is missing', url)
    return undefined
  }

  // Counts are stored in INTEGER columns
  if (!validator.default.isInt(totalItems + '', { min: 0, max: 2147483647 })) {
    logger.warn('Cannot get total items of collection %s: totalItems is not a positive 32-bit integer', url, { totalItems })
    return undefined
  }

  return parseInt(totalItems + '', 10)
}
