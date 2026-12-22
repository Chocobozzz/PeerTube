import { JobType, LiveVideoErrorType, ProcessRole } from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import { SHARED_CONFIG_REDIS_CHANNEL } from '../../initializers/config/shared-config.js'
import { RedisChannel } from './redis-channel.js'

// Identifies this process in the messages it publishes, so it can ignore them
export const currentProcessId = buildUUID()

export type JobCancelPayload = {
  jobType: JobType
  jobId: string

  // The sender already tried to cancel the job
  senderId: string
}

export type JobQueueStatePayload = {
  action: 'pause' | 'resume'
  processRoles: ProcessRole[]

  // The sender already applied the change
  senderId: string
}

export type LiveSessionStopPayload = {
  videoUUID: string
  error: LiveVideoErrorType | null

  expectedSessionId?: string // Prevent stopping another session of permanent live
  errorOnReplay?: boolean
}

export type ModelCacheInvalidationPayload =
  // A model was updated or deleted
  | { type: 'delete-key', deleteKey: string, modelId: number }
  // Every entry of a cache type must go (instance actor images changed...)
  | { type: 'cache-type', cacheType: string }

export type PluginChangePayload =
  // The primary installed, updated or uninstalled a plugin/theme
  | { type: 'installed-plugins-changed' }
  // An admin changed the settings of a plugin (`onSettingsChange` callbacks must run on every process)
  // The sender already ran its callbacks
  | { type: 'plugin-settings-changed', npmName: string, senderId: string }

// A plugin asks the primary to run one of its handlers (see `PluginPrimaryRPC`)
export type PluginPrimaryRequestPayload = {
  requestId: string
  // The primary answers on the responses channel of this process
  senderId: string

  npmName: string
  name: string
  payload: unknown
}

export type PluginPrimaryResponsePayload = {
  requestId: string

  result?: unknown
  error?: string
}

export type PluginBroadcastPayload = {
  npmName: string
  channel: string
  payload: unknown

  senderId: string
  includeSender: boolean
}

// Secondary processes check whether every local file is in object storage
// The primary notifies them when files are moved, so they can check it again
export type LocalFilesMove = 'moved-to-object-storage' | 'moved-to-file-system'

export type TokenInvalidationPayload = {
  token?: string
  userId?: number
  tokenException?: string
}

export type VideoTokensInvalidationPayload = {
  videoUUID: string
}

// Servers or accounts muted by the instance changed: the processes clear their in memory list
export type MutedByServerInvalidationPayload = {
  type: 'servers' | 'accounts'
}

export type ActorFollowerInboxesInvalidationPayload = {
  // Followed actor
  actorId: number
}

export type WatchedWordsInvalidationPayload = {
  accountId: number

  // The sender already cleared its cache
  senderId: string
}

export const RedisChannels = {
  actorFollowerInboxesInvalidation: new RedisChannel<ActorFollowerInboxesInvalidationPayload>('actor-follower-inboxes-invalidation'),

  // The primary published its configuration: the other processes read it again
  configChanged: new RedisChannel(SHARED_CONFIG_REDIS_CHANNEL),

  // No payload: processes reload the homepage from the database, so concurrent updates cannot be applied out of order
  homepageChanged: new RedisChannel('homepage-changes'),

  // Only the process running a job can cancel it
  jobCancel: new RedisChannel<JobCancelPayload>('job-cancel'),
  jobQueueState: new RedisChannel<JobQueueStatePayload>('job-queue-state'),
  liveSessionStop: new RedisChannel<LiveSessionStopPayload>('live-session-stop'),
  modelCacheInvalidation: new RedisChannel<ModelCacheInvalidationPayload>('model-cache-invalidation'),
  mutedByServerInvalidation: new RedisChannel<MutedByServerInvalidationPayload>('muted-by-server-invalidation'),
  pluginBroadcast: new RedisChannel<PluginBroadcastPayload>('plugin-broadcast'),
  pluginChanges: new RedisChannel<PluginChangePayload>('plugin-changes'),
  pluginPrimaryRequests: new RedisChannel<PluginPrimaryRequestPayload>('plugin-primary-requests'),
  localFilesMoved: new RedisChannel<LocalFilesMove>('local-files-moved'),
  tokenInvalidation: new RedisChannel<TokenInvalidationPayload>('token-invalidation'),
  videoTokensInvalidation: new RedisChannel<VideoTokensInvalidationPayload>('video-tokens-invalidation'),
  watchedWordsInvalidation: new RedisChannel<WatchedWordsInvalidationPayload>('watched-words-invalidation')
}

export function buildPluginPrimaryResponsesChannel (processId: string) {
  return new RedisChannel<PluginPrimaryResponsePayload>('plugin-primary-responses-' + processId)
}
