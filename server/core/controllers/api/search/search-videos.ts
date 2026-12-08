import { HttpStatusCode, ResultList, Video, VideoBlacklistType, VideosSearchQueryAfterSanitize } from '@peertube/peertube-models'
import { sanitizeUrl } from '@peertube/peertube-node-utils'
import { pickSearchVideoQuery } from '@server/helpers/query.js'
import { doJSONRequest } from '@server/helpers/requests.js'
import { CONFIG } from '@server/initializers/config.js'
import { SEARCH_URI_AUTOMATIC_TAGS_WAIT, WEBSERVER } from '@server/initializers/constants.js'
import { findLatestAPRedirection } from '@server/lib/activitypub/activity.js'
import { getOrCreateAPVideo } from '@server/lib/activitypub/videos/index.js'
import { waitForVideoAutomaticTagsJob } from '@server/lib/automatic-tags/automatic-tags.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { isLocalUrl } from '@server/lib/activitypub/url.js'
import {
  buildMutedForSearchIndex,
  isSearchHostBlocked,
  isSearchIndexSearch,
  isSearchResultBlocked,
  isURISearch
} from '@server/lib/search.js'
import { withReplicaReadsFromRes } from '@server/middlewares/replica-reads.js'
import { getServerActor } from '@server/models/application/application.js'
import express from 'express'
import { buildAIUsageFilters, buildNSFWFilters, getCountVideos, isUserAbleToSearchRemoteURI } from '../../../helpers/express-utils.js'
import { createLogger } from '../../../helpers/logger.js'
import { getFormattedObjects } from '../../../helpers/utils.js'
import {
  asyncMiddleware,
  commonVideosFiltersValidatorFactory,
  openapiOperationDoc,
  optionalAuthenticate,
  paginationValidator,
  setDefaultPagination,
  setDefaultSearchSort,
  videosSearchSortValidator,
  videosSearchValidator
} from '../../../middlewares/index.js'
import { checkCanSeeVideo } from '../../../middlewares/validators/shared/videos.js'
import { guessAdditionalAttributesFromQuery } from '../../../models/video/formatter/index.js'
import { VideoBlacklistModel } from '../../../models/video/video-blacklist.js'
import { VideoModel } from '../../../models/video/video.js'
import { MVideoAccountLightBlacklistAllFiles } from '../../../types/models/index.js'
import { searchLocalUrl } from './shared/index.js'

const logger = createLogger()

const searchVideosRouter = express.Router()

searchVideosRouter.get(
  '/videos',
  openapiOperationDoc({ operationId: 'searchVideos' }),
  paginationValidator,
  setDefaultPagination,
  videosSearchSortValidator,
  setDefaultSearchSort,
  optionalAuthenticate,
  commonVideosFiltersValidatorFactory(),
  videosSearchValidator,
  asyncMiddleware(searchVideos)
)

// ---------------------------------------------------------------------------

export { searchVideosRouter }

// ---------------------------------------------------------------------------

function searchVideos (req: express.Request, res: express.Response) {
  const query = pickSearchVideoQuery(req.query)
  const search = query.search

  if (isURISearch(search)) {
    return searchVideoURI(search, req, res)
  }

  if (isSearchIndexSearch(query)) {
    return searchVideosIndex(query, res)
  }

  return withReplicaReadsFromRes(res, () => searchVideosDB(query, req, res))
}

async function searchVideosIndex (query: VideosSearchQueryAfterSanitize, res: express.Response) {
  const result = await buildMutedForSearchIndex(res)

  let body = { ...query, ...result }

  // Use the default instance NSFW policy if not specified
  if (!body.nsfw) {
    const nsfwPolicy = res.locals.oauth
      ? res.locals.oauth.token.User.nsfwPolicy
      : CONFIG.INSTANCE.DEFAULT_NSFW_POLICY

    body.nsfw = nsfwPolicy === 'do_not_list'
      ? 'false'
      : 'both'
  }

  if (!body.aiUsageOneOf) {
    body.aiUsageOneOf = buildAIUsageFilters({ res }).aiUsageOneOf
  }

  body = await Hooks.wrapObject(body, 'filter:api.search.videos.index.list.params')

  const url = sanitizeUrl(CONFIG.SEARCH.SEARCH_INDEX.URL) + '/api/v1/search/videos'

  try {
    logger.debug('Doing videos search index request on %s.', url, { body })

    const searchIndexResult = await doJSONRequest<ResultList<Video>>(url, { method: 'POST', json: body, preventSSRF: false })
    const jsonResult = await Hooks.wrapObject(searchIndexResult.body, 'filter:api.search.videos.index.list.result')

    return res.json(jsonResult)
  } catch (err) {
    logger.warn('Cannot use search index to make video search.', { err })

    return res.fail({
      status: HttpStatusCode.INTERNAL_SERVER_ERROR_500,
      message: 'Cannot use search index to make video search'
    })
  }
}

async function searchVideosDB (query: VideosSearchQueryAfterSanitize, req: express.Request, res: express.Response) {
  const serverActor = await getServerActor()

  const apiOptions = await Hooks.wrapObject(
    {
      ...query,
      ...buildNSFWFilters({ req, res }),
      ...buildAIUsageFilters({ req, res }),

      displayOnlyForFollower: {
        actorId: serverActor.id,
        orLocalVideos: true
      },

      countVideos: getCountVideos(req),

      user: res.locals.oauth
        ? res.locals.oauth.token.User
        : undefined
    },
    'filter:api.search.videos.local.list.params',
    { req, res }
  )

  const resultList = await Hooks.wrapPromiseFun(
    VideoModel.searchAndPopulateAccountAndServer.bind(VideoModel),
    apiOptions,
    'filter:api.search.videos.local.list.result'
  )

  return res.json(getFormattedObjects(resultList.data, resultList.total, guessAdditionalAttributesFromQuery(query)))
}

async function searchVideoURI (url: string, req: express.Request, res: express.Response) {
  let video: MVideoAccountLightBlacklistAllFiles

  // Check if we can fetch a remote video with the URL
  // Local URLs are resolved from the database: federation refuses to fetch local videos
  if (isUserAbleToSearchRemoteURI(res) && !isLocalUrl(url)) {
    try {
      const syncParam = {
        shares: false,
        comments: false,
        refreshVideo: false
      }

      if (await isSearchHostBlocked({ url }, res)) return res.json({ total: 0, data: [] })

      const latestUrl = await findLatestAPRedirection(url)
      if (await isSearchHostBlocked({ url: latestUrl }, res)) return res.json({ total: 0, data: [] })

      const result = await getOrCreateAPVideo({ videoObject: latestUrl, syncParam })
      video = result ? result.video : undefined

      if (video) video = await waitForAutomaticTagsHold(video)
    } catch (err) {
      logger.info('Cannot search remote video %s.', url, { err })
    }
  } else {
    video = await searchLocalUrl(sanitizeLocalUrl(url), url => VideoModel.loadByUrlAndPopulateAccountAndFiles(url))
  }

  if (video && await isSearchResultBlocked(video.VideoChannel.Account, res)) video = undefined

  // The resolved video may still be a local private/internal/password protected
  if (video && !await checkCanSeeVideo({ req, res, video, paramId: video.uuid })) return

  return res.json({
    total: video ? 1 : 0,
    data: video ? [ video.toFormattedJSON() ] : []
  })
}

async function waitForAutomaticTagsHold (video: MVideoAccountLightBlacklistAllFiles) {
  if (!video.VideoBlacklist) return video

  const blacklist = await VideoBlacklistModel.loadByVideoId(video.id)

  // Remote videos are only held when they are created
  if (blacklist?.type === VideoBlacklistType.AUTO_BY_AUTO_TAG_POLICY) {
    await waitForVideoAutomaticTagsJob({ video, trigger: 'new-video', timeoutMs: SEARCH_URI_AUTOMATIC_TAGS_WAIT })
  }

  // The video may have been deleted or released since it was loaded/created
  return VideoModel.loadByUrlAndPopulateAccountAndFiles(video.url)
}

function sanitizeLocalUrl (url: string) {
  if (!url) return ''

  // Handle alternative video URLs
  return url.replace(new RegExp('^' + WEBSERVER.URL + '/w/'), WEBSERVER.URL + '/videos/watch/')
}
