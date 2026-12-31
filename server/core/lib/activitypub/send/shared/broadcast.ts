import { ActivitypubHttpBroadcastPayload, ActivitypubHttpUnicastPayload, ContextType } from '@peertube/peertube-models'
import { activityPubContextify } from '@server/helpers/activity-pub-utils.js'
import { ActorFollowHealthCache } from '@server/lib/actor-follow-health-cache.js'
import { createLogger } from '../../../../helpers/logger.js'
import { MActorId } from '../../../../types/models/index.js'
import { JobQueue } from '../../../job-queue/index.js'
import { getContextFilter } from '../../context.js'
import { ActivityBatch, buildActivityCollection } from './activity-batch.js'

const logger = createLogger()

export async function broadcastTo (options: {
  uris: string[]
  data: any
  byActor: MActorId
  contextType: ContextType
  // The body must already have a JSON-LD context. Receivers can't forward it
  skipJsonLDSignature?: boolean // default to false
  parallelizable?: boolean // default to false
}) {
  const { uris, data, byActor, contextType, skipJsonLDSignature, parallelizable } = options

  if (uris.length === 0) return undefined

  const broadcastUris: string[] = []
  const unicastUris: string[] = []

  // Bad URIs could be slow to respond, prefer to process them in a dedicated queue
  const lastBadInboxes = await ActorFollowHealthCache.Instance.areLastBadInboxes(uris)

  for (let i = 0; i < uris.length; i++) {
    if (lastBadInboxes[i]) {
      unicastUris.push(uris[i])
    } else {
      broadcastUris.push(uris[i])
    }
  }

  logger.debug('Creating broadcast job.', { broadcastUris, unicastUris })

  if (broadcastUris.length !== 0) {
    const payload: ActivitypubHttpBroadcastPayload = {
      uris: broadcastUris,
      signatureActorId: byActor.id,
      skipJsonLDSignature,
      body: data,
      contextType
    }

    JobQueue.Instance.createJobAsync({
      type: parallelizable
        ? 'activitypub-http-broadcast-parallel'
        : 'activitypub-http-broadcast',

      payload
    })
  }

  for (const unicastUri of unicastUris) {
    const payload: ActivitypubHttpUnicastPayload = {
      uri: unicastUri,
      signatureActorId: byActor.id,
      skipJsonLDSignature,
      body: data,
      contextType
    }

    JobQueue.Instance.createJobAsync({ type: 'activitypub-http-unicast', payload })
  }
}

export async function broadcastBatch (options: {
  batch: ActivityBatch
  parallelizable?: boolean // default to false
}) {
  const { batch, parallelizable } = options

  for (const { byActor, uris, activities, contextTypes } of batch.buildGroups()) {
    if (activities.length === 1) {
      await broadcastTo({ uris, data: activities[0], byActor, contextType: contextTypes[0], parallelizable })
      continue
    }

    logger.debug('Sending %d activities in a collection to %d inboxes.', activities.length, uris.length)

    await broadcastTo({
      uris,
      data: await activityPubContextify(buildActivityCollection(activities, byActor), contextTypes, getContextFilter()),
      byActor,
      contextType: 'Collection',
      // Receivers can't forward the items of a collection, so don't waste CPU: the HTTP signature is enough
      skipJsonLDSignature: true,
      parallelizable
    })
  }
}
