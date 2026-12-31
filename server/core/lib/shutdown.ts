import { Server as HTTPServer } from 'node:http'
import { Socket } from 'node:net'
import { createLogger } from '../helpers/logger.js'
import { SHUTDOWN_TIMEOUTS } from '../initializers/constants.js'
import { sequelizeTypescript } from '../initializers/database.js'
import { InboxManager } from './activitypub/inbox-manager.js'
import { ActivityBatcher } from './activitypub/send/shared/activity-batcher.js'
import { VideoStatisticsSender } from './activitypub/send/video-statistics-sender.js'
import { closeDatabaseReadReplicas } from './database-replicas/database-replicas.js'
import { HorizontalScalabilityStorage } from './horizontal-scalability-storage.js'
import { JobQueue } from './job-queue/job-queue.js'
import { LiveManager } from './live/live-manager.js'
import { PeerTubeSocket } from './peertube-socket.js'
import { Redis } from './redis/index.js'
import { abortAllPendingRunnerJobCompletions } from './runners/runner-job-completions.js'
import { AbstractScheduler } from './schedulers/abstract-scheduler.js'
import { ProcessHeartbeatScheduler } from './schedulers/process-heartbeat-scheduler.js'

const logger = createLogger()

let shuttingDown = false
let registeredServer: HTTPServer

const openSockets = new Set<Socket>()

const pendingSteps = new Set<string>()

/**
 * A signal that has no listener keeps its default disposition, and the kernel never delivers such a signal to the init process
 * of a PID namespace. PeerTube is PID 1 in our docker image, so without an explicit listener SIGTERM is silently discarded and
 * the container is SIGKILLed after the runtime grace period. So always listen to the signals we want to handle.
 */
export function registerGracefulShutdown (server: HTTPServer) {
  registeredServer = server

  // server.closeAllConnections() does not destroy websocket sockets, so track every socket ourselves
  server.on('connection', (socket: Socket) => {
    openSockets.add(socket)
    socket.once('close', () => openSockets.delete(socket))
  })

  for (const signal of [ 'SIGINT', 'SIGTERM' ] as const) {
    process.on(signal, () => {
      if (shuttingDown === true) {
        logger.info(`Received a second ${signal} signal, exiting now.`)

        return process.exit(0)
      }

      shuttingDown = true
      logger.info(`Received ${signal}, gracefully shutting down PeerTube.`)

      shutdown(server)
        .catch(err => logger.error('Error in graceful shutdown.', { err }))
        .finally(() => process.exit(0))
    })
  }
}

// Stop the process like a signal does, but with an exit code telling the service manager it did not stop on request
export function shutdownAndExit (exitCode: number) {
  if (shuttingDown === true) return
  shuttingDown = true

  shutdown(registeredServer, exitCode)
    .catch(err => logger.error('Error in graceful shutdown.', { err }))
    .finally(() => process.exit(exitCode))
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function shutdown (server: HTTPServer, exitCode = 0) {
  const timeout = setTimeout(() => {
    logger.warn(
      'Graceful shutdown did not complete in %dms (still waiting for: %s), exiting now.',
      SHUTDOWN_TIMEOUTS.GLOBAL,
      [ ...pendingSteps ].join(', ')
    )

    process.exit(exitCode)
  }, SHUTDOWN_TIMEOUTS.GLOBAL)
  timeout.unref()

  AbstractScheduler.disableAll()
  LiveManager.Instance.stop()
  HorizontalScalabilityStorage.Instance.stop()

  // Before closing the HTTP server, that would otherwise wait for the socket.io websockets
  PeerTubeSocket.Instance.close()

  await Promise.all([
    runStep('HTTP server', () => closeHTTPServer(server)),

    runStep('process heartbeat', () => ProcessHeartbeatScheduler.Instance.unregister())
      .catch(err => logger.error('Cannot remove the process heartbeat.', { err })),

    // Active jobs are not awaited: a transcoding job can run for hours. They are retried when detected as stalled
    runStep('job queue workers', () => JobQueue.Instance.closeWorkers({ force: true }))
      .catch(err => logger.error('Cannot close job queue workers.', { err }))
  ])

  // After closing the HTTP server, so no new activity is received
  // Before closing the job queue, because processing activities creates jobs
  await runStep('inbox', () => InboxManager.drain(SHUTDOWN_TIMEOUTS.INBOX_DRAIN))
    .catch(err => logger.error('Cannot drain the inbox.', { err }))

  // Creates jobs too
  await runStep('batched activities', () => ActivityBatcher.Instance.flush())
    .catch(err => logger.error('Cannot send batched activities.', { err }))

  await runStep('video statistics', () => VideoStatisticsSender.Instance.flush())
    .catch(err => logger.error('Cannot send video statistics.', { err }))

  await runStep('job queues', () => JobQueue.Instance.closeQueues())
    .catch(err => logger.error('Cannot close job queues.', { err }))

  // After closing the HTTP server, so no new completion can start
  await runStep('runner job completions', () => abortAllPendingRunnerJobCompletions())

  const [ databaseClosed ] = await Promise.all([
    runStep('database', () => closeDatabase()),

    runStep('redis', () => Redis.Instance.quit())
      .catch(err => logger.error('Cannot close redis connection.', { err }))
  ])

  clearTimeout(timeout)

  if (databaseClosed) {
    logger.info('PeerTube gracefully shut down.')
  } else {
    logger.warn('PeerTube shut down without waiting for the database queries in progress.')
  }
}

async function runStep<T> (name: string, fn: () => Promise<T>) {
  pendingSteps.add(name)

  try {
    return await fn()
  } finally {
    pendingSteps.delete(name)
  }
}

function closeHTTPServer (server: HTTPServer) {
  return new Promise<void>(res => {
    server.close(err => {
      if (err) logger.error('Cannot close HTTP server.', { err })

      res()
    })

    // server.close() only stops accepting new connections: also close the idle keep alive ones
    server.closeIdleConnections()

    // And then destroy the remaining ones so a long running request cannot delay the shutdown
    // Including websockets: a client that does not answer the close frame keeps its socket open for 30 seconds
    setTimeout(() => {
      if (openSockets.size !== 0) logger.info('Destroying %d remaining HTTP connections.', openSockets.size)

      for (const socket of openSockets) {
        socket.destroy()
      }
    }, SHUTDOWN_TIMEOUTS.HTTP_CONNECTIONS).unref()
  })
}

// Closing the connection pool waits for the queries in progress, of the interrupted jobs or requests for example
// Returns false if we gave up waiting for them
async function closeDatabase () {
  let timer: NodeJS.Timeout

  const timeout = new Promise<'timeout'>(res => {
    timer = setTimeout(() => res('timeout'), SHUTDOWN_TIMEOUTS.DATABASE)
  })

  const close = Promise.all([
    sequelizeTypescript.close()
      .catch(err => logger.error('Cannot close database connection.', { err })),

    closeDatabaseReadReplicas()
      .catch(err => logger.error('Cannot close database read replica connections.', { err }))
  ])

  const result = await Promise.race([ close, timeout ])
  clearTimeout(timer)

  if (result === 'timeout') {
    logger.warn('Database connections are still in use after %dms, not waiting for them to close.', SHUTDOWN_TIMEOUTS.DATABASE)

    return false
  }

  return true
}
