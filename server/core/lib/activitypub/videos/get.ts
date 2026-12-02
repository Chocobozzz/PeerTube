import { APObjectId } from '@peertube/peertube-models'
import { retryTransactionWrapper } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { isUrlHostMutedByServer } from '@server/lib/blocklist.js'
import { loadVideoByUrl } from '@server/lib/model-loaders/index.js'
import { AutoBlacklistStatus } from '@server/lib/video-blacklist.js'
import { MVideoAccountLightBlacklistAllFiles, MVideoImmutable, MVideoThumbnails, MVideoWithBlacklist } from '@server/types/models/index.js'
import { getAPId } from '../activity.js'
import { FetchActorPlaylists } from '../actors/index.js'
import { runWithAPObjectLock } from '../ap-object-lock.js'
import { refreshVideoIfNeeded, scheduleVideoRefreshIfNeeded } from './refresh.js'
import { APVideoCreator, fetchRemoteVideo, SyncParam, syncVideoExternalAttributes } from './shared/index.js'

const logger = createLogger('ap', 'video')

type GetVideoResult<T> = Promise<{
  video: T
  created: boolean
  autoBlacklistStatus?: AutoBlacklistStatus
}>

type GetVideoParamCommon = {
  videoObject: APObjectId

  // Default to crawling shares and comments in jobs
  syncParam?: SyncParam

  // Crawl the playlists of the video channel (default to 'if-created')
  // Use 'never' to not crawl playlists of playlists of...
  fetchChannelPlaylists?: FetchActorPlaylists
}

type GetVideoParamAll = GetVideoParamCommon & {
  fetchType?: 'full'
  allowRefresh?: boolean
}

type GetVideoParamImmutable = GetVideoParamCommon & {
  fetchType: 'unsafe-immutable-only'
  allowRefresh: false
}

type GetVideoParamOther = GetVideoParamCommon & {
  fetchType?: 'full' | 'with-blacklist'
  allowRefresh?: boolean
}

export function getOrCreateAPVideo (options: GetVideoParamAll): GetVideoResult<MVideoAccountLightBlacklistAllFiles>
export function getOrCreateAPVideo (options: GetVideoParamImmutable): GetVideoResult<MVideoImmutable>
export function getOrCreateAPVideo (
  options: GetVideoParamOther
): GetVideoResult<MVideoAccountLightBlacklistAllFiles | MVideoWithBlacklist>
export async function getOrCreateAPVideo (
  options: GetVideoParamAll | GetVideoParamImmutable | GetVideoParamOther
): GetVideoResult<MVideoAccountLightBlacklistAllFiles | MVideoWithBlacklist | MVideoImmutable> {
  return getOrCreateAPVideoInternal(options, { alreadyRetried: false, idRedirected: false })
}

type GetVideoContext = {
  alreadyRetried: boolean
  idRedirected: boolean
}

async function getOrCreateAPVideoInternal (
  options: GetVideoParamAll | GetVideoParamImmutable | GetVideoParamOther,
  context: GetVideoContext
): GetVideoResult<MVideoAccountLightBlacklistAllFiles | MVideoWithBlacklist | MVideoImmutable> {
  // Default params
  const syncParam = options.syncParam || { shares: false, comments: false, refreshVideo: false }
  const fetchType = options.fetchType || 'full'
  const allowRefresh = options.allowRefresh !== false

  // Get video url
  const videoUrl = getAPId(options.videoObject)

  return logger.withContext([ videoUrl ], async () => {
    const videoFromDatabase = await loadVideoByUrl(videoUrl, fetchType)

    if (videoFromDatabase) {
      // We know that allowRefresh === false on `unsafe-only-immutable-attributes` fetch type because of type definitions
      let video = videoFromDatabase as MVideoThumbnails

      if (allowRefresh === true && video.isOutdated()) {
        if (syncParam.refreshVideo === true) {
          video = await refreshVideoIfNeeded({ video, syncParam })
        } else {
          scheduleVideoRefreshIfNeeded(video)
        }
      }

      return { video: videoFromDatabase, created: false }
    }

    // For example: a non muted actor announcing a video of a muted server
    if (await isUrlHostMutedByServer(videoUrl)) {
      throw new Error('Cannot fetch remote video ' + videoUrl + ': its server is muted by the instance')
    }

    const { videoObject } = await fetchRemoteVideo(videoUrl)
    if (!videoObject) throw new Error('Cannot fetch remote video with url: ' + videoUrl)

    // videoUrl is just an alias/redirection, so process object id instead
    if (videoObject.id !== videoUrl) {
      if (context.idRedirected) throw new Error('Too many id redirections when fetching remote video with url: ' + videoUrl)

      return getOrCreateAPVideoInternal({ ...options, fetchType: 'full', videoObject }, { ...context, idRedirected: true })
    }

    try {
      const result = await runWithAPObjectLock(videoUrl, async () => {
        // Created by another activity while we were waiting for the lock
        const alreadyCreatedVideo = await loadVideoByUrl(videoUrl, fetchType)
        if (alreadyCreatedVideo) return { video: alreadyCreatedVideo, created: false as const }

        const creator = new APVideoCreator(videoObject, { fetchChannelPlaylists: options.fetchChannelPlaylists })
        const { autoBlacklistStatus, videoCreated } = await retryTransactionWrapper(() => creator.create())

        return { video: videoCreated, created: true as const, autoBlacklistStatus }
      })

      if (result.created !== true) return result

      // Outside the lock: crawling can take a long time
      await syncVideoExternalAttributes(result.video, videoObject, syncParam)

      return result
    } catch (err) {
      if (err.name !== 'SequelizeUniqueConstraintError') throw err

      // Maybe a concurrent getOrCreateAPVideo call created this video
      const alreadyCreatedVideo = await loadVideoByUrl(videoUrl, fetchType)
      if (alreadyCreatedVideo) return { video: alreadyCreatedVideo, created: false }

      if (context.alreadyRetried !== true) {
        logger.debug('Cannot create video %s because of a concurrent creation, retrying.', videoUrl, { err })

        return getOrCreateAPVideoInternal(options, { ...context, alreadyRetried: true })
      }

      logger.error('Cannot create video %s because of SequelizeUniqueConstraintError error, but cannot find it in database.', videoUrl)

      throw err
    }
  })
}

export function maybeGetOrCreateAPVideo (options: GetVideoParamAll): GetVideoResult<MVideoAccountLightBlacklistAllFiles>
export function maybeGetOrCreateAPVideo (options: GetVideoParamImmutable): GetVideoResult<MVideoImmutable>
export function maybeGetOrCreateAPVideo (
  options: GetVideoParamOther
): GetVideoResult<MVideoAccountLightBlacklistAllFiles | MVideoWithBlacklist>
export async function maybeGetOrCreateAPVideo (options: GetVideoParamAll | GetVideoParamImmutable | GetVideoParamOther) {
  try {
    const result = await getOrCreateAPVideo(options as any)

    return result
  } catch (err) {
    logger.debug('Cannot fetch remote video ' + options.videoObject + ': maybe not a video object?', { err })
    return { video: undefined, created: false }
  }
}
