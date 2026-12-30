import { exists } from '../../helpers/custom-validators/misc.js'
import { addToSet, deleteFromSet, getAndDeleteValue, getSet, increment, StatKind } from './redis-client.js'

export function incrementVideoStatCounter (kind: StatKind, videoId: number, by = 1) {
  const { videoKey, setKey } = generateVideoStatCounterKeys({ kind, videoId })

  return Promise.all([
    // Before adding the video to the set, see getAndDeleteVideoStatCounters()
    increment(videoKey, by),
    addToSet(setKey, videoId.toString())
  ])
}

export async function listVideosStatCounters (hour: number) {
  const { setKey } = generateVideoStatCounterKeys({ hour })

  const stringIds = await getSet(setKey)
  return stringIds.map(s => parseInt(s, 10))
}

// Interactions added at the same time are not lost: they are returned here, or by the next call
export async function getAndDeleteVideoStatCounters (videoId: number, hour: number) {
  const { setKey, videoKey: viewsKey } = generateVideoStatCounterKeys({ kind: 'views', videoId, hour })
  const { videoKey: downloadsKey } = generateVideoStatCounterKeys({ kind: 'downloads', videoId, hour })

  await deleteFromSet(setKey, videoId.toString())

  const [ views, downloads ] = await Promise.all([ getAndDeleteValue(viewsKey), getAndDeleteValue(downloadsKey) ])

  return { views: parseInt(views ?? '0', 10), downloads: parseInt(downloads ?? '0', 10) }
}

// ---------------------------------------------------------------------------

function generateVideoStatCounterKeys (options: { hour: number }): { setKey: string }
function generateVideoStatCounterKeys (options: { videoId: number, hour?: number, kind: StatKind }): { setKey: string, videoKey: string }
function generateVideoStatCounterKeys (options: { kind?: StatKind, videoId?: number, hour?: number }) {
  const hour = exists(options.hour)
    ? options.hour
    : new Date().getHours()

  if (!options.kind || !options.videoId) {
    return { setKey: `videos-stats-h${hour}` }
  }

  return { setKey: `videos-stats-h${hour}`, videoKey: `video-${options.kind}-${options.videoId}-h${hour}` }
}
