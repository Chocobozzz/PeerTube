import { ActivityPubActor, ActivityPubActorType, HttpStatusCode } from '@peertube/peertube-models'
import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { CachePromiseFactory } from '@server/helpers/promise-cache.js'
import { PeerTubeRequestError } from '@server/helpers/requests.js'
import { ACTIVITY_PUB } from '@server/initializers/constants.js'
import { isUrlHostMutedByServer } from '@server/lib/blocklist.js'
import { JobQueue } from '@server/lib/job-queue/job-queue.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { MActorFull, MActorOutdated, MActorUrl } from '@server/types/models/index.js'
import { isAPObjectLockHeld, runWithAPObjectLock } from '../ap-object-lock.js'
import { checkUrlsSameHost } from '../url.js'
import { fetchRemoteActor } from './shared/index.js'
import { APActorUpdater } from './updater.js'
import { getUrlFromWebfinger } from './webfinger.js'

const logger = createLogger('ap', 'actor', 'refresh')

type RefreshResult<T> = Promise<{
  actor: T | MActorFull
  refreshed: boolean

  // Set when the actor was deleted because its URL now serves an actor of another type
  otherTypeObject?: ActivityPubActor

  // Set when the actor has been refreshed
  actorObject?: ActivityPubActor
}>

type RefreshOptions<T> = {
  actor: T
  refreshInterval?: number // default to ACTIVITY_PUB.ACTOR_REFRESH_INTERVAL
}

// ---------------------------------------------------------------------------

const promiseCache = new CachePromiseFactory(
  doRefresh,
  (options: RefreshOptions<MActorFull | MActorOutdated>) => {
    return options.actor.id + '-' + (options.refreshInterval ?? 'default')
  }
)

export function refreshActorIfNeeded<T extends MActorFull | MActorOutdated> (options: RefreshOptions<T>): RefreshResult<T> {
  const actorArg = options.actor
  if (!actorArg.isOutdated(options.refreshInterval)) return Promise.resolve({ actor: actorArg, refreshed: false })

  return promiseCache.run(options)
}

export async function refreshActorOfOtherType (actorUrl: string): Promise<{
  deleted: boolean
  refreshed: boolean
  otherTypeObject?: ActivityPubActor
}> {
  // Already being refreshed or created in this call chain (for example remote channels attributed to each other): don't recurse
  if (isAPObjectLockHeld(actorUrl)) {
    logger.info(`Skipping kind check of actor ${actorUrl} already processed in the current call chain.`)
    return { deleted: false, refreshed: false }
  }

  const actor = await ActorModel.loadByUrlAndPopulateAccountAndChannel(actorUrl)
  if (!actor) return { deleted: true, refreshed: false }
  if (!canDeleteStaleTypeActor(actor)) return { deleted: false, refreshed: false }

  const { actor: actorRefreshed, refreshed, otherTypeObject } = await refreshActorIfNeeded({
    actor,
    // Rate limited: the actor URL may be referenced by many objects
    refreshInterval: ACTIVITY_PUB.ACTOR_KIND_CONFLICT_REFRESH_INTERVAL
  })

  return { deleted: !actorRefreshed, refreshed, otherTypeObject }
}

export function isAccountOrChannelTypeChanged (oldType: ActivityPubActorType, newType: ActivityPubActorType) {
  return (oldType === 'Group') !== (newType === 'Group')
}

export function scheduleActorRefreshIfNeeded (actor: MActorOutdated & MActorUrl) {
  if (!actor.isOutdated()) return

  JobQueue.Instance.createJobAsync({
    type: 'activitypub-refresher',
    payload: { type: 'actor', url: actor.url },
    deduplicationId: `refresh-actor-${actor.url}`
  })
}

// ---------------------------------------------------------------------------

async function doRefresh<T extends MActorFull | MActorOutdated> (options: RefreshOptions<T>): RefreshResult<MActorFull> {
  const { actor: actorArg, refreshInterval } = options

  return logger.withContext([ actorArg.url ], () => {
    return runWithAPObjectLock(actorArg.url, () => refreshInLock(actorArg, refreshInterval))
  })
}

async function refreshInLock (actorArg: MActorFull | MActorOutdated, refreshInterval: number): RefreshResult<MActorFull> {
  // Refresh and fetch more attributes
  const actor = await ActorModel.loadAndPopulateAccountAndChannel(actorArg.id)
  if (!actor) return { actor: undefined, refreshed: false }
  if (!actor.isOutdated(refreshInterval)) return { actor, refreshed: false }

  if (await isUrlHostMutedByServer(actor.url)) {
    logger.debug('Not refreshing actor %s of a server muted by the instance.', actor.url)
    return { actor, refreshed: false }
  }

  logger.info('Refreshing actor %s.', actor.url)

  try {
    const actorObject = await fetchActorObjectForRefresh(actor)

    if (actorObject === undefined) {
      logger.info('Cannot fetch remote actor %s in refresh actor.', actor.url)
      return { actor, refreshed: false }
    }

    if (isAccountOrChannelTypeChanged(actor.type, actorObject.type)) {
      if (actorObject.id === actor.url && canDeleteStaleTypeActor(actor)) {
        await deleteStaleTypeActor(actor, actorObject)

        return { actor: undefined, refreshed: false, otherTypeObject: actorObject }
      }

      logger.info(`Cannot refresh ${actor.type} actor ${actor.url} with ${actorObject.type} object ${actorObject.id}.`)

      // Don't fetch the remote actor again on every activity
      await actor.setAsRefreshed()

      return { actor, refreshed: false }
    }

    const updater = new APActorUpdater(actorObject, actor)
    await updater.update()

    return { refreshed: true, actor, actorObject }
  } catch (err) {
    if (isNotFoundError(err)) {
      logger.info('Deleting actor %s because there is a 404/410 in refresh actor.', actor.url)

      await destroyActor(actor)

      return { actor: undefined, refreshed: false }
    }

    logger.info('Cannot refresh actor %s.', actor.url, { err })
    return { actor, refreshed: false }
  }
}

async function fetchActorObjectForRefresh (actor: MActorFull) {
  try {
    const { actorObject } = await fetchRemoteActor(actor.url)

    return actorObject
  } catch (err) {
    if (!isNotFoundError(err)) throw err

    const movedUrl = await getMovedActorUrl(actor)
    if (!movedUrl) throw err

    const { actorObject } = await fetchRemoteActor(movedUrl)

    if (!actorObject) {
      logger.info(`Cannot fetch actor ${movedUrl} resolved by webfinger of actor ${actor.url}.`)
      return undefined
    }

    // Webfinger may resolve the name to another actor (for example a channel that took the name of a deleted account)
    if (isAccountOrChannelTypeChanged(actor.type, actorObject.type)) {
      logger.info(`Webfinger of actor ${actor.url} resolved to ${movedUrl} of another type, considering the actor as deleted.`)
      throw err
    }

    logger.info(`Actor ${actor.url} moved to ${movedUrl}.`)

    return actorObject
  }
}

async function getMovedActorUrl (actor: MActorFull) {
  try {
    const url = await getUrlFromWebfinger(actor.preferredUsername + '@' + actor.getHost())

    if (url === actor.url || !checkUrlsSameHost(url, actor.url)) return undefined

    return url
  } catch (err) {
    logger.debug('Cannot get actor URL from webfinger.', { err })
    return undefined
  }
}

function isNotFoundError (err: any) {
  const statusCode = (err as PeerTubeRequestError).statusCode

  return statusCode === HttpStatusCode.NOT_FOUND_404 || statusCode === HttpStatusCode.GONE_410
}

function canDeleteStaleTypeActor (actor: MActorFull) {
  if (actor.isLocal()) return false

  // Deleting the instance actor would delete the follows with this instance
  if (actor.type === 'Application') return false

  return !!actor.Account || !!actor.VideoChannel
}

async function deleteStaleTypeActor (actor: MActorFull, actorObject: ActivityPubActor) {
  logger.info(`Deleting ${actor.type} actor ${actor.url} because its remote object is now a ${actorObject.type}.`)

  await destroyActor(actor)
}

function destroyActor (actor: MActorFull) {
  // In a transaction so the account destroy hooks update the video rate counters atomically with the cascade
  return actor.Account
    ? retryTransactionWrapper(() => runTransaction(t => actor.Account.destroy({ transaction: t })))
    : actor.VideoChannel.destroy()
}
