import { addToSet, deleteFromSet, getAndDeleteValue, getSet, increment, StatKind } from './redis-client.js'

export function incrementLocalVideoStatCounter (kind: StatKind, videoId: number, by = 1) {
  const { videoKey, setKey } = generateLocalVideoStatCounterKeys(kind, videoId)

  return Promise.all([
    // Before adding the video to the set, see getAndDeleteLocalVideoStatCounters()
    increment(videoKey, by),
    addToSet(setKey, videoId.toString())
  ])
}

export async function listLocalVideoIdsWithStatCounters () {
  const { setKey } = generateLocalVideoStatCounterKeys()

  return (await getSet(setKey)).map(s => parseInt(s, 10))
}

// Interactions added at the same time are not lost: they are returned here, or by the next call
export async function getAndDeleteLocalVideoStatCounters (videoId: number) {
  const { setKey, videoKey: viewsKey } = generateLocalVideoStatCounterKeys('views', videoId)
  const { videoKey: downloadsKey } = generateLocalVideoStatCounterKeys('downloads', videoId)

  await deleteFromSet(setKey, videoId.toString())

  const [ views, downloads ] = await Promise.all([ getAndDeleteValue(viewsKey), getAndDeleteValue(downloadsKey) ])

  return { views: parseInt(views ?? '0', 10), downloads: parseInt(downloads ?? '0', 10) }
}

// ---------------------------------------------------------------------------

function generateLocalVideoStatCounterKeys (type: StatKind, videoId: number): { setKey: string, videoKey: string }
function generateLocalVideoStatCounterKeys (): { setKey: string }
function generateLocalVideoStatCounterKeys (type?: StatKind, videoId?: number) {
  const setKey = `local-video-stats-buffer`
  if (!type || !videoId) return { setKey }

  const videoKey = `local-video-${type}-buffer-${videoId}`

  return { setKey, videoKey }
}
