/**
 * Counters of many videos, that can be sent in an `Update` activity by:
 *  - the origin instance of the videos to its followers
 *  - an instance to the origin instance of the videos, to report what its own users did
 *
 * Example:
 *
 * ```
 * "type": "Update",
 * "id": "https://example.com/accounts/peertube/updates/...",
 * "actor": "https://example.com/accounts/peertube",
 * "object": {
 *   "type": "Collection",
 *   "id": "https://example.com/accounts/peertube/video-statistics",
 *   "updated": "2026-12-29T10:00:00.000Z",
 *   "totalItems": 1,
 *   "items": [{
 *     "type": "Video",
 *     "id": "https://example.com/videos/watch/...",
 *     "interactionStatistic": [
 *       { "type": "InteractionCounter", "interactionType": "WatchAction", "userInteractionCount": 1200 },
 *       { "type": "InteractionCounter", "interactionType": "WatchAction", "userInteractionCount": 12, "startTime": "...", "endTime": "..." },
 *       { "type": "InteractionCounter", "interactionType": "WatchAction", "userInteractionCount": 7, "expires": "..." }
 *     ]
 *   }]
 * }
 * ```
 */

export interface VideoStatisticsObject {
  type: 'Collection'

  // On the host of the actor: some implementations refuse an `Update` of an object without id
  id: string

  updated: string

  totalItems: number
  items: VideoStatisticsItemObject[]
}

export interface VideoStatisticsItemObject {
  type: 'Video'
  id: string

  interactionStatistic: InteractionCounterObject[]
}

/**
 * Represents one of these counters:
 *  - without date: total number of interactions, only accepted from the origin instance of the video
 *  - with `startTime` and `endTime`: interactions of this period, not already sent by the actor in another activity
 *  - with `expires`: people currently watching the video
 */
export interface InteractionCounterObject {
  type: 'InteractionCounter'
  interactionType: 'WatchAction' | 'DownloadAction'
  userInteractionCount: number

  startTime?: string
  endTime?: string

  expires?: string
}
