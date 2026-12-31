import { PluginSharedStateManager } from '@peertube/peertube-models'
import { createLogger } from '@server/helpers/logger.js'
import { PLUGIN_SHARED_STATE } from '@server/initializers/constants.js'
import { acquireDistributedLock } from '../distributed-lock.js'
import { currentProcessId, PluginBroadcastPayload, Redis, RedisChannels } from '../redis/index.js'

const logger = createLogger('plugin')

type BroadcastHandler = (payload: any) => void | Promise<void>

export class PluginSharedState {
  private static instance: PluginSharedState

  private readonly broadcastHandlers = new Map<string, Map<string, Set<BroadcastHandler>>>()

  private constructor () {}

  async listenForBroadcasts () {
    await RedisChannels.pluginBroadcast.subscribe(message => this.onBroadcast(message))
  }

  unregisterBroadcastHandlers (npmName: string) {
    this.broadcastHandlers.delete(npmName)
  }

  async deleteValues (npmName: string) {
    const deleted = await Redis.Instance.deletePluginSharedValues(npmName)

    logger.info('Deleted %d shared state keys of plugin %s.', deleted, npmName)
  }

  buildManager (npmName: string): PluginSharedStateManager {
    return {
      get: async <T>(key: string) => {
        checkKey(key)

        const value = await Redis.Instance.getPluginSharedValue(npmName, key)
        if (value === null || value === undefined) return undefined

        return JSON.parse(value) as T
      },

      set: async (key: string, value: any, options: { ttl?: number } = {}) => {
        checkKey(key)

        await Redis.Instance.setPluginSharedValue(npmName, key, encodeValue(value), buildTTL(options.ttl))
      },

      delete: async (key: string) => {
        checkKey(key)

        return Redis.Instance.deletePluginSharedValue(npmName, key)
      },

      withLock: async <T>(key: string, fn: () => T | Promise<T>, options: { timeout?: number } = {}) => {
        checkKey(key)
        if (typeof fn !== 'function') throw new Error('Shared state lock needs a function to run')

        const timeout = options.timeout ?? PLUGIN_SHARED_STATE.LOCK_TIMEOUT
        if (!Number.isFinite(timeout) || timeout < 0) throw new Error('Shared state lock timeout must be a positive number')

        const release = await acquireDistributedLock(Redis.Instance.buildPluginSharedLockKey(npmName, key), { timeoutMs: timeout })

        try {
          return await fn()
        } finally {
          await release()
        }
      },

      broadcast: async (channel: string, payload?: any, options: { includeSelf?: boolean } = {}) => {
        checkKey(channel, 'channel')

        encodeValue(payload ?? null)

        await RedisChannels.pluginBroadcast.publish({
          npmName,
          channel,
          payload: payload ?? null,
          senderId: currentProcessId,
          includeSender: options.includeSelf === true
        })
      },

      onBroadcast: (channel: string, handler: BroadcastHandler) => {
        checkKey(channel, 'channel')
        if (typeof handler !== 'function') throw new Error('Shared state broadcast handler must be a function')

        if (!this.broadcastHandlers.has(npmName)) this.broadcastHandlers.set(npmName, new Map())

        const channels = this.broadcastHandlers.get(npmName)
        if (!channels.has(channel)) channels.set(channel, new Set())

        channels.get(channel).add(handler)
      }
    }
  }

  private async onBroadcast (message: PluginBroadcastPayload) {
    if (!message || typeof message.npmName !== 'string' || typeof message.channel !== 'string') return
    if (message.senderId === currentProcessId && message.includeSender !== true) return

    const handlers = this.broadcastHandlers.get(message.npmName)?.get(message.channel)
    if (!handlers) return

    for (const handler of [ ...handlers ]) {
      try {
        await handler(message.payload)
      } catch (err) {
        logger.error('Error in broadcast handler %s of plugin %s.', message.channel, message.npmName, { err })
      }
    }
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}

// ---------------------------------------------------------------------------

function checkKey (key: string, type: 'key' | 'channel' = 'key') {
  if (typeof key !== 'string' || key.length === 0 || key.length > PLUGIN_SHARED_STATE.MAX_KEY_LENGTH) {
    throw new Error(`Shared state ${type} must be a non empty string of at most ${PLUGIN_SHARED_STATE.MAX_KEY_LENGTH} characters`)
  }
}

function encodeValue (value: unknown) {
  const encoded = JSON.stringify(value)
  if (encoded === undefined) throw new Error('Shared state value must be serializable in JSON')

  if (Buffer.byteLength(encoded) > PLUGIN_SHARED_STATE.MAX_VALUE_SIZE) {
    throw new Error(`Shared state value must not exceed ${PLUGIN_SHARED_STATE.MAX_VALUE_SIZE} bytes once serialized in JSON`)
  }

  return encoded
}

function buildTTL (ttl: number) {
  if (ttl === undefined || ttl === null) return undefined

  if (!Number.isFinite(ttl) || ttl <= 0) throw new Error('Shared state TTL must be a positive number of milliseconds')

  return Math.ceil(ttl)
}
