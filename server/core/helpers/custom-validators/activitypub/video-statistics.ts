import { VideoStatisticsObject } from '@peertube/peertube-models'
import { VIEW_LIFETIME } from '@server/initializers/constants.js'
import { isDateValid } from '../misc.js'

export function isVideoStatisticsObjectValid (object: any): object is VideoStatisticsObject {
  return object?.type === 'Collection' &&
    typeof object.updated === 'string' &&
    isDateValid(object.updated) &&
    // Some valid ISO 8601 dates can't be parsed by JavaScript
    !isNaN(new Date(object.updated).getTime()) &&
    Array.isArray(object.items)
}

export function isViewerExpirationValid (value: any) {
  if (typeof value !== 'string' || !isDateValid(value)) return false

  const expires = new Date(value).getTime()
  if (isNaN(expires)) return false

  // 10x margin to the max expires to allow clock drift or custom view lifetime between servers
  return expires <= new Date().getTime() + (VIEW_LIFETIME.VIEWER_COUNTER * 10)
}
