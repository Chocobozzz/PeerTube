import { createHash } from 'crypto'
import { constants } from 'fs'
import { ensureDir, remove } from 'fs-extra/esm'
import { copyFile, readdir, readFile, rename, stat, utimes, writeFile } from 'fs/promises'
import { join } from 'path'
import { ConfigManager, downloadFile, logger } from '../../../shared/index.js'

// Default size cap, overridable with sourceCache.maxBytes in the runner config.toml
// The runner downloads the same source video for every job of that video (HLS, web video, transcription...).
// A cached copy is only reused when the server answers 304 to its ETag: access is still checked on every job.
const SOURCE_CACHE_MAX_BYTES = 50 * 1024 * 1024 * 1024

// Jobs of the same file run one download at a time: the others wait, then hit the cache
const inFlightByKey = new Map<string, Promise<unknown>>()

export async function downloadSourceFile (options: {
  url: string
  destination: string
  jobToken: string
  runnerToken: string
}) {
  const { url, destination, jobToken, runnerToken } = options

  const key = buildCacheKey(url)

  return serializeByKey(key, async () => {
    const cached = await readEntry(key)

    const result = await downloadFile({ url, destination, jobToken, runnerToken, ifNoneMatch: cached?.etag })

    if (result.notModified) {
      if (!cached) throw new Error(`Server answered 304 for ${url} without a cached copy`)

      logger.info(`Reusing cached source file for ${url}`)

      await copyFile(cached.filePath, destination, constants.COPYFILE_FICLONE)
      await utimes(cached.filePath, new Date(), new Date())

      return
    }

    // Without an ETag the file cannot be validated later: do not cache it.
    // Caching is best effort: a failure here must not fail the job
    if (result.etag) {
      await writeEntry(key, { etag: result.etag, sourcePath: destination })
        .catch(err => logger.error({ err }, `Cannot cache source file ${url}`))
    }
  })
}

// ---------------------------------------------------------------------------

// The job UUID is not part of the key: every job of the video gets the same file
function buildCacheKey (url: string) {
  const { origin, pathname } = new URL(url)

  const resource = pathname.replace(/^\/api\/v1\/runners\/jobs\/[^/]+\/files\//, '')

  return createHash('sha256').update(origin + '/' + resource).digest('hex')
}

async function readEntry (key: string) {
  const dir = ConfigManager.Instance.getSourceCacheDirectory()

  try {
    const { etag } = JSON.parse(await readFile(join(dir, key + '.json'), 'utf-8'))
    await stat(join(dir, key + '.bin'))

    return { etag: etag as string, filePath: join(dir, key + '.bin') }
  } catch {
    return undefined
  }
}

async function writeEntry (key: string, options: { etag: string, sourcePath: string }) {
  const { etag, sourcePath } = options

  const dir = ConfigManager.Instance.getSourceCacheDirectory()
  await ensureDir(dir)

  // Write the data before its ETag: a crash in between only drops the entry
  const partPath = join(dir, key + '.part')
  await copyFile(sourcePath, partPath, constants.COPYFILE_FICLONE)
  await rename(partPath, join(dir, key + '.bin'))

  await writeFile(join(dir, key + '.json'), JSON.stringify({ etag }))

  await evictIfNeeded()
}

// Least recently used first. Entries of running downloads are kept, and jobs already hold their own copy
async function evictIfNeeded () {
  const dir = ConfigManager.Instance.getSourceCacheDirectory()

  const entries: { key: string, size: number, mtimeMs: number }[] = []

  for (const name of await readdir(dir)) {
    if (!name.endsWith('.bin')) continue

    const key = name.slice(0, -'.bin'.length)
    if (inFlightByKey.has(key)) continue

    const stats = await stat(join(dir, name)).catch(() => undefined)
    if (!stats) continue

    entries.push({ key, size: stats.size, mtimeMs: stats.mtimeMs })
  }

  const maxBytes = ConfigManager.Instance.getConfig().sourceCache?.maxBytes ?? SOURCE_CACHE_MAX_BYTES

  let total = entries.reduce((sum, entry) => sum + entry.size, 0)

  for (const entry of entries.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
    if (total <= maxBytes) break

    await Promise.all([
      remove(join(dir, entry.key + '.bin')),
      remove(join(dir, entry.key + '.json'))
    ])

    total -= entry.size
  }
}

function serializeByKey <T> (key: string, fn: () => Promise<T>): Promise<T> {
  const previous = inFlightByKey.get(key) ?? Promise.resolve()

  const current = previous.catch(() => undefined).then(fn)
  inFlightByKey.set(key, current)

  return current.finally(() => {
    if (inFlightByKey.get(key) === current) inFlightByKey.delete(key)
  })
}
