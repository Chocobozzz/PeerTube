import { forceNumber } from '@peertube/peertube-core-utils'
import {
  VideoAIUsageType,
  VideoChannelCollaboratorState,
  VideoInclude,
  VideoIncludeType,
  VideoPrivacy,
  VideoPrivacyType,
  VideoState,
  VideoStateType
} from '@peertube/peertube-models'
import { exists } from '@server/helpers/custom-validators/misc.js'
import { WEBSERVER } from '@server/initializers/constants.js'
import { buildSortDirectionAndField, throwOnInvalidSortColumnName } from '@server/models/shared/index.js'
import { buildLikeSearch, canUseLikeSearch, hasTrigramChars, truncateSearch } from '@server/models/shared/query.js'
import { MUserAccountId, MUserId } from '@server/types/models/index.js'
import { Transaction } from 'sequelize'
import validator from 'validator'
import { AbstractRunQuery } from '../../../shared/abstract-run-query.js'
import { createSafeIn, parseRowCountResult } from '../../../shared/index.js'

/**
 * Build videos list SQL query to fetch rows
 * We don't list classic SQL builder classes used by other models because for performance reasons
 */

const UNINDEXED_SORTS = new Set([
  'name',
  'likes',
  'random',
  'trending',
  'hot',
  'best',
  'match',
  'localVideoFilesSize'
])

// Prevents PostgreSQL from converting the EXISTS to a join
// So it checks videos one by one, in the order of the sort index, and stops as soon as the page is full
const NO_JOIN = ' OFFSET 0'

// Used to normalize ts_rank() into the [0, 1] range of word_similarity()
const TS_RANK_NAME_MATCH = 0.61

// Relevance scores are compared by steps of 0.1, so videos with close scores are sorted by publication date
const SIMILARITY_STEPS = 10

/**
 * to_tsquery() parses its argument as a tsquery expression: `&`, `|`, `!`, `<->`, parentheses and `:` weight markers
 * So raw user input like "rock & roll", "hello!" or "12:30" makes it throw a syntax error
 * Returns '' when the search holds no lexeme at all
 */

// Each term is a GIN lookup, and a short prefix term (`a:*`) matches a large part of the lexemes: keep a limited number of distinct terms
const TS_QUERY_MAX_TERMS = 10
// And only use a prefix match on terms long enough to be selective
const TS_QUERY_MIN_PREFIX_LENGTH = 3

function buildTSQueryTerms (search: string) {
  const terms = new Set<string>()

  for (const term of search.replace(/[^\p{L}\p{N}_]/gu, ' ').split(/\s+/)) {
    if (term.length === 0) continue

    terms.add(term.toLowerCase())
    if (terms.size >= TS_QUERY_MAX_TERMS) break
  }

  return Array.from(terms)
    .map(term => term.length >= TS_QUERY_MIN_PREFIX_LENGTH ? `${term}:*` : term)
    .join(' & ')
}

export type VideosFollowScope =
  // Local videos + videos of actors (instances, channels, accounts) followed by the server
  | { type: 'instance', serverActorId: number }
  // Only videos of channels/accounts followed by the user, or shared by actors followed by the user
  | { type: 'subscriptions', userActorId: number }

export type BuildVideosListQueryOptions = {
  attributes?: string[]

  serverAccountIdForBlock: number

  followScope: VideosFollowScope

  count: number
  start: number
  sort: string

  nsfw?: boolean
  nsfwFlagsIncluded?: number
  nsfwFlagsExcluded?: number

  host?: string
  isLive?: boolean
  isLocal?: boolean
  include?: VideoIncludeType
  includeScheduledLive?: boolean

  categoryOneOf?: number[]
  licenceOneOf?: number[]
  languageOneOf?: string[]

  aiUsageOneOf?: VideoAIUsageType[]

  tagsOneOf?: string[]
  tagsAllOf?: string[]

  privacyOneOf?: VideoPrivacyType[]

  autoTagOneOf?: string[]

  stateOneOf?: VideoStateType[]

  isBlocked?: boolean

  uuids?: string[]
  excludeVideoIds?: number[]

  // Inclusive
  idRange?: { min: number, max: number }

  hasFiles?: boolean
  hasHLSFiles?: boolean

  hasWebVideoFiles?: boolean

  accountId?: number

  onlyCollaborated?: boolean
  includeCollaborations?: boolean

  videoChannelId?: number
  channelNameOneOf?: string[]

  videoPlaylistId?: number

  trendingDays: number

  // Sort videos that have the same trending score by views
  trendingTieBreakByViews?: boolean

  // Ignored when the list is filtered on a channel or an account
  trendingMaxVideosPerChannel?: number

  // Used to include user history information, exclude blocked videos, include internal videos, adapt hot algorithm...
  user?: MUserAccountId

  // Only list videos watched by this user
  historyOfUser?: MUserId

  startDate?: string // ISO 8601
  endDate?: string // ISO 8601
  originallyPublishedStartDate?: string
  originallyPublishedEndDate?: string

  durationMin?: number // seconds
  durationMax?: number // seconds

  viewsMin?: number

  search?: string

  isCount?: boolean

  group?: string
  having?: string

  transaction?: Transaction
  logging?: boolean

  excludeAlreadyWatched?: boolean

  hasRedundancy?: boolean
  redundancyStrategy?: string
  includeRedundancy?: boolean
  localRedundancy?: boolean

  // Only list videos that this actor can duplicate, and that it does not already duplicate
  redundancyCandidateOfActorId?: number
}

type SortDirection = 'ASC' | 'DESC'

export class VideosIdListQueryBuilder extends AbstractRunQuery {
  protected replacements: any = {}

  private attributes: string[]
  private readonly joins: string[] = []

  private readonly and: string[] = []

  private readonly cte: string[] = []

  private group = ''
  private having = ''

  private sort = ''

  private limit = ''
  private offset = ''

  private readonly builtJoins = new Set<string>()

  queryVideoIds (options: BuildVideosListQueryOptions) {
    this.buildIdsListQuery(options)

    return this.runQuery()
  }

  countVideoIds (countOptions: BuildVideosListQueryOptions): Promise<number> {
    this.buildIdsListQuery(countOptions)

    return this.runQuery().then(rows => parseRowCountResult(rows))
  }

  getQuery (options: BuildVideosListQueryOptions) {
    this.buildIdsListQuery(options)

    return { query: this.query, sort: this.sort, replacements: this.replacements }
  }

  private buildIdsListQuery (options: BuildVideosListQueryOptions) {
    if (options.attributes) {
      this.attributes = [ ...options.attributes ]
    } else if (options.isCount === true) {
      this.attributes = [ 'COUNT(*) as "total"' ]
    } else {
      this.attributes = [ '"video"."id"' ]
    }

    if (options.group) this.group = options.group
    if (options.having) this.having = options.having

    if (options.includeCollaborations) {
      if (!options.accountId) throw new Error('accountId parameter is required when includeCollaborations is true')

      this.buildUnionIdsListQuery(options)
    } else {
      this.buildSingleIdsListQuery(options)
    }
  }

  private buildUnionIdsListQuery (options: BuildVideosListQueryOptions) {
    const { sortColumn } = this.buildSortAndPagination(options)
    if (sortColumn === 'match') this.attributes.push('"similarity"')

    const unionAttributes = new Set([ '"video"."id"' ])

    const videoAttributesForSort = this.updateQueryForComplexSort({ ...options, column: sortColumn })

    for (const attr of videoAttributesForSort) {
      unionAttributes.add(`"video".${attr}`)
    }

    const baseOptions = {
      ...options,

      attributes: Array.from(unionAttributes),
      isCount: false,
      count: undefined,
      start: undefined,
      sort: undefined,
      includeCollaborations: false
    } satisfies BuildVideosListQueryOptions

    const union = this.makeUnion([
      { ...baseOptions, onlyCollaborated: false },
      { ...baseOptions, onlyCollaborated: true }
    ])

    this.query = 'SELECT ' + this.attributes.join(', ') + ' FROM ' +
      '(' + union + ') AS "video" ' +
      this.joins.join(' ') + ' ' +
      this.group + ' ' +
      this.having + ' ' +
      this.sort + ' ' +
      this.limit + ' ' +
      this.offset
  }

  private buildSingleIdsListQuery (options: BuildVideosListQueryOptions) {
    const { sortColumn } = this.buildSortAndPagination(options)

    this.updateQueryForComplexSort({ ...options, column: sortColumn })

    // Otherwise PostgreSQL reads videos in the order of the sort index, and stops when the page is full
    const checkAllVideos = options.isCount === true || !!options.group || UNINDEXED_SORTS.has(sortColumn)

    if (exists(options.isBlocked)) {
      this.whereBlacklisted(options.isBlocked, { checkAllVideos })
    } else if (!(options.include & VideoInclude.BLACKLISTED)) {
      this.whereBlacklisted(false, { checkAllVideos })
    }

    if (options.serverAccountIdForBlock && !(options.include & VideoInclude.BLOCKED_OWNER)) {
      this.whereNotBlocked({ serverAccountId: options.serverAccountIdForBlock, user: options.user, checkAllVideos })
    }

    // Only list published videos
    if (!(options.include & VideoInclude.NOT_PUBLISHED_STATE) && !options.stateOneOf) {
      this.whereStateAvailable({ includeScheduledLive: options.includeScheduledLive ?? false })
    } else if (options.stateOneOf) {
      this.whereStateOneOf(options.stateOneOf)
    }

    if (options.videoPlaylistId) {
      this.joinPlaylist(options.videoPlaylistId)
    }

    if (exists(options.isLocal)) {
      this.whereLocal(options.isLocal)
    }

    if (options.host) {
      this.whereHost(options.host)
    }

    if (options.onlyCollaborated) {
      this.whereOnlyCollaborated(options.accountId)
    } else if (options.accountId) {
      this.whereAccountId(options.accountId)
    }

    if (options.videoChannelId) {
      this.whereChannelId(options.videoChannelId)
    }

    if (options.channelNameOneOf && options.channelNameOneOf.length !== 0) {
      this.whereChannelOneOf(options.channelNameOneOf)
    }

    if (options.followScope) {
      this.whereFollowScope(options.followScope, { isLocal: options.isLocal, checkAllVideos })
    }

    if (options.hasFiles === true) {
      this.whereFileExists()
    }

    if (exists(options.hasWebVideoFiles)) {
      this.whereWebVideoFileExists(options.hasWebVideoFiles)
    }

    if (exists(options.hasHLSFiles)) {
      this.whereHLSFileExists(options.hasHLSFiles)
    }

    if (options.tagsOneOf) {
      this.whereTagsOneOf(options.tagsOneOf)
    }

    if (options.tagsAllOf) {
      this.whereTagsAllOf(options.tagsAllOf)
    }

    if (options.autoTagOneOf) {
      this.whereAutoTagOneOf(options.autoTagOneOf)
    }

    if (options.privacyOneOf) {
      this.wherePrivacyOneOf(options.privacyOneOf)
    } else {
      // Only list videos with the appropriate privacy
      this.wherePrivacyAvailable(options.user)
    }

    if (options.uuids) {
      this.whereUUIDs(options.uuids)
    }

    if (options.excludeVideoIds && options.excludeVideoIds.length !== 0) {
      this.whereExcludeVideoIds(options.excludeVideoIds)
    }

    if (options.idRange) {
      this.whereIdRange(options.idRange)
    }

    if (options.nsfw === true) {
      this.whereNSFW(options.nsfwFlagsExcluded)
    } else if (options.nsfw === false) {
      this.whereSFW(options.nsfwFlagsIncluded)
    } else if (options.nsfwFlagsExcluded) {
      this.whereNSFWFlagsExcluded(options.nsfwFlagsExcluded)
    }

    if (options.isLive === true) {
      this.whereLive()
    } else if (options.isLive === false) {
      this.whereVOD()
    }

    if (options.categoryOneOf) {
      this.whereCategoryOneOf(options.categoryOneOf)
    }

    if (options.licenceOneOf) {
      this.whereLicenceOneOf(options.licenceOneOf)
    }

    if (options.languageOneOf) {
      this.whereLanguageOneOf(options.languageOneOf)
    }

    if (options.aiUsageOneOf && options.aiUsageOneOf.length !== 0) {
      this.whereAIUsageOneOf(options.aiUsageOneOf)
    }

    if (options.historyOfUser) {
      this.joinHistory(options.historyOfUser.id)
    }

    if (options.startDate) {
      this.whereStartDate(options.startDate)
    }

    if (options.endDate) {
      this.whereEndDate(options.endDate)
    }

    if (options.originallyPublishedStartDate) {
      this.whereOriginallyPublishedStartDate(options.originallyPublishedStartDate)
    }

    if (options.originallyPublishedEndDate) {
      this.whereOriginallyPublishedEndDate(options.originallyPublishedEndDate)
    }

    if (options.durationMin) {
      this.whereDurationMin(options.durationMin)
    }

    if (options.durationMax) {
      this.whereDurationMax(options.durationMax)
    }

    if (options.viewsMin) {
      this.whereViewsMin(options.viewsMin)
    }

    if (options.excludeAlreadyWatched) {
      if (exists(options.user.id)) {
        this.whereExcludeAlreadyWatched(options.user.id)
      } else {
        throw new Error('Cannot use excludeAlreadyWatched parameter when auth token is not provided')
      }
    }

    if (options.hasRedundancy === true) {
      this.whereRedundancyExists({ redundancyStrategy: options.redundancyStrategy, localRedundancy: options.localRedundancy })
    }

    if (exists(options.redundancyCandidateOfActorId)) {
      this.whereRedundancyCandidate(options.redundancyCandidateOfActorId)
    }

    this.whereSearch(options)

    const cteString = this.cte.length !== 0
      ? `WITH ${this.cte.join(', ')} `
      : ''

    const trendingCap = this.getTrendingCap(options)
    if (trendingCap) {
      this.replacements.trendingMaxVideosPerChannel = trendingCap.max

      this.query = cteString + (options.isCount
        ? this.buildTrendingCapCountQuery()
        : this.buildTrendingCapQuery(trendingCap.direction))

      return
    }

    this.query = cteString +
      'SELECT ' + this.attributes.join(', ') + ' ' +
      this.buildFromAndWhere() + ' ' +
      this.group + ' ' +
      this.having + ' ' +
      this.sort + ' ' +
      this.limit + ' ' +
      this.offset
  }

  // ---------------------------------------------------------------------------

  private getTrendingCap (options: BuildVideosListQueryOptions): { max: number, direction: SortDirection } | undefined {
    const max = forceNumber(options.trendingMaxVideosPerChannel ?? 0)
    if (!max || max <= 0) return undefined
    if (!options.sort) return undefined

    if (options.videoChannelId || options.accountId || options.videoPlaylistId || options.historyOfUser) return undefined
    if (options.channelNameOneOf && options.channelNameOneOf.length !== 0) return undefined

    const { field, direction } = buildSortDirectionAndField(options.sort)
    if (![ 'hot', 'best', 'trending' ].includes(field)) return undefined

    return { max, direction }
  }

  private buildFromAndWhere () {
    return 'FROM "video" ' + this.joins.join(' ') + ' WHERE ' + this.and.join(' AND ')
  }

  private buildTrendingCapCountQuery () {
    return 'SELECT COALESCE(SUM("channelTotal"), 0)::integer AS "total" FROM (' +
      '  SELECT LEAST(COUNT(*), :trendingMaxVideosPerChannel) AS "channelTotal" ' +
      ' ' + this.buildFromAndWhere() + ' ' +
      '  GROUP BY "video"."channelId"' +
      ') AS "channelCounts"'
  }

  private buildTrendingCapQuery (direction: SortDirection) {
    const attributesStr = [ ...this.attributes, '"video"."channelId" AS "trendingChannelId"' ].join(', ')
    const scored = 'SELECT ' + attributesStr + ' ' +
      this.buildFromAndWhere() + ' ' +
      this.group + ' ' +
      this.having

    const ranked = 'SELECT *, ROW_NUMBER() OVER (' +
      `  PARTITION BY "trendingChannelId" ORDER BY "score" ${direction}, "id" ASC` +
      `) AS "channelRank" FROM (${scored}) AS "scored"`

    return `SELECT * FROM (${ranked}) AS "ranked" ` +
      'WHERE "channelRank" <= :trendingMaxVideosPerChannel ' +
      `ORDER BY "score" ${direction}, "id" ASC ` +
      this.limit + ' ' +
      this.offset
  }

  private buildSortAndPagination (options: BuildVideosListQueryOptions) {
    if (options.isCount) return {}

    let sortColumn: string
    let sortDirection: SortDirection

    if (options.sort) {
      const { direction, field } = buildSortDirectionAndField(options.sort)

      sortColumn = field
      sortDirection = direction
    }

    if (exists(sortColumn)) {
      this.setSort(sortColumn, sortDirection, options)
    }

    if (exists(options.count)) {
      this.setLimit(options.count)
    }

    if (exists(options.start)) {
      this.setOffset(options.start)
    }

    return { sortColumn, sortDirection }
  }

  private makeUnion (queryOptions: BuildVideosListQueryOptions[]) {
    const queries: string[] = []

    for (const queryOption of queryOptions) {
      const builder = new VideosIdListQueryBuilder(this.sequelize)
      const { query, replacements } = builder.getQuery(queryOption)

      queries.push('(' + query + ')')

      this.replacements = { ...this.replacements, ...replacements }
    }

    return queries.join(' UNION')
  }

  private joinHistory (userId: number) {
    this.joins.push('INNER JOIN "userVideoHistory" ON "video"."id" = "userVideoHistory"."videoId"')

    this.and.push('"userVideoHistory"."userId" = :historyOfUser')

    this.replacements.historyOfUser = userId
  }

  private joinPlaylist (playlistId: number) {
    this.joins.push(
      'INNER JOIN "videoPlaylistElement" "VideoPlaylistElement" ON "video"."id" = "VideoPlaylistElement"."videoId" ' +
        'AND "VideoPlaylistElement"."videoPlaylistId" = :videoPlaylistId'
    )

    this.replacements.videoPlaylistId = playlistId
  }

  private joinChannel () {
    this.joinOnce('INNER JOIN "videoChannel" ON "videoChannel"."id" = "video"."channelId"')
  }

  private joinChannelActor () {
    this.joinOnce('INNER JOIN "actor" "channelActor" ON "channelActor"."videoChannelId" = "video"."channelId"')
  }

  private joinAccountActor () {
    this.joinChannel()
    this.joinOnce('INNER JOIN "actor" "accountActor" ON "accountActor"."accountId" = "videoChannel"."accountId"')
  }

  private joinOnce (join: string) {
    if (this.builtJoins.has(join)) return

    this.builtJoins.add(join)
    this.joins.push(join)
  }

  private whereRedundancyExists (options: {
    redundancyStrategy?: string
    localRedundancy?: boolean
  }) {
    let strategySql = ''

    if (options.redundancyStrategy) {
      strategySql = ' AND "videoRedundancy"."strategy" = :redundancyStrategy'
      this.replacements.redundancyStrategy = options.redundancyStrategy
    } else if (options.localRedundancy === true) {
      strategySql = ' AND "videoRedundancy"."strategy" IS NOT NULL'
    }

    this.and.push(
      'EXISTS (' +
        'SELECT 1 FROM "videoStreamingPlaylist" ' +
        'INNER JOIN "videoRedundancy" ON "videoRedundancy"."videoStreamingPlaylistId" = "videoStreamingPlaylist"."id" ' +
        'WHERE "videoStreamingPlaylist"."videoId" = "video"."id"' + strategySql +
        ')'
    )
  }

  // Videos of servers we allowed the redundancy of, with HLS files (web videos are not duplicated)
  private whereRedundancyCandidate (actorId: number) {
    this.and.push(
      'EXISTS (' +
        'SELECT 1 FROM "actor" ' +
        'INNER JOIN "server" ON "server"."id" = "actor"."serverId" ' +
        'WHERE "actor"."videoChannelId" = "video"."channelId" AND "server"."redundancyAllowed" IS TRUE' +
        ')',
      'EXISTS (SELECT 1 FROM "videoStreamingPlaylist" WHERE "videoStreamingPlaylist"."videoId" = "video"."id")',
      'NOT EXISTS (' +
        'SELECT 1 FROM "videoStreamingPlaylist" ' +
        'INNER JOIN "videoRedundancy" ON "videoRedundancy"."videoStreamingPlaylistId" = "videoStreamingPlaylist"."id" ' +
        'WHERE "videoStreamingPlaylist"."videoId" = "video"."id" AND "videoRedundancy"."actorId" = :redundancyCandidateOfActorId' +
        ')'
    )

    this.replacements.redundancyCandidateOfActorId = actorId
  }

  private whereStateAvailable (options: {
    includeScheduledLive: boolean
  }) {
    const or: string[] = []

    or.push(`"video"."state" = ${VideoState.PUBLISHED}`)
    or.push(`("video"."state" = ${VideoState.TO_TRANSCODE} AND "video"."waitTranscoding" IS false)`)

    if (options.includeScheduledLive) {
      // Use EXISTS instead of a join: a live can have multiple schedules and we don't want duplicate videos
      or.push(
        `("video"."state" = ${VideoState.WAITING_FOR_LIVE} AND EXISTS (` +
          'SELECT 1 FROM "videoLive" ' +
          'INNER JOIN "videoLiveSchedule" ON "videoLiveSchedule"."liveVideoId" = "videoLive"."id" ' +
          'WHERE "videoLive"."videoId" = "video"."id" AND "videoLiveSchedule"."startAt" > NOW()' +
          '))'
      )
    }

    this.and.push(`(${or.join(' OR ')})`)
  }

  private wherePrivacyAvailable (user?: MUserAccountId) {
    if (user) {
      this.and.push(
        `("video"."privacy" = ${VideoPrivacy.PUBLIC} OR "video"."privacy" = ${VideoPrivacy.INTERNAL})`
      )
    } else { // Or only public videos
      this.and.push(
        `"video"."privacy" = ${VideoPrivacy.PUBLIC}`
      )
    }
  }

  private whereLocal (isLocal: boolean) {
    const isRemote = isLocal ? 'false' : 'true'

    this.and.push('"video"."remote" = ' + isRemote)
  }

  private whereHost (host: string) {
    this.joinAccountActor()

    // Local instance
    if (host === WEBSERVER.HOST) {
      this.and.push('"accountActor"."serverId" IS NULL')
      return
    }

    this.joins.push('INNER JOIN "server" ON "server"."id" = "accountActor"."serverId"')

    this.and.push('"server"."host" = :host')
    this.replacements.host = host
  }

  private whereAccountId (accountId: number) {
    this.joinChannel()

    this.and.push('"videoChannel"."accountId" = :accountId')
    this.replacements.accountId = accountId
  }

  private whereOnlyCollaborated (accountId: number) {
    this.joins.push(
      'INNER JOIN "videoChannelCollaborator" ON "videoChannelCollaborator"."channelId" = "video"."channelId" ' +
        'AND "videoChannelCollaborator"."state" = :channelCollaboratorState ' +
        // Ensure we join with max 1 collaborator to not duplicate rows
        'AND "videoChannelCollaborator"."accountId" = :accountId'
    )

    this.replacements.accountId = accountId
    this.replacements.channelCollaboratorState = VideoChannelCollaboratorState.ACCEPTED
  }

  private whereChannelId (channelId: number) {
    this.and.push('"video"."channelId" = :videoChannelId')
    this.replacements.videoChannelId = channelId
  }

  private whereChannelOneOf (channelOneOf: string[]) {
    this.joinChannelActor()

    this.and.push('"channelActor"."preferredUsername" IN (:channelOneOf)')
    this.replacements.channelOneOf = channelOneOf
  }

  private whereFollowScope (scope: VideosFollowScope, options: {
    isLocal: boolean
    checkAllVideos: boolean
  }) {
    if (scope.type === 'subscriptions') {
      return this.whereInUserSubscriptions(scope.userActorId)
    }

    // Every local video is in the instance scope: skip the costly follow constraint
    if (options.isLocal === true) return

    return this.whereKnownByInstance(scope.serverActorId, options)
  }

  private whereKnownByInstance (serverActorId: number, options: {
    checkAllVideos: boolean
  }) {
    this.replacements.followerActorId = serverActorId

    // Few videos are known by the instance compared to the size of the video table: start from them if we have to check all videos
    if (options.checkAllVideos) {
      const targetActorIdQuery = this.buildFollowedActorIdQuery()

      // Don't merge channel and account queries: PostgreSQL has worse estimations and may choose a slower plan
      const cteQuery = '"videoCandidates" AS (' +
        `SELECT "videoShare"."videoId" FROM "videoShare" WHERE "videoShare"."actorId" IN (${targetActorIdQuery}) ` +
        `UNION ` +
        `SELECT "video"."id" FROM "video" INNER JOIN "videoChannel" ON "videoChannel"."id" = "video"."channelId" ` +
        `  INNER JOIN "actor" "channelActor" ON "videoChannel"."id" = "channelActor"."videoChannelId" ` +
        `  WHERE "channelActor"."id" IN (${targetActorIdQuery}) ` +
        `UNION ` +
        `SELECT "video"."id" FROM "video" INNER JOIN "videoChannel" ON "videoChannel"."id" = "video"."channelId" ` +
        `  INNER JOIN "account" ON "account"."id" = "videoChannel"."accountId" ` +
        `  INNER JOIN "actor" "accountActor" ON "account"."id" = "accountActor"."accountId" ` +
        `  WHERE "accountActor"."id" IN (${targetActorIdQuery}) ` +
        `UNION ` +
        `SELECT "video"."id" FROM "video" WHERE "remote" = false` +
        ')'

      this.cte.push(cteQuery)

      this.joins.push('INNER JOIN "videoCandidates" ON "video"."id" = "videoCandidates"."videoId"')
      return
    }

    this.joinAccountActor()
    this.joinChannelActor()

    // PostgreSQL evaluates OR operands in order: check the cheapest conditions first
    this.and.push(
      '(' +
        '"video"."remote" = false ' +
        `OR ${this.buildFollowExistsQuery('"channelActor"."id"')} ` + // Videos published by channels we follow
        `OR ${this.buildFollowExistsQuery('"accountActor"."id"')} ` + // Videos published by accounts we follow
        'OR EXISTS (' + // Videos shared by actors (instances, channels) we follow
        '  SELECT 1 FROM "videoShare" ' +
        `  WHERE "videoShare"."videoId" = "video"."id" AND ${this.buildFollowExistsQuery('"videoShare"."actorId"')}${NO_JOIN}` +
        ')' +
        ')'
    )
  }

  // A user follows few actors: build the channel/video id lists once instead of using EXISTS. Includes:
  //  * Videos of followed channels (or of channels of followed accounts)
  //  * Videos shared by followed actors that are not channels (a channel only shares its own videos)
  private whereInUserSubscriptions (userActorId: number) {
    this.replacements.followerActorId = userActorId

    this.and.push(
      '(' +
        '"video"."channelId" = ANY(ARRAY(' +
        '  SELECT "videoChannel"."id" FROM "actor" ' +
        '  INNER JOIN "videoChannel" ON "videoChannel"."id" = "actor"."videoChannelId" OR "videoChannel"."accountId" = "actor"."accountId" ' +
        `  WHERE "actor"."id" IN (${this.buildFollowedActorIdQuery()})` +
        ')) ' +
        'OR "video"."id" = ANY(ARRAY(' +
        '  SELECT "videoShare"."videoId" FROM "videoShare" ' +
        '  INNER JOIN "actor" ON "actor"."id" = "videoShare"."actorId" AND "actor"."videoChannelId" IS NULL ' +
        `  WHERE "videoShare"."actorId" IN (${this.buildFollowedActorIdQuery()})` +
        '))' +
        ')'
    )
  }

  private buildFollowedActorIdQuery () {
    return `SELECT "targetActorId" FROM "actorFollow" WHERE "actorFollow"."actorId" = :followerActorId AND "actorFollow"."state" = 'accepted'`
  }

  private buildFollowExistsQuery (targetActorId: string) {
    return `EXISTS (${this.buildFollowedActorIdQuery()} AND "actorFollow"."targetActorId" = ${targetActorId}${NO_JOIN})`
  }

  private whereFileExists () {
    this.and.push(`(${this.buildWebVideoFileExistsQuery(true)} OR ${this.buildHLSFileExistsQuery(true)})`)
  }

  private whereWebVideoFileExists (exists: boolean) {
    this.and.push(this.buildWebVideoFileExistsQuery(exists))
  }

  private whereHLSFileExists (exists: boolean) {
    this.and.push(this.buildHLSFileExistsQuery(exists))
  }

  private buildWebVideoFileExistsQuery (exists: boolean) {
    const prefix = exists ? '' : 'NOT '

    return prefix + 'EXISTS (SELECT 1 FROM "videoFile" WHERE "videoFile"."videoId" = "video"."id")'
  }

  private buildHLSFileExistsQuery (exists: boolean) {
    const prefix = exists ? '' : 'NOT '

    return prefix + 'EXISTS (' +
      '  SELECT 1 FROM "videoStreamingPlaylist" ' +
      '  INNER JOIN "videoFile" ON "videoFile"."videoStreamingPlaylistId" = "videoStreamingPlaylist"."id" ' +
      '  WHERE "videoStreamingPlaylist"."videoId" = "video"."id"' +
      ')'
  }

  private whereTagsOneOf (tagsOneOf: string[]) {
    const tagsOneOfLower = tagsOneOf.map(t => t.toLowerCase())

    this.cte.push(
      // DISTINCT so a video matching multiple tags is not listed multiple times
      '"tagsOneOf" AS (' +
        '  SELECT DISTINCT "videoTag"."videoId" AS "videoId" FROM "videoTag" ' +
        '  INNER JOIN "tag" ON "tag"."id" = "videoTag"."tagId" ' +
        '  WHERE lower("tag"."name") IN (' + createSafeIn(this.sequelize, tagsOneOfLower) + ') ' +
        ')'
    )

    this.joins.push('INNER JOIN "tagsOneOf" ON "video"."id" = "tagsOneOf"."videoId"')
  }

  private whereAutoTagOneOf (autoTagOneOf: string[]) {
    const tags = autoTagOneOf.map(t => t.toLowerCase())

    this.cte.push(
      '"autoTagsOneOf" AS (' +
        '  SELECT "videoAutomaticTag"."videoId" AS "videoId" FROM "videoAutomaticTag" ' +
        '  INNER JOIN "automaticTag" ON "automaticTag"."id" = "videoAutomaticTag"."automaticTagId" ' +
        '  WHERE lower("automaticTag"."name") IN (' + createSafeIn(this.sequelize, tags) + ') ' +
        ')'
    )

    this.joins.push('INNER JOIN "autoTagsOneOf" ON "video"."id" = "autoTagsOneOf"."videoId"')
  }

  private whereTagsAllOf (tagsAllOf: string[]) {
    const tagsAllOfLower = tagsAllOf.map(t => t.toLowerCase())

    this.cte.push(
      '"tagsAllOf" AS (' +
        '  SELECT "videoTag"."videoId" AS "videoId" FROM "videoTag" ' +
        '  INNER JOIN "tag" ON "tag"."id" = "videoTag"."tagId" ' +
        '  WHERE lower("tag"."name") IN (' + createSafeIn(this.sequelize, tagsAllOfLower) + ') ' +
        '  GROUP BY "videoTag"."videoId" HAVING COUNT(*) = ' + tagsAllOfLower.length +
        ')'
    )

    this.joins.push('INNER JOIN "tagsAllOf" ON "video"."id" = "tagsAllOf"."videoId"')
  }

  private wherePrivacyOneOf (privacyOneOf: VideoPrivacyType[]) {
    this.and.push('"video"."privacy" IN (:privacyOneOf)')
    this.replacements.privacyOneOf = privacyOneOf
  }

  private whereStateOneOf (stateOneOf: VideoStateType[]) {
    this.and.push('"video"."state" IN (:stateOneOf)')
    this.replacements.stateOneOf = stateOneOf
  }

  private whereUUIDs (uuids: string[]) {
    this.and.push('"video"."uuid" IN (' + createSafeIn(this.sequelize, uuids) + ')')
  }

  private whereExcludeVideoIds (excludeVideoIds: number[]) {
    this.and.push('"video"."id" NOT IN (:excludeVideoIds)')
    this.replacements.excludeVideoIds = excludeVideoIds
  }

  private whereIdRange (idRange: { min: number, max: number }) {
    this.and.push('"video"."id" BETWEEN :idRangeMin AND :idRangeMax')
    this.replacements.idRangeMin = idRange.min
    this.replacements.idRangeMax = idRange.max
  }

  private whereCategoryOneOf (categoryOneOf: number[]) {
    this.and.push('"video"."category" IN (:categoryOneOf)')
    this.replacements.categoryOneOf = categoryOneOf
  }

  private whereLicenceOneOf (licenceOneOf: number[]) {
    this.and.push('"video"."licence" IN (:licenceOneOf)')
    this.replacements.licenceOneOf = licenceOneOf
  }

  private whereAIUsageOneOf (aiUsageOneOf: VideoAIUsageType[]) {
    this.and.push('"video"."aiUsage" IN (:aiUsageOneOf)')
    this.replacements.aiUsageOneOf = aiUsageOneOf
  }

  private whereLanguageOneOf (languageOneOf: string[]) {
    const languages = languageOneOf.filter(l => l && l !== '_unknown')
    const languagesQueryParts: string[] = []

    if (languages.length !== 0) {
      languagesQueryParts.push('"video"."language" IN (:languageOneOf)')
      this.replacements.languageOneOf = languages

      languagesQueryParts.push(
        'EXISTS (' +
          '  SELECT 1 FROM "videoCaption" WHERE "videoCaption"."language" ' +
          '  IN (' + createSafeIn(this.sequelize, languages) + ') AND ' +
          '  "videoCaption"."videoId" = "video"."id"' +
          ')'
      )
    }

    if (languageOneOf.includes('_unknown')) {
      languagesQueryParts.push('"video"."language" IS NULL')
    }

    if (languagesQueryParts.length !== 0) {
      this.and.push('(' + languagesQueryParts.join(' OR ') + ')')
    }
  }

  private whereNSFW (nsfwFlagsExcluded?: number) {
    let filter = '"video"."nsfw" = true'

    if (nsfwFlagsExcluded) {
      filter += ' AND "video"."nsfwFlags" & :nsfwFlagsExcluded = 0'
      this.replacements.nsfwFlagsExcluded = nsfwFlagsExcluded
    }

    this.and.push(filter)
  }

  private whereSFW (nsfwFlagsIncluded?: number) {
    let filter = '"video"."nsfw" = false'

    if (nsfwFlagsIncluded) {
      filter = `(${filter} OR "video"."nsfwFlags" & :nsfwFlagsIncluded != 0)`
      this.replacements.nsfwFlagsIncluded = nsfwFlagsIncluded
    }

    this.and.push(filter)
  }

  private whereNSFWFlagsExcluded (nsfwFlagsExcluded: number) {
    this.and.push('"video"."nsfwFlags" & :nsfwFlagsExcluded = 0')
    this.replacements.nsfwFlagsExcluded = nsfwFlagsExcluded
  }

  private whereLive () {
    this.and.push('"video"."isLive" = true')
  }

  private whereVOD () {
    this.and.push('"video"."isLive" = false')
  }

  private whereNotBlocked (options: {
    serverAccountId: number
    user?: MUserAccountId
    checkAllVideos: boolean
  }) {
    const { serverAccountId, user, checkAllVideos } = options

    const blockerIds = [ serverAccountId ]
    if (user) blockerIds.push(user.Account.id)

    this.joinAccountActor()

    const inClause = createSafeIn(this.sequelize, blockerIds)
    const suffix = checkAllVideos ? '' : NO_JOIN

    this.and.push(
      'NOT EXISTS (' +
        '  SELECT 1 FROM "accountBlocklist" ' +
        '  WHERE "accountBlocklist"."accountId" IN (' + inClause + ') ' +
        '  AND "accountBlocklist"."targetAccountId" = "videoChannel"."accountId"' + suffix +
        ') ' +
        'AND NOT EXISTS (' +
        '  SELECT 1 FROM "serverBlocklist" WHERE "serverBlocklist"."accountId" IN (' + inClause + ') ' +
        '  AND "serverBlocklist"."targetServerId" = "accountActor"."serverId"' + suffix +
        ')'
    )
  }

  private whereSearch (options: {
    isCount?: boolean
    search?: string
  }) {
    const { isCount } = options

    if (!options.search) {
      if (!isCount) this.attributes.push('0 as similarity')

      return
    }

    const search = truncateSearch(options.search)

    const escapedSearch = this.sequelize.escape(search)

    const tsQueryTerms = buildTSQueryTerms(search)
    // A search made only of punctuation ("!!!", "...") has no lexeme to look for: skip the full text search
    const hasFTS = tsQueryTerms !== ''

    const searchExpr = `lower(immutable_unaccent(${escapedSearch}))`
    const nameExpr = 'lower(immutable_unaccent("video"."name"))'

    // Trigrams are only extracted from letters and digits: without them, the trigram index cannot be used and PG would scan all videos
    let trigramMatch: string

    if (hasTrigramChars(search)) {
      trigramMatch = `${searchExpr} <% ${nameExpr}`

      if (canUseLikeSearch(search)) {
        const escapedLikeSearch = this.sequelize.escape(buildLikeSearch(search))

        trigramMatch += ` OR ${nameExpr} LIKE lower(immutable_unaccent(${escapedLikeSearch}))`
      }

      trigramMatch = `(${trigramMatch})`
    }

    /**
     * Every match is a condition on the video row itself so PG can combine indexes (BitmapOr)
     * Don't use LEFT JOIN that would force full scan of video table
     * Don't use a join on a list of matching ids that would force PG to compute this list even for broad searches
     */
    const matchConditions: string[] = []

    if (validator.default.isUUID(search)) {
      matchConditions.push(`"video"."uuid" = ${escapedSearch}`)
    }

    if (trigramMatch) matchConditions.push(trigramMatch)

    if (hasFTS) {
      this.cte.push(
        // Build the tsquery once instead of once per referencing expression
        `"tsQuery" AS (SELECT to_tsquery('simple', immutable_unaccent(${this.sequelize.escape(tsQueryTerms)})) AS "query")`
      )

      matchConditions.push(
        '"video"."id" = ANY(ARRAY(' +
          'SELECT "videoSearch"."videoId" FROM "videoSearch", "tsQuery" WHERE "videoSearch"."searchVector" @@ "tsQuery"."query"' +
          '))'
      )
    }

    matchConditions.push(
      '"video"."id" = ANY(ARRAY(' +
        'SELECT "videoTag"."videoId" FROM "videoTag" INNER JOIN "tag" ON "tag"."id" = "videoTag"."tagId" ' +
        `WHERE lower("tag"."name") = lower(${escapedSearch})` +
        '))'
    )

    this.and.push('(' + matchConditions.join(' OR ') + ')')

    if (isCount) return

    // Only rows matched by the trigram condition get the trigram similarity: exact tag and UUID matches don't add similarity
    // Computing word_similarity once in a scalar subquery doesn't save much on broad searches: not worth the complexity
    const trigramSimilarity = trigramMatch
      ? `CASE WHEN ${trigramMatch} THEN word_similarity(${searchExpr}, ${nameExpr}) ELSE 0 END`
      : '0'

    let attribute: string

    if (hasFTS) {
      this.joins.push(
        'LEFT JOIN "videoSearch" ON "videoSearch"."videoId" = "video"."id" ' +
          'AND "videoSearch"."searchVector" @@ (SELECT "query" FROM "tsQuery")'
      )

      // ts_rank tops out at ~0.61 for a name-only match while word_similarity returns 1 for the same match.
      // Normalize by that constant so both similarities share a [0, 1]
      // A description-only match scores ~0.4, so below any name match
      // COALESCE before LEAST, which ignores NULL arguments: a video without full text match must get 0, not 1
      const ftsSimilarity =
        `LEAST(COALESCE(ts_rank("videoSearch"."searchVector", (SELECT "query" FROM "tsQuery")), 0) / ${TS_RANK_NAME_MATCH}, 1)`

      attribute = `GREATEST(${ftsSimilarity}, ${trigramSimilarity})`
    } else {
      attribute = trigramSimilarity
    }

    if (this.group) attribute = `AVG(${attribute})`

    // Floor instead of round, so a close match cannot tie with a full match (score of 1)
    this.attributes.push(`FLOOR(${attribute} * ${SIMILARITY_STEPS}) as similarity`)
  }

  private whereBlacklisted (blacklisted: boolean, options: {
    checkAllVideos: boolean
  }) {
    const prefix = blacklisted ? '' : 'NOT '
    // Few videos are blacklisted: PostgreSQL can start from them if we only want blacklisted videos
    const suffix = blacklisted || options.checkAllVideos ? '' : NO_JOIN

    this.and.push(`${prefix}EXISTS (SELECT 1 FROM "videoBlacklist" WHERE "videoBlacklist"."videoId" = "video"."id"${suffix})`)
  }

  private whereStartDate (startDate: string) {
    this.and.push('"video"."publishedAt" >= :startDate')
    this.replacements.startDate = startDate
  }

  private whereEndDate (endDate: string) {
    this.and.push('"video"."publishedAt" <= :endDate')
    this.replacements.endDate = endDate
  }

  private whereOriginallyPublishedStartDate (startDate: string) {
    this.and.push('"video"."originallyPublishedAt" >= :originallyPublishedStartDate')
    this.replacements.originallyPublishedStartDate = startDate
  }

  private whereOriginallyPublishedEndDate (endDate: string) {
    this.and.push('"video"."originallyPublishedAt" <= :originallyPublishedEndDate')
    this.replacements.originallyPublishedEndDate = endDate
  }

  private whereDurationMin (durationMin: number) {
    this.and.push('"video"."duration" >= :durationMin')
    this.replacements.durationMin = durationMin
  }

  private whereDurationMax (durationMax: number) {
    this.and.push('"video"."duration" <= :durationMax')
    this.replacements.durationMax = durationMax
  }

  private whereViewsMin (viewsMin: number) {
    this.and.push('"video"."views" >= :viewsMin')
    this.replacements.viewsMin = viewsMin
  }

  private whereExcludeAlreadyWatched (userId: number) {
    this.and.push(
      'NOT EXISTS (' +
        '  SELECT 1' +
        '  FROM "userVideoHistory"' +
        '  WHERE "video"."id" = "userVideoHistory"."videoId"' +
        '  AND "userVideoHistory"."userId" = :excludeAlreadyWatchedUserId' +
        ')'
    )
    this.replacements.excludeAlreadyWatchedUserId = userId
  }

  private updateQueryForComplexSort (options: {
    column: string
    trendingDays?: number
    user?: MUserAccountId
  }) {
    const { column, trendingDays, user } = options
    if (!column) return []

    let videoAttributesForSort: string[] = []

    if (column === 'originallyPublishedAt') {
      // Keep in sync with the "video_published_at_for_order" index of VideoModel
      this.attributes.push(
        `COALESCE("video"."originallyPublishedAt", "video"."publishedAt") AS "publishedAtForOrder"`
      )

      videoAttributesForSort.push('"originallyPublishedAt"', '"publishedAt"')
    } else if (column === 'localVideoFilesSize') {
      this.attributes.push(
        '(' +
          'CASE ' +
          `  WHEN "video"."remote" = true THEN 0 ` + // Consider remote videos with size of 0
          '  ELSE (' +
          `    (SELECT COALESCE(SUM(size), 0) FROM "videoFile" WHERE "videoFile"."videoId" = "video"."id")` +
          '    + ' +
          `    (` +
          `      SELECT COALESCE(SUM(size), 0) FROM "videoFile" ` +
          `      INNER JOIN "videoStreamingPlaylist" ON "videoStreamingPlaylist"."id" = "videoFile"."videoStreamingPlaylistId" ` +
          `      AND "videoStreamingPlaylist"."videoId" = "video"."id"` +
          '     )' +
          '    + ' +
          `    (` +
          `      SELECT COALESCE(SUM(size), 0) FROM "videoAudioTrack" ` +
          `      INNER JOIN "videoStreamingPlaylist" ON "videoStreamingPlaylist"."id" = "videoAudioTrack"."videoStreamingPlaylistId" ` +
          `      AND "videoStreamingPlaylist"."videoId" = "video"."id"` +
          '     )' +
          '    + ' +
          '    (' +
          '     SELECT COALESCE(SUM(size), 0) FROM "videoSource" ' +
          `     WHERE "videoSource"."videoId" = "video"."id" AND "videoSource"."storage" IS NOT NULL` +
          '    )' +
          '  ) END' +
          ') AS "localVideoFilesSize"'
      )

      videoAttributesForSort.push('"remote"')
    } else if (column === 'trending') {
      const viewsGteDate = new Date(new Date().getTime() - (24 * 3600 * 1000) * trendingDays)

      this.joins.push(
        `LEFT JOIN "videoStat" ON "video"."id" = "videoStat"."videoId" AND "videoStat"."startDate" >= :viewsGteDate`
      )
      this.replacements.viewsGteDate = viewsGteDate

      this.attributes.push('COALESCE(SUM("videoStat"."views"), 0) AS "score"')
      videoAttributesForSort.push('"views"')

      this.group = `GROUP BY "video"."id"`
    } else if (column === 'hot' || column === 'best') {
      /**
       * "Hotness" is a measure based on absolute view/comment/like/dislike numbers,
       * with fixed weights only applied to their log values.
       *
       * This algorithm gives little chance for an old video to have a good score,
       * for which recent spikes in interactions could be a sign of "hotness" and
       * justify a better score. However there are multiple ways to achieve that
       * goal, which is left for later. Yes, this is a TODO :)
       *
       * notes:
       *  - weights and base score are in number of half-days.
       *  - all comments are counted, regardless of being written by the video author or not
       * see https://github.com/reddit-archive/reddit/blob/master/r2/r2/lib/db/_sorts.pyx#L47-L58
       *  - we have less interactions than on reddit, so multiply weights by an arbitrary factor
       */
      const weights = {
        like: 3 * 50,
        dislike: -3 * 50,
        view: Math.floor((1 / 3) * 50),
        comment: 2 * 50, // a comment takes more time than a like to do, but can be done multiple times
        history: -2 * 50
      }

      let attribute = `LOG(GREATEST(1, "video"."likes" - 1)) * ${weights.like} ` + // likes (+)
        `+ LOG(GREATEST(1, "video"."dislikes" - 1)) * ${weights.dislike} ` + // dislikes (-)
        `+ LOG("video"."views" + 1) * ${weights.view} ` + // views (+)
        `+ LOG(GREATEST(1, "video"."comments")) * ${weights.comment} ` + // comments (+)
        `+ (SELECT (EXTRACT(epoch FROM "video"."publishedAt") - 1446156582) / 47000) ` // base score (in number of half-days)

      if (column === 'best' && user) {
        this.joins.push(
          `LEFT JOIN "userVideoHistory" ON "video"."id" = "userVideoHistory"."videoId" ` +
            `AND "userVideoHistory"."userId" = :bestUser`
        )
        this.replacements.bestUser = user.id

        attribute += `+ POWER(CASE WHEN "userVideoHistory"."id" IS NULL THEN 0 ELSE 1 END, 2.0) * ${weights.history} `
      }

      attribute += 'AS "score"'
      this.attributes.push(attribute)
      videoAttributesForSort = [ '"likes"', '"dislikes"', '"views"', '"comments"', '"publishedAt"' ]
    } else if (column === 'match') {
      videoAttributesForSort = [ '"publishedAt"' ]
    } else {
      videoAttributesForSort = [ `"${column}"` ]
    }

    return videoAttributesForSort
  }

  private setSort (column: string, direction: SortDirection, options: Pick<BuildVideosListQueryOptions, 'trendingTieBreakByViews'>) {
    throwOnInvalidSortColumnName(column)

    if (column === 'random') {
      this.sort = 'ORDER BY RANDOM()'
      return
    }

    if (column === 'total') {
      this.sort = `ORDER BY "total" ${direction}`
      return
    }

    // Sort by aggregation
    if ([ 'trending', 'hot', 'best' ].includes(column)) {
      const tieBreak = column === 'trending' && options.trendingTieBreakByViews
        ? `"video"."views" ${direction}, `
        : ''

      this.sort = `ORDER BY "score" ${direction}, ${tieBreak}"video"."id" ASC`
      return
    }

    let firstSort: string
    let secondarySort = ''

    if (column === 'match') { // Search
      firstSort = '"similarity"'
      secondarySort = '"video"."publishedAt" DESC, '
    } else if (column === 'originallyPublishedAt') {
      firstSort = '"publishedAtForOrder"'
    } else if (column === 'localVideoFilesSize') {
      firstSort = '"localVideoFilesSize"'
    } else if (column === 'playlistElementPosition') {
      firstSort = '"VideoPlaylistElement"."position"'
    } else if (column.includes('.')) {
      firstSort = column.split('.').map(c => `"${c}"`).join('.')
    } else {
      firstSort = `"video"."${column}"`
    }

    this.sort = `ORDER BY ${firstSort} ${direction}, ${secondarySort}"video"."id" ASC`
  }

  private setLimit (countArg: number) {
    const count = forceNumber(countArg)
    this.limit = `LIMIT ${count}`
  }

  private setOffset (startArg: number) {
    const start = forceNumber(startArg)
    this.offset = `OFFSET ${start}`
  }
}
