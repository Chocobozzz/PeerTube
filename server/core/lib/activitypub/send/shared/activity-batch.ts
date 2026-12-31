import { Activity, ActivityPubCollection, ContextType } from '@peertube/peertube-models'
import { ACTIVITY_PUB } from '@server/initializers/constants.js'
import { MActorId, MActorUrl } from '@server/types/models/index.js'
import { InboxBatch } from './inbox-batch.js'

type BatchActor = MActorId & MActorUrl

type BatchEntry = {
  activity: Activity
  byActor: BatchActor
  contextType: ContextType
}

export type ActivityGroup = {
  byActor: BatchActor
  uris: string[]
  activities: Activity[]
  contextTypes: ContextType[]
}

/**
 * Group activities so an inbox receives several of them in a single request
 *
 * Activities of different actors are never in the same request, because receivers only trust the actor that signed it
 */
export class ActivityBatch {
  private readonly batch = new InboxBatch<BatchEntry>({
    maxItems: ACTIVITY_PUB.BATCH.MAX_ACTIVITIES,
    maxBytes: ACTIVITY_PUB.BATCH.MAX_BYTES,
    getContent: entry => entry.activity,
    getSplitKey: entry => entry.byActor.id
  })

  add (options: BatchEntry & { uris: string[] }) {
    const { activity, byActor, contextType, uris } = options

    this.batch.add({ activity, byActor, contextType }, uris)
  }

  get size () {
    return this.batch.size
  }

  buildGroups (): ActivityGroup[] {
    return this.batch.buildGroups()
      .map(({ uris, items }) => ({
        byActor: items[0].byActor,
        uris,
        activities: items.map(e => e.activity),
        contextTypes: Array.from(new Set(items.map(e => e.contextType)))
      }))
  }
}

export function buildActivityCollection (activities: Activity[], actor: MActorUrl): Omit<ActivityPubCollection, '@context'> {
  return {
    type: 'Collection',
    // Not standard for a collection, but PeerTube and Misskey refuse a body without the actor that signs the request
    actor: actor.url,
    // PeerTube < 8.3 throws if it's not a string
    totalItems: activities.length + '',
    items: activities
  }
}
