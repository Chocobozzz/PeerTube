import { addValuesToSet, areSetMembers, deleteValuesFromSet, popSetMembers } from './redis-client.js'

export type ActorFollowHealthKind = 'good-inboxes' | 'bad-inboxes' | 'good-server-ids' | 'bad-server-ids'

export async function addActorFollowHealth (kind: ActorFollowHealthKind, values: string[]) {
  if (values.length === 0) return

  await addValuesToSet(buildKey(kind), values)
}

export function popActorFollowHealth (kind: ActorFollowHealthKind) {
  return popSetMembers(buildKey(kind))
}

// ---------------------------------------------------------------------------

export async function updateLastBadInboxes (options: {
  reachableInboxes: string[]
  badInboxes: string[]
}) {
  const { reachableInboxes, badInboxes } = options
  const key = buildKey('last-bad-inboxes')

  if (reachableInboxes.length !== 0) await deleteValuesFromSet(key, reachableInboxes)
  if (badInboxes.length !== 0) await addValuesToSet(key, badInboxes)
}

export function areLastBadInboxes (inboxes: string[]) {
  return areSetMembers(buildKey('last-bad-inboxes'), inboxes)
}

// ---------------------------------------------------------------------------

function buildKey (kind: ActorFollowHealthKind | 'last-bad-inboxes') {
  return 'actor-follow-health-' + kind
}
