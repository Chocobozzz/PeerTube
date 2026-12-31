import { FileStorage, FileStorageType } from '@peertube/peertube-models'
import { createReadStream } from 'fs'
import { basename } from 'path'
import { Readable } from 'stream'
import { CommonObjectStorageType, getObjectStorageFileConfig } from './config.js'
import { getObjectStorageContentType } from './content-type.js'
import { generateCommonFileObjectStorageKey } from './keys.js'
import { makeAvailableInTmp } from './make-available.js'
import {
  BucketInfo,
  copyObject,
  createObjectReadStream,
  isNotImplementedError,
  isObjectNotFoundError,
  objectStorageLogger as logger,
  makeAvailable,
  objectExists,
  removeObject,
  storeObject,
  updateObjectACL
} from './shared/index.js'
import { buildObjectStoragePublicFileUrl } from './urls.js'

// Common helpers for object storage entities (avatars, thumbnails, storyboards, etc.) that use a flat filename as their object storage key

export type LocalCommonFile = {
  filename: string
  storage: FileStorageType

  isLocal(): boolean
  getFSPath(): string
}

export function storeCommonFile (
  type: CommonObjectStorageType,
  inputPath: string,
  filename: string,
  options: { isPrivate?: boolean } = {}
) {
  // Avatars, thumbnails, storyboards, torrents and uploads are always public, including for private videos
  const { isPrivate = false } = options

  return storeObject({
    inputPath,
    objectStorageKey: generateCommonFileObjectStorageKey(type, filename),
    bucketInfo: getObjectStorageFileConfig(type),

    isPrivate,

    contentType: getObjectStorageContentType(filename),

    // Force a download instead of inline rendering to prevent XSS if the svg is opened directly
    // The object storage provider serves the file directly, so we can't set this header at request time
    contentDisposition: type === 'uploads' && filename.endsWith('.svg')
      ? 'attachment'
      : undefined
  })
}

export async function copyObjectToCommonFile (options: {
  sourceKey: string
  sourceBucketInfo: BucketInfo
  sourceSize?: number

  type: CommonObjectStorageType
  filename: string
  isPrivate: boolean
}) {
  const { type, filename, ...rest } = options

  return copyObjectOrFallback({
    ...rest,

    destinationKey: generateCommonFileObjectStorageKey(type, filename),
    destinationBucketInfo: getObjectStorageFileConfig(type)
  })
}

// Source -> destination buckets that don't support server side copy between them
const unsupportedCopyBuckets = new Set<string>()

// Copy object directly in object storage, and fallbacks to download -> reupload if not supported
export async function copyObjectOrFallback (options: {
  sourceKey: string
  sourceBucketInfo: BucketInfo
  sourceSize?: number

  destinationKey: string
  destinationBucketInfo: BucketInfo
  isPrivate: boolean
}) {
  const { sourceKey, sourceBucketInfo, sourceSize, destinationKey, destinationBucketInfo, isPrivate } = options

  const filename = basename(destinationKey)
  const contentType = getObjectStorageContentType(filename)
  const bucketsKey = buildCopyBucketsKey(sourceBucketInfo, destinationBucketInfo)

  if (!unsupportedCopyBuckets.has(bucketsKey)) {
    try {
      await copyObject({
        sourceKey,
        sourceBucketInfo,
        sourceSize,
        destinationKey,
        destinationBucketInfo,
        isPrivate,
        contentType
      })

      return
    } catch (err) {
      if (!await isServerSideCopyUnsupportedError({ err, sourceKey, sourceBucketInfo, destinationBucketInfo })) throw err

      unsupportedCopyBuckets.add(bucketsKey)

      logger.warn(
        'Server side copy of object %s from bucket %s to bucket %s is not supported, fallback to a download and an upload',
        sourceKey,
        sourceBucketInfo.BUCKET_NAME,
        destinationBucketInfo.BUCKET_NAME,
        { err }
      )
    }
  }

  await makeAvailableInTmp({
    key: sourceKey,
    bucketInfo: sourceBucketInfo,
    filename,
    cb: inputPath => storeObject({ inputPath, objectStorageKey: destinationKey, bucketInfo: destinationBucketInfo, isPrivate, contentType })
  })
}

// Some providers don't implement server side copy (501 Not Implemented)
// Others only support it within the same bucket, and answer 404 NoSuchKey for a copy between buckets (Hetzner)
async function isServerSideCopyUnsupportedError (options: {
  err: any
  sourceKey: string
  sourceBucketInfo: BucketInfo
  destinationBucketInfo: BucketInfo
}) {
  const { err, sourceKey, sourceBucketInfo, destinationBucketInfo } = options

  if (isNotImplementedError(err)) return true
  if (sourceBucketInfo.BUCKET_NAME === destinationBucketInfo.BUCKET_NAME) return false
  if (!isObjectNotFoundError(err)) return false

  // Unless the source object really is missing
  return objectExists({ key: sourceKey, bucketInfo: sourceBucketInfo })
}

function buildCopyBucketsKey (sourceBucketInfo: BucketInfo, destinationBucketInfo: BucketInfo) {
  return sourceBucketInfo.BUCKET_NAME + '/' + destinationBucketInfo.BUCKET_NAME
}

export function removeCommonFileObjectStorage (type: CommonObjectStorageType, filename: string) {
  return removeObject(generateCommonFileObjectStorageKey(type, filename), getObjectStorageFileConfig(type))
}

export function updateCommonFileACL (type: CommonObjectStorageType, filename: string, isPrivate: boolean) {
  return updateObjectACL({
    objectStorageKey: generateCommonFileObjectStorageKey(type, filename),
    bucketInfo: getObjectStorageFileConfig(type),
    isPrivate
  })
}

export function makeCommonFileAvailable<T> (type: CommonObjectStorageType, filename: string, cb: (path: string) => Promise<T>) {
  return makeAvailableInTmp({
    key: generateCommonFileObjectStorageKey(type, filename),
    bucketInfo: getObjectStorageFileConfig(type),
    filename,
    cb
  })
}

export function makeCommonFileAvailableIn (
  type: CommonObjectStorageType,
  filename: string,
  destination: string,
  options: { signal?: AbortSignal } = {}
) {
  return makeAvailable({
    key: generateCommonFileObjectStorageKey(type, filename),
    destination,
    bucketInfo: getObjectStorageFileConfig(type),
    signal: options.signal
  })
}

// Full S3 response + stream: needed by callers that proxy HTTP range requests (web videos, captions, original files)
export function getCommonFileReadStreamWithRes (type: CommonObjectStorageType, filename: string, rangeHeader: string) {
  return createObjectReadStream({
    key: generateCommonFileObjectStorageKey(type, filename),
    bucketInfo: getObjectStorageFileConfig(type),
    rangeHeader
  })
}

export async function getCommonFileReadStream (type: CommonObjectStorageType, filename: string) {
  const { stream } = await getCommonFileReadStreamWithRes(type, filename, undefined)

  return stream
}

export function buildCommonFileObjectStorageUrl (type: CommonObjectStorageType, filename: string) {
  return buildObjectStoragePublicFileUrl({
    bucket: getObjectStorageFileConfig(type),
    key: generateCommonFileObjectStorageKey(type, filename)
  })
}

// ---------------------------------------------------------------------------

// Build a read stream of a local file, wherever it is stored on filesystem or object storage
export function buildLocalCommonFileReadStream (type: CommonObjectStorageType, file: LocalCommonFile): Promise<Readable> {
  checkIsLocalOrThrow(type, file)

  if (file.storage === FileStorage.OBJECT_STORAGE) {
    return getCommonFileReadStream(type, file.filename)
  }

  return Promise.resolve(createReadStream(file.getFSPath()))
}

// Run `cb` on a physical path of a local file, downloading it from object storage if needed
export function withLocalCommonFile<T> (type: CommonObjectStorageType, file: LocalCommonFile, cb: (path: string) => Promise<T>) {
  checkIsLocalOrThrow(type, file)

  if (file.storage === FileStorage.OBJECT_STORAGE) {
    return makeCommonFileAvailable(type, file.filename, cb)
  }

  return cb(file.getFSPath())
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function checkIsLocalOrThrow (type: CommonObjectStorageType, file: LocalCommonFile) {
  if (!file.isLocal()) throw new Error(`Cannot read remote file ${file.filename} (${type})`)
}
