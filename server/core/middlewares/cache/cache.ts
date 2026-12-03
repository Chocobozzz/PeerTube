import { HttpStatusCode } from '@peertube/peertube-models'
import express from 'express'
import { ApiCache, APICacheOptions } from './shared/index.js'

const defaultOptions: APICacheOptions = {
  excludeStatus: [
    HttpStatusCode.UNAUTHORIZED_401,
    HttpStatusCode.FORBIDDEN_403,
    HttpStatusCode.NOT_FOUND_404
  ]
}

export function cacheRoute (duration: string) {
  const instance = new ApiCache(defaultOptions)

  return instance.buildMiddleware(duration)
}

export function cacheRouteFactory (options: APICacheOptions = {}) {
  const instance = new ApiCache({ ...defaultOptions, ...options })

  return { instance, middleware: instance.buildMiddleware.bind(instance) }
}

// ---------------------------------------------------------------------------

export function buildPodcastChannelGroupsCache (options: {
  channelId: number
}) {
  return 'podcast-feed-channel-' + options.channelId
}

export function buildPodcastPlaylistGroupsCache (options: {
  playlistId: number
}) {
  return 'podcast-feed-playlist-' + options.playlistId
}

// ActivityPub sub-resources of a local video (rates, chapters, player settings...)
export function buildAPVideoGroupsCache (options: {
  videoUUID: string
}) {
  return 'ap-video-' + options.videoUUID
}

// ---------------------------------------------------------------------------

export const videoFeedsPodcastSetCacheKey = [
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.query.videoChannelId) {
      res.locals.apicacheGroups = [ buildPodcastChannelGroupsCache({ channelId: req.query.videoChannelId }) ]
    } else if (req.query.playlistId) {
      res.locals.apicacheGroups = [ buildPodcastPlaylistGroupsCache({ playlistId: req.query.playlistId }) ]
    }

    return next()
  }
]

// Must run after the validator that loads the video: the group is read when the response is cached
// Group by the loaded video UUID (to also handle id, UUID, short UUID)
export function apVideoSetCacheGroup (req: express.Request, res: express.Response, next: express.NextFunction) {
  const video = res.locals.videoWithBlacklist

  if (video) {
    res.locals.apicacheGroups = [ buildAPVideoGroupsCache({ videoUUID: video.uuid }) ]
  }

  return next()
}
