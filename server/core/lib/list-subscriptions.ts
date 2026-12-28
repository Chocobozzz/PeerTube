/**
 * Subscriptions to an external list of actions (blocklist, watched words)
 */

// Actions the subscription has not processed yet, from the oldest to the newest
export function pickNewListActions<T extends { createdAt: string }> (actions: T[], lastActionCreatedAt: Date | null) {
  return actions
    .map(action => ({ ...action, createdAtMs: Date.parse(action.createdAt) }))
    .filter(({ createdAtMs }) => {
      if (Number.isNaN(createdAtMs)) return false

      return !lastActionCreatedAt || createdAtMs > lastActionCreatedAt.getTime()
    })
    .sort((a, b) => a.createdAtMs - b.createdAtMs)
}
