export function buildMutedByHash (accountIds: number[], blocks: { accountId: number }[]) {
  const mutedBy = new Set(blocks.map(b => b.accountId))

  return Object.fromEntries(accountIds.map(id => [ id, mutedBy.has(id) ]))
}
