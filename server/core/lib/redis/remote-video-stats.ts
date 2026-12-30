import { sha256 } from '@peertube/peertube-node-utils'
import { REMOTE_DOWNLOADS, REMOTE_VIDEO_COUNTERS, REMOTE_VIEWS } from '../../initializers/constants.js'
import { getValue, incrementInWindow, setValue, setValueIfNotExists } from './redis-client.js'

// ---------------------------------------------------------------------------
// De-duplication of views/downloads
// ---------------------------------------------------------------------------

// Returns false if another process already counted this view
export function markRemoteViewAsProcessed (viewId: string) {
  return setValueIfNotExists('remote-view-' + sha256(viewId), '1', REMOTE_VIEWS.DEDUPLICATION_LIFETIME)
}

// Returns false if another process already counted this download
export function markRemoteDownloadAsProcessed (downloadId: string) {
  return setValueIfNotExists('remote-download-' + sha256(downloadId), '1', REMOTE_DOWNLOADS.DEDUPLICATION_LIFETIME)
}

// Returns how many downloads of this video the host reported in the current rate limit window
export function incrementRemoteDownloadsOfHost (options: {
  host: string
  videoId: number
  by?: number
}) {
  return incrementInWindow(`remote-downloads-${options.host}-${options.videoId}`, REMOTE_DOWNLOADS.RATE_LIMIT_LIFETIME, options.by)
}

// Returns how many grouped views of this video the host reported in the current rate limit window
export function incrementRemoteViewsOfHost (options: {
  host: string
  videoId: number
  by: number
}) {
  return incrementInWindow(`remote-views-${options.host}-${options.videoId}`, REMOTE_VIEWS.RATE_LIMIT_LIFETIME, options.by)
}

// ---------------------------------------------------------------------------
// Activities containing the counters of many videos
// ---------------------------------------------------------------------------

// Returns false if we already processed this activity
export function markRemoteVideoCountersAsProcessed (activityId: string) {
  return setValueIfNotExists('remote-video-counters-' + sha256(activityId), '1', REMOTE_VIDEO_COUNTERS.DEDUPLICATION_LIFETIME)
}

// Returns false if we already received more recent counters for this remote video
export async function markRemoteVideoCountersAsLast (options: {
  kind: 'totals' | 'viewers'
  videoId: number
  updated: Date
}) {
  const { kind, videoId, updated } = options

  const key = `remote-video-counters-updated-${kind}-${videoId}`
  const last = parseInt(await getValue(key), 10)

  if (!isNaN(last) && last > updated.getTime()) return false

  await setValue(key, updated.getTime() + '', REMOTE_VIDEO_COUNTERS.LAST_UPDATED_LIFETIME)

  return true
}
