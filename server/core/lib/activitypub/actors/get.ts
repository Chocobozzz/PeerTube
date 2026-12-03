import { arrayify } from '@peertube/peertube-core-utils'
import { ActivityPubActor, ActivityPubActorType, APObjectId } from '@peertube/peertube-models'
import { isChannelActor } from '@server/helpers/actors.js'
import { sanitizeAndCheckActorObject } from '@server/helpers/custom-validators/activitypub/actor.js'
import { retryTransactionWrapper } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { ACTIVITY_PUB } from '@server/initializers/constants.js'
import { JobQueue } from '@server/lib/job-queue/index.js'
import { ActorLoadByUrlType, loadActorByUrl } from '@server/lib/model-loaders/index.js'
import { VideoChannelModel } from '@server/models/video/video-channel.js'
import {
  MActor,
  MActorAccountChannelId,
  MActorAccountChannelIdActor,
  MActorFullActor,
  MChannelAccountId
} from '@server/types/models/index.js'
import { fetchAP, getAPId } from '../activity.js'
import { runWithAPObjectLock } from '../ap-object-lock.js'
import { checkUrlsSameHost } from '../url.js'
import { isAccountOrChannelTypeChanged, refreshActorIfNeeded, refreshActorOfOtherType } from './refresh.js'
import { ActorTypeConflictError, APActorCreator, fetchRemoteActor } from './shared/index.js'

const logger = createLogger()

type FetchActorPlaylists =
  | 'never'
  | 'if-created'
  | 'if-created-or-refreshed'
  // Even if the actor already exists and is up to date
  | 'always'

type GetOrCreateAPActorOptions = {
  // Create the owner account of a channel (default to true)
  recurseIfNeeded?: boolean

  // Crawl the actor outbox if the actor has been created or refreshed (default to false)
  updateCollections?: boolean

  // When to crawl the actor playlists
  // Default to 'if-created' for channels, 'never' for accounts
  fetchPlaylists?: FetchActorPlaylists

  // Actor object already fetched from its id, so we don't fetch it again
  fetchedActorObject?: ActivityPubActor
}

function getOrCreateAPActor (
  activityActor: string | ActivityPubActor,
  fetchType: 'all',
  options?: GetOrCreateAPActorOptions
): Promise<MActorFullActor>

function getOrCreateAPActor (
  activityActor: string | ActivityPubActor,
  fetchType?: 'association-ids',
  options?: GetOrCreateAPActorOptions
): Promise<MActorAccountChannelId>

function getOrCreateAPActor (
  activityActor: string | ActivityPubActor,
  fetchType: ActorLoadByUrlType = 'association-ids',
  options: GetOrCreateAPActorOptions = {}
): Promise<MActorFullActor | MActorAccountChannelId> {
  return getOrCreateAPActorInternal({
    activityActor,
    fetchType,
    recurseIfNeeded: options.recurseIfNeeded ?? true,
    updateCollections: options.updateCollections ?? false,
    fetchPlaylists: options.fetchPlaylists,
    fetchedActorObject: options.fetchedActorObject,
    idRedirected: false,
    otherTypeRetried: false
  })
}

async function getOrCreateAPActorInternal (options: {
  activityActor: string | ActivityPubActor
  fetchType: ActorLoadByUrlType
  recurseIfNeeded: boolean
  updateCollections: boolean
  fetchPlaylists: FetchActorPlaylists | undefined
  fetchedActorObject: ActivityPubActor | undefined
  idRedirected: boolean

  // Retried once after the deletion of a known actor of the other kind (account <-> channel)
  otherTypeRetried: boolean
}): Promise<MActorFullActor | MActorAccountChannelId> {
  const {
    activityActor,
    fetchType,
    recurseIfNeeded,
    updateCollections,
    fetchPlaylists,
    fetchedActorObject,
    idRedirected,
    otherTypeRetried
  } = options

  const actorUrl = getAPId(activityActor)
  let actor = await loadActorByUrl(actorUrl, fetchType)

  let created = false
  let playlistsToFetch: { url: string, accountId: number }

  // We don't have this actor in our database, fetch it on remote
  if (!actor) {
    const { actorObject } = isFetchedActorObjectUsable(fetchedActorObject, actorUrl)
      ? { actorObject: fetchedActorObject }
      : await fetchRemoteActor(actorUrl)

    if (actorObject === undefined) throw new Error(`Cannot fetch remote actor ${actorUrl}`)

    // actorUrl is just an alias/redirection, so process object id instead
    if (actorObject.id !== actorUrl) {
      if (idRedirected) throw new Error(`Too many id redirections when fetching remote actor ${actorUrl}`)

      return getOrCreateAPActorInternal({
        ...options,
        activityActor: actorObject,
        fetchType: 'all',
        fetchedActorObject: undefined,
        idRedirected: true
      })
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
        const createdActor = await retryTransactionWrapper(() => creator.create(), { retryUniqueConstraintViolation: true })
        actor = createdActor
        created = true

        const fetchPlaylistsMode = fetchPlaylists ?? (isChannelActor(actorObject.type) ? 'if-created' : 'never')

        if (actorObject.playlists && fetchPlaylistsMode !== 'never') {
          playlistsToFetch = {
            url: actorObject.playlists,
            // Channel playlists are owned by the channel account
            accountId: createdActor.Account?.id ?? createdActor.VideoChannel?.accountId
          }
        }
      })
    } catch (err) {
      if (err instanceof ActorTypeConflictError && !otherTypeRetried) {
        const { deleted, refreshed } = await refreshActorOfOtherType(err.existingActorUrl)

        // The refresh may have deleted the conflicting actor, or updated its name/URL so it does not conflict anymore
        if (deleted || refreshed) {
          logger.info(`Retrying to create actor ${actorUrl} after the refresh of conflicting actor ${err.existingActorUrl}`)

          return getOrCreateAPActorInternal({ ...options, fetchedActorObject: undefined, otherTypeRetried: true })
        }
      }

      throw err
    }
  }

  const { actor: actorRefreshed, refreshed, otherTypeObject, actorObject: refreshedActorObject } = await refreshActorIfNeeded({ actor })

  if (!actorRefreshed) {
    // The refresh deleted the actor because its URL now serves an actor of the other type: create the new one
    if (otherTypeObject && !otherTypeRetried) {
      return getOrCreateAPActorInternal({ ...options, fetchedActorObject: undefined, otherTypeRetried: true })
    }

    throw new Error(`Actor ${actor.url} does not exist anymore.`)
  }

  // After the refresh, that may have reloaded the actor
  if (actorRefreshed.Account) (actorRefreshed as MActorAccountChannelIdActor).Account.Actor = actorRefreshed
  if (actorRefreshed.VideoChannel) (actorRefreshed as MActorAccountChannelIdActor).VideoChannel.Actor = actorRefreshed

  // The actor was already known, but it may have been created without crawling its playlists
  if (!created && (fetchPlaylists === 'always' || (fetchPlaylists === 'if-created-or-refreshed' && refreshed))) {
    playlistsToFetch = await buildPlaylistsToFetchOfExistingActor(actorRefreshed, refreshedActorObject)
  }

  await scheduleOutboxFetchIfNeeded(actor, created, refreshed, updateCollections)
  await schedulePlaylistFetchIfNeeded(playlistsToFetch)

  return actorRefreshed
}

async function getOrCreateAPOwner (actorObject: ActivityPubActor, actorId: string) {
  const owner = await findOwner({ rootUrl: actorId, attributedTo: actorObject.attributedTo, type: 'Person' })
  if (!owner) {
    throw new Error(`Cannot find account attributed to video channel ${actorId}`)
  }

  try {
    // Don't recurse another time
    return await getOrCreateAPActor(owner.url, 'all', { recurseIfNeeded: false, fetchedActorObject: owner.actorObject })
  } catch (err) {
    logger.error(`Cannot get or create account attributed to video channel ${actorId}`, { err })

    throw err
  }
}

// Returns the owner URL, and its AP object if we fetched it so the caller doesn't fetch it again
async function findOwner (options: {
  rootUrl: string
  attributedTo: APObjectId[] | APObjectId
  audience?: string
  type: 'Person' | 'Group'
}): Promise<{ url: string, actorObject?: ActivityPubActor }> {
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
      if (knownActor.type === type) return { url: knownActor.url }

      if (referencedAsType && knownActor.url !== rootUrl && isAccountOrChannelTypeChanged(knownActor.type, type)) {
        knownActorUrlsOfOtherType.push(knownActor.url)
      }

      continue
    }

    // Always fetch candidates from their URL: embedded attributed to objects are not trusted
    const { body: actorObject } = await fetchAP<ActivityPubActor>(actorToCheck)

    if (!actorObject) {
      logger.warn(`Unknown attributed to actor ${actorToCheck} for owner ${rootUrl}`)
      continue
    }

    if (checkUrlsSameHost(actorObject.id, rootUrl) !== true) {
      logger.warn(`Account attributed to ${actorObject.id} does not have the same host than owner actor url ${rootUrl}`)
      continue
    }

    if (actorObject.type === type) {
      return {
        url: actorObject.id,

        // Only reuse the object if it was fetched from its id
        actorObject: actorObject.id === actorToCheck
          ? actorObject
          : undefined
      }
    }
  }

  for (const knownActorUrl of knownActorUrlsOfOtherType) {
    const { otherTypeObject } = await refreshActorOfOtherType(knownActorUrl)

    if (otherTypeObject && !isAccountOrChannelTypeChanged(otherTypeObject.type, type)) return { url: otherTypeObject.id }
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

function isFetchedActorObjectUsable (actorObject: ActivityPubActor, actorUrl: string) {
  if (!actorObject || actorObject.id !== actorUrl) return false

  return sanitizeAndCheckActorObject(actorObject)
}

// ---------------------------------------------------------------------------

export {
  findOwner,
  getOrCreateAPActor,
  getOrCreateAPOwner,
  type FetchActorPlaylists,
  type GetOrCreateAPActorOptions
}

// ---------------------------------------------------------------------------

async function scheduleOutboxFetchIfNeeded (actor: MActor, created: boolean, refreshed: boolean, updateCollections: boolean) {
  if ((created === true || refreshed === true) && updateCollections === true) {
    const payload = { uri: actor.outboxUrl, type: 'activity' as 'activity' }
    await JobQueue.Instance.createJob({ type: 'activitypub-http-fetcher', payload })
  }
}

async function buildPlaylistsToFetchOfExistingActor (
  actor: MActorFullActor | MActorAccountChannelId,
  refreshedActorObject: ActivityPubActor | undefined
): Promise<{ url: string, accountId: number }> {
  if (actor.isLocal()) return undefined

  try {
    const actorObject = refreshedActorObject ?? (await fetchRemoteActor(actor.url)).actorObject
    if (!actorObject?.playlists || actorObject.id !== actor.url) return undefined

    return {
      url: actorObject.playlists,
      accountId: await getPlaylistsAccountId(actor)
    }
  } catch (err) {
    logger.info(`Cannot get playlists URL of actor ${actor.url}`, { err })
    return undefined
  }
}

async function getPlaylistsAccountId (actor: MActorFullActor | MActorAccountChannelId) {
  if (actor.Account) return actor.Account.id
  if (!actor.VideoChannel) return undefined

  // Channel playlists are owned by the channel account
  const channel = actor.VideoChannel as Partial<MChannelAccountId>
  if (channel.accountId) return channel.accountId

  return (await VideoChannelModel.load(actor.VideoChannel.id))?.accountId
}

async function schedulePlaylistFetchIfNeeded (playlistsToFetch: { url: string, accountId: number } | undefined) {
  if (!playlistsToFetch?.accountId) return

  const payload = { uri: playlistsToFetch.url, type: 'account-playlists' as const, accountId: playlistsToFetch.accountId }
  await JobQueue.Instance.createJob({ type: 'activitypub-http-fetcher', payload })
}
