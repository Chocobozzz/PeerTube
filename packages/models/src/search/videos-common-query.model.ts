import { VideoAIUsageType } from '../videos/video-ai-usage.enum.js'
import { VideoIncludeType } from '../videos/video-include.enum.js'
import { VideoPrivacyType } from '../videos/video-privacy.enum.js'
import { VideoStateType } from '../videos/video-state.enum.js'
import { BooleanBothQuery } from './boolean-both-query.model.js'

// These query parameters can be used with any endpoint that list videos
export interface VideosCommonQuery {
  start?: number
  count?: number
  sort?: string

  nsfw?: BooleanBothQuery
  nsfwFlagsIncluded?: number
  nsfwFlagsExcluded?: number

  isLive?: boolean
  includeScheduledLive?: boolean

  isLocal?: boolean
  include?: VideoIncludeType

  categoryOneOf?: number[]

  licenceOneOf?: number[]

  languageOneOf?: string[]

  aiUsageOneOf?: VideoAIUsageType[]

  tagsOneOf?: string[]
  tagsAllOf?: string[]

  hasHLSFiles?: boolean

  hasWebVideoFiles?: boolean

  skipCount?: boolean

  search?: string

  excludeAlreadyWatched?: boolean

  host?: string

  // Only available with special user right
  autoTagOneOf?: string[]
  privacyOneOf?: VideoPrivacyType[]
  stateOneOf?: VideoStateType[]
  isBlocked?: boolean
}

export interface VideosCommonQueryAfterSanitize extends VideosCommonQuery {
  start: number
  count: number
  sort: string
}
