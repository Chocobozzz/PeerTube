import { arrayify } from '@peertube/peertube-core-utils'
import { ActivityPubActor, ActivityPubActorType, APObjectId } from '@peertube/peertube-models'
import { retryTransactionWrapper } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { ACTIVITY_PUB } from '@server/initializers/constants.js'
import { JobQueue } from '@server/lib/job-queue/index.js'
import { ActorLoadByUrlType, loadActorByUrl } from '@server/lib/model-loaders/index.js'
import {
  MActor,
  MActorAccountChannelId,
  MActorAccountChannelIdActor,
  MActorAccountId,
  MActorFullActor
} from '@server/types/models/index.js'
import { fetchAPObjectIfNeeded, getAPId } from '../activity.js'
import { runWithAPObjectLock } from '../ap-object-lock.js'
import { checkUrlsSameHost } from '../url.js'
import { isAccountOrChannelTypeChanged, refreshActorIfNeeded, refreshActorOfOtherType } from './refresh.js'
import { ActorTypeConflictError, APActorCreator, fetchRemoteActor } from './shared/index.js'

const logger = createLogger()

// FIXME: use an object for params
function getOrCreateAPActor (
  activityActor: string | ActivityPubActor,
  fetchType: 'all',
  recurseIfNeeded?: boolean,
  updateCollections?: boolean
): Promise<MActorFullActor>

function getOrCreateAPActor (
  activityActor: string | ActivityPubActor,
  fetchType?: 'association-ids',
  recurseIfNeeded?: boolean,
  updateCollections?: boolean
): Promise<MActorAccountChannelId>

function getOrCreateAPActor (
  activityActor: string | ActivityPubActor,
  fetchType: ActorLoadByUrlType = 'association-ids',
  recurseIfNeeded = true,
  updateCollections = false
): Promise<MActorFullActor | MActorAccountChannelId> {
  return getOrCreateAPActorInternal({
    activityActor,
    fetchType,
    recurseIfNeeded,
    updateCollections,
    idRedirected: false,
    otherTypeRetried: false
  })
}

async function getOrCreateAPActorInternal (options: {
  activityActor: string | ActivityPubActor
  fetchType: ActorLoadByUrlType
  recurseIfNeeded: boolean
  updateCollections: boolean
  idRedirected: boolean

  // Retried once after the deletion of a known actor of the other kind (account <-> channel)
  otherTypeRetried: boolean
}): Promise<MActorFullActor | MActorAccountChannelId> {
  const { activityActor, fetchType, recurseIfNeeded, updateCollections, idRedirected, otherTypeRetried } = options

  const actorUrl = getAPId(activityActor)
  let actor = await loadActorByUrl(actorUrl, fetchType)

  let created = false
  let accountPlaylistsUrl: string

  // We don't have this actor in our database, fetch it on remote
  if (!actor) {
    const { actorObject } = await fetchRemoteActor(actorUrl)
    if (actorObject === undefined) throw new Error(`Cannot fetch remote actor ${actorUrl}`)

    // actorUrl is just an alias/redirection, so process object id instead
    if (actorObject.id !== actorUrl) {
      if (idRedirected) throw new Error(`Too many id redirections when fetching remote actor ${actorUrl}`)

      return getOrCreateAPActorInternal({ ...options, activityActor: actorObject, fetchType: 'all', idRedirected: true })
    }

    try {
      await runWithAPObjectLock(actorUrl, async () => {
        // Created by another activity while we were fetching the actor or waiting for the lock
        actor = await loadActorByUrl(actorUrl, fetchType)
        if (actor) return

        // Create the attributed to actor
        // In PeerTube a video channel is owned by an account
        let ownerActor: MActorFullActor
        if (recurseIfNeeded === true && actorObject.type === 'Group') {
          ownerActor = await getOrCreateAPOwner(actorObject, actorUrl)
        }

        const creator = new APActorCreator(actorObject, ownerActor)
        actor = await retryTransactionWrapper(() => creator.create(), { retryUniqueConstraintViolation: true })
        created = true
        accountPlaylistsUrl = actorObject.playlists
      })
    } catch (err) {
      if (err instanceof ActorTypeConflictError && !otherTypeRetried) {
        const { deleted, refreshed } = await refreshActorOfOtherType(err.existingActorUrl)

        // The refresh may have deleted the conflicting actor, or updated its name/URL so it does not conflict anymore
        if (deleted || refreshed) {
          logger.info(`Retrying to create actor ${actorUrl} after the refresh of conflicting actor ${err.existingActorUrl}`)

          return getOrCreateAPActorInternal({ ...options, otherTypeRetried: true })
        }
      }

      throw err
    }
  }

  const { actor: actorRefreshed, refreshed, otherTypeObject } = await refreshActorIfNeeded({ actor })

  if (!actorRefreshed) {
    // The refresh deleted the actor because its URL now serves an actor of the other type: create the new one
    if (otherTypeObject && !otherTypeRetried) {
      return getOrCreateAPActorInternal({ ...options, otherTypeRetried: true })
    }

    throw new Error(`Actor ${actor.url} does not exist anymore.`)
  }

  // After the refresh, that may have reloaded the actor
  if (actorRefreshed.Account) (actorRefreshed as MActorAccountChannelIdActor).Account.Actor = actorRefreshed
  if (actorRefreshed.VideoChannel) (actorRefreshed as MActorAccountChannelIdActor).VideoChannel.Actor = actorRefreshed

  await scheduleOutboxFetchIfNeeded(actor, created, refreshed, updateCollections)
  await schedulePlaylistFetchIfNeeded(actor, created, accountPlaylistsUrl)

  return actorRefreshed
}

async function getOrCreateAPOwner (actorObject: ActivityPubActor, actorId: string) {
  const accountAttributedTo = await findOwnerUrl({ rootUrl: actorId, attributedTo: actorObject.attributedTo, type: 'Person' })
  if (!accountAttributedTo) {
    throw new Error(`Cannot find account attributed to video channel ${actorId}`)
  }

  try {
    // Don't recurse another time
    const recurseIfNeeded = false
    return await getOrCreateAPActor(accountAttributedTo, 'all', recurseIfNeeded)
  } catch (err) {
    logger.error(`Cannot get or create account attributed to video channel ${actorId}`, { err })

    throw err
  }
}

async function findOwnerUrl (options: {
  rootUrl: string
  attributedTo: APObjectId[] | APObjectId
  audience?: string
  type: 'Person' | 'Group'
}) {
  const { rootUrl, attributedTo, audience, type } = options

  // Candidate URL -> true if the object references it as an actor of the expected type
  const candidates = new Map<string, boolean>()
  let candidatesCount = 0

  const addCandidate = (object: APObjectId, referencedAsType: boolean) => {
    if (!object) return

    candidatesCount++

    // Fetch actors owned by the root URL host
    const url = getAPId(object)
    if (!isOnSameHost(url, rootUrl)) return

    candidates.set(url, candidates.get(url) === true || referencedAsType)
  }

  // Priority to audience (fep-1b12), that references the group
  addCandidate(audience, type === 'Group')

  for (const object of arrayify(attributedTo)) {
    addCandidate(object, isAttributedToOfType(object, type))
  }

  const actorUrlsToCheck = Array.from(candidates.entries()).slice(0, ACTIVITY_PUB.MAX_OWNER_CANDIDATES)

  if (actorUrlsToCheck.length !== candidatesCount) {
    logger.debug(`Ignoring some attributed to actors of ${rootUrl}`, { audience, attributedTo, actorUrlsToCheck })
  }

  const knownActorUrlsOfOtherType: string[] = []

  for (const [ actorToCheck, referencedAsType ] of actorUrlsToCheck) {
    const knownActor = await loadActorByUrl(actorToCheck, 'association-ids')
    if (knownActor) {
      if (knownActor.type === type) return knownActor.url

      if (referencedAsType && knownActor.url !== rootUrl && isAccountOrChannelTypeChanged(knownActor.type, type)) {
        knownActorUrlsOfOtherType.push(knownActor.url)
      }

      continue
    }

    const actorObject = await fetchAPObjectIfNeeded<ActivityPubActor>(actorToCheck)

    if (!actorObject) {
      logger.warn(`Unknown attributed to actor ${actorToCheck} for owner ${rootUrl}`)
      continue
    }

    if (checkUrlsSameHost(actorObject.id, rootUrl) !== true) {
      logger.warn(`Account attributed to ${actorObject.id} does not have the same host than owner actor url ${rootUrl}`)
      continue
    }

    if (actorObject.type === type) return actorObject.id
  }

  for (const knownActorUrl of knownActorUrlsOfOtherType) {
    const { otherTypeObject } = await refreshActorOfOtherType(knownActorUrl)

    if (otherTypeObject && !isAccountOrChannelTypeChanged(otherTypeObject.type, type)) return otherTypeObject.id
  }

  return undefined
}

function isAttributedToOfType (object: APObjectId, type: 'Person' | 'Group') {
  const objectType = typeof object === 'object'
    ? (object as { type?: unknown }).type
    : undefined

  // Without explicit type, an attributed to actor is the author of the object: an account
  if (typeof objectType !== 'string') return type === 'Person'

  return !isAccountOrChannelTypeChanged(objectType as ActivityPubActorType, type)
}

function isOnSameHost (url: string, rootUrl: string) {
  if (typeof url !== 'string') return false

  try {
    return checkUrlsSameHost(url, rootUrl)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------

export {
  findOwnerUrl,
  getOrCreateAPActor,
  getOrCreateAPOwner
}

// ---------------------------------------------------------------------------

async function scheduleOutboxFetchIfNeeded (actor: MActor, created: boolean, refreshed: boolean, updateCollections: boolean) {
  if ((created === true || refreshed === true) && updateCollections === true) {
    const payload = { uri: actor.outboxUrl, type: 'activity' as 'activity' }
    await JobQueue.Instance.createJob({ type: 'activitypub-http-fetcher', payload })
  }
}

async function schedulePlaylistFetchIfNeeded (actor: MActorAccountId, created: boolean, accountPlaylistsUrl: string) {
  // We created a new account: fetch the playlists
  if (created === true && actor.Account && accountPlaylistsUrl) {
    const payload = { uri: accountPlaylistsUrl, type: 'account-playlists' as 'account-playlists', accountId: actor.Account.id }
    await JobQueue.Instance.createJob({ type: 'activitypub-http-fetcher', payload })
  }
}
