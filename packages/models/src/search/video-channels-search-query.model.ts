import { SearchTargetQuery } from './search-target-query.model.js'
import { VideosCommonQuery } from './videos-common-query.model.js'

type ChannelsNSFWQuery = Pick<VideosCommonQuery, 'nsfw' | 'nsfwFlagsIncluded' | 'nsfwFlagsExcluded'>

export interface VideoChannelsSearchQuery extends SearchTargetQuery, ChannelsNSFWQuery {
  search?: string

  start?: number
  count?: number
  sort?: string

  host?: string
  handles?: string[]
}

export interface VideoChannelsSearchQueryAfterSanitize extends VideoChannelsSearchQuery {
  start: number
  count: number
  sort: string
}
