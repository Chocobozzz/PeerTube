import { createLogger } from '@server/helpers/logger.js'
import { ACTIVITY_PUB, JOB_CONCURRENCY, WORKER_THREADS } from '@server/initializers/constants.js'
import { join } from 'path'
import { Piscina } from 'piscina'
import type buildDigest from './workers/build-digest.js'
import type checkJsonLDSignature from './workers/check-json-ld-signature.js'
import type createTorrentPromise from './workers/create-torrent.js'
import type httpBroadcast from './workers/http-broadcast.js'
import type httpUnicast from './workers/http-unicast.js'
import type signJsonLDObject from './workers/sign-json-ld-object.js'

const logger = createLogger()

// By default an idle worker blocks its event loop to wait for the next task
// HTTP workers keep sockets alive between tasks, so they need their event loop to detect the ones closed by remote servers
const HTTP_WORKER_ATOMICS = 'disabled'

// ---------------------------------------------------------------------------

let parallelHTTPBroadcastWorker: Piscina

export function parallelHTTPBroadcastFromWorker (options: Parameters<typeof httpBroadcast>[0]): Promise<ReturnType<typeof httpBroadcast>> {
  if (!parallelHTTPBroadcastWorker) {
    parallelHTTPBroadcastWorker = new Piscina({
      filename: new URL(join('workers', 'http-broadcast.js'), import.meta.url).href,
      // Keep it sync with job concurrency so the worker will accept all the requests sent by the job
      concurrentTasksPerWorker: JOB_CONCURRENCY['activitypub-http-broadcast-parallel'],
      atomics: HTTP_WORKER_ATOMICS,
      maxThreads: 1,
      minThreads: 1,
      idleTimeout: WORKER_THREADS.IDLE_TIMEOUT
    })

    parallelHTTPBroadcastWorker.on('error', err => logger.error('Error in parallel HTTP broadcast worker', { err }))
  }

  return parallelHTTPBroadcastWorker.run(options)
}

// ---------------------------------------------------------------------------

let sequentialHTTPBroadcastWorker: Piscina

export function sequentialHTTPBroadcastFromWorker (
  options: Parameters<typeof httpBroadcast>[0]
): Promise<ReturnType<typeof httpBroadcast>> {
  if (!sequentialHTTPBroadcastWorker) {
    sequentialHTTPBroadcastWorker = new Piscina({
      filename: new URL(join('workers', 'http-broadcast.js'), import.meta.url).href,
      // Keep it sync with job concurrency so the worker will accept all the requests sent by the job
      concurrentTasksPerWorker: JOB_CONCURRENCY['activitypub-http-broadcast'],
      atomics: HTTP_WORKER_ATOMICS,
      maxThreads: 1,
      minThreads: 1,
      idleTimeout: WORKER_THREADS.IDLE_TIMEOUT
    })

    sequentialHTTPBroadcastWorker.on('error', err => logger.error('Error in sequential HTTP broadcast image worker', { err }))
  }

  return sequentialHTTPBroadcastWorker.run(options)
}

// ---------------------------------------------------------------------------

let httpUnicastWorker: Piscina

export function httpUnicastFromWorker (
  options: Parameters<typeof httpUnicast>[0]
): Promise<ReturnType<typeof httpUnicast>> {
  if (!httpUnicastWorker) {
    httpUnicastWorker = new Piscina({
      filename: new URL(join('workers', 'http-unicast.js'), import.meta.url).href,
      // Keep it sync with job concurrency so the worker will accept all the requests sent by the parallelized jobs
      concurrentTasksPerWorker: JOB_CONCURRENCY['activitypub-http-unicast'],
      atomics: HTTP_WORKER_ATOMICS,
      maxThreads: 1,
      minThreads: 1,
      idleTimeout: WORKER_THREADS.IDLE_TIMEOUT
    })

    httpUnicastWorker.on('error', err => logger.error('Error in HTTP unicast worker', { err }))
  }

  return httpUnicastWorker.run(options)
}

// ---------------------------------------------------------------------------

let signJsonLDObjectWorker: Piscina

export function signJsonLDObjectFromWorker<T> (
  options: Parameters<typeof signJsonLDObject<T>>[0]
): ReturnType<typeof signJsonLDObject<T>> {
  if (!signJsonLDObjectWorker) {
    signJsonLDObjectWorker = new Piscina({
      filename: new URL(join('workers', 'sign-json-ld-object.js'), import.meta.url).href,
      concurrentTasksPerWorker: WORKER_THREADS.SIGN_JSON_LD_OBJECT.CONCURRENCY,
      maxThreads: WORKER_THREADS.SIGN_JSON_LD_OBJECT.MAX_THREADS,
      minThreads: 1,
      idleTimeout: WORKER_THREADS.IDLE_TIMEOUT
    })

    signJsonLDObjectWorker.on('error', err => logger.error('Error in sign JSONLD object worker', { err }))
  }

  return signJsonLDObjectWorker.run(options)
}

// ---------------------------------------------------------------------------

let checkJsonLDSignatureWorker: Piscina

export function checkJsonLDSignatureFromWorker (
  options: Parameters<typeof checkJsonLDSignature>[0]
): ReturnType<typeof checkJsonLDSignature> {
  if (!checkJsonLDSignatureWorker) {
    checkJsonLDSignatureWorker = new Piscina({
      filename: new URL(join('workers', 'check-json-ld-signature.js'), import.meta.url).href,
      concurrentTasksPerWorker: WORKER_THREADS.CHECK_JSON_LD_SIGNATURE.CONCURRENCY,
      maxThreads: WORKER_THREADS.CHECK_JSON_LD_SIGNATURE.MAX_THREADS,
      maxQueue: WORKER_THREADS.CHECK_JSON_LD_SIGNATURE.MAX_QUEUE,
      minThreads: 1,
      idleTimeout: WORKER_THREADS.IDLE_TIMEOUT,
      resourceLimits: {
        maxOldGenerationSizeMb: WORKER_THREADS.CHECK_JSON_LD_SIGNATURE.MAX_OLD_GENERATION_SIZE_MB
      }
    })

    checkJsonLDSignatureWorker.on('error', err => logger.error('Error in check JSONLD signature worker', { err }))
  }

  return checkJsonLDSignatureWorker.run(options, {
    signal: AbortSignal.timeout(ACTIVITY_PUB.CHECK_JSON_LD_SIGNATURE.WORKER_TIMEOUT)
  })
}

export function isWorkerQueueFullError (err: Error) {
  return err?.message === 'Task queue is at limit'
}

// ---------------------------------------------------------------------------

let buildDigestWorker: Piscina

export function buildDigestFromWorker (
  options: Parameters<typeof buildDigest>[0]
): Promise<ReturnType<typeof buildDigest>> {
  if (!buildDigestWorker) {
    buildDigestWorker = new Piscina({
      filename: new URL(join('workers', 'build-digest.js'), import.meta.url).href,
      // Keep it sync with job concurrency so the worker will accept all the requests sent by the parallelized jobs
      concurrentTasksPerWorker: WORKER_THREADS.BUILD_DIGEST.CONCURRENCY,
      maxThreads: WORKER_THREADS.BUILD_DIGEST.MAX_THREADS,
      minThreads: 1,
      idleTimeout: WORKER_THREADS.IDLE_TIMEOUT
    })

    buildDigestWorker.on('error', err => logger.error('Error in build digest worker', { err }))
  }

  return buildDigestWorker.run(options)
}

// ---------------------------------------------------------------------------

let createTorrentWorker: Piscina

export function createTorrentFromWorker (options: Parameters<typeof createTorrentPromise>[0]): Promise<Buffer> {
  if (!createTorrentWorker) {
    createTorrentWorker = new Piscina({
      filename: new URL(join('workers', 'create-torrent.js'), import.meta.url).href,
      concurrentTasksPerWorker: WORKER_THREADS.CREATE_TORRENT.CONCURRENCY,
      maxThreads: WORKER_THREADS.CREATE_TORRENT.MAX_THREADS,
      minThreads: 1,
      idleTimeout: WORKER_THREADS.IDLE_TIMEOUT
    })

    createTorrentWorker.on('error', err => logger.error('Error in create torrent worker', { err }))
  }

  return createTorrentWorker.run(options)
}

// ---------------------------------------------------------------------------

export function getWorkersStats () {
  return [
    {
      label: 'parallelHTTPBroadcastWorker',
      queueSize: parallelHTTPBroadcastWorker?.queueSize || 0,
      completed: parallelHTTPBroadcastWorker?.completed || 0
    },
    {
      label: 'sequentialHTTPBroadcastWorker',
      queueSize: sequentialHTTPBroadcastWorker?.queueSize || 0,
      completed: sequentialHTTPBroadcastWorker?.completed || 0
    },
    {
      label: 'httpUnicastWorker',
      queueSize: httpUnicastWorker?.queueSize || 0,
      completed: httpUnicastWorker?.completed || 0
    },
    {
      label: 'signJsonLDObjectWorker',
      queueSize: signJsonLDObjectWorker?.queueSize || 0,
      completed: signJsonLDObjectWorker?.completed || 0
    },
    {
      label: 'checkJsonLDSignatureWorker',
      queueSize: checkJsonLDSignatureWorker?.queueSize || 0,
      completed: checkJsonLDSignatureWorker?.completed || 0
    },
    {
      label: 'buildDigestWorker',
      queueSize: buildDigestWorker?.queueSize || 0,
      completed: buildDigestWorker?.completed || 0
    },
    {
      label: 'createTorrentWorker',
      queueSize: createTorrentWorker?.queueSize || 0,
      completed: createTorrentWorker?.completed || 0
    }
  ]
}
