export interface PluginSharedStateManager {
  get: <T = unknown>(key: string) => Promise<T | undefined>

  // `ttl` in milliseconds
  set: (key: string, value: any, options?: { ttl?: number }) => Promise<void>

  delete: (key: string) => Promise<void>

  // Not reentrant. `timeout` in milliseconds, 30 seconds by default, 0 to try once
  withLock: <T>(key: string, fn: () => T | Promise<T>, options?: { timeout?: number }) => Promise<T>

  broadcast: (channel: string, payload?: any, options?: { includeSelf?: boolean }) => Promise<void>

  onBroadcast: <T = any>(channel: string, handler: (payload: T) => void | Promise<void>) => void
}
