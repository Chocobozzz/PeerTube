import { afterCommitIfTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { LRU_CACHE } from '@server/initializers/constants.js'
import { RedisChannels } from '@server/lib/redis/index.js'
import { LRUCache } from 'lru-cache'
import { Transaction } from 'sequelize'

const logger = createLogger()

type InboxRow = { actorId: number, inboxUrl: string }
type InboxLoader = (actorIds: number[], transaction?: Transaction) => Promise<InboxRow[]>

export class ActorFollowerInboxesCache {
  private static instance: ActorFollowerInboxesCache

  private readonly cache = new LRUCache<number, string[]>({
    max: LRU_CACHE.ACTOR_FOLLOWER_INBOXES.MAX_SIZE,
    ttl: LRU_CACHE.ACTOR_FOLLOWER_INBOXES.TTL
  })

  private readonly loading = new Map<string, Promise<InboxRow[]>>()

  private version = 0

  private constructor () {
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }

  async listenForInvalidations () {
    await RedisChannels.actorFollowerInboxesInvalidation.subscribe(payload => {
      if (typeof payload?.actorId === 'number') this.invalidateLocally(payload.actorId)
    })
  }

  async list (actorIds: number[], loader: InboxLoader, transaction?: Transaction) {
    const result = new Set<string>()
    const missing: number[] = []

    for (const actorId of new Set(actorIds)) {
      const cached = this.cache.get(actorId)

      if (cached) {
        for (const inboxUrl of cached) result.add(inboxUrl)
      } else {
        missing.push(actorId)
      }
    }

    if (missing.length !== 0) {
      const rows = transaction
        ? await this.loadInTransaction(missing, loader, transaction)
        : await this.load(missing, loader)

      for (const { inboxUrl } of rows) {
        result.add(inboxUrl)
      }
    }

    return Array.from(result)
  }

  invalidate (actorId: number) {
    this.invalidateLocally(actorId)

    RedisChannels.actorFollowerInboxesInvalidation.broadcast({ actorId })
  }

  // ---------------------------------------------------------------------------
  // Private
  // ---------------------------------------------------------------------------

  private async loadInTransaction (actorIds: number[], loader: InboxLoader, transaction: Transaction) {
    const rows = await loader(actorIds, transaction)

    afterCommitIfTransaction(transaction, () => {
      this.list(actorIds, loader)
        .catch(err => logger.error('Cannot fill actor follower inboxes cache.', { err }))
    })

    return rows
  }

  private load (actorIds: number[], loader: InboxLoader) {
    const key = [ ...actorIds ].sort((a, b) => a - b).join(',')

    if (this.loading.has(key)) return this.loading.get(key)

    const version = this.version

    const promise = loader(actorIds)
      .then(rows => {
        if (version === this.version) {
          const byActor = new Map<number, string[]>(actorIds.map(id => [ id, [] ]))

          for (const { actorId, inboxUrl } of rows) {
            byActor.get(actorId)?.push(inboxUrl)
          }

          for (const [ actorId, inboxUrls ] of byActor) {
            this.cache.set(actorId, inboxUrls)
          }
        }

        return rows
      })
      .finally(() => this.loading.delete(key))

    this.loading.set(key, promise)

    return promise
  }

  private invalidateLocally (actorId: number) {
    this.version++

    this.cache.delete(actorId)

    this.loading.clear()
  }
}
