import { WhereOptions, Op } from 'sequelize'
import { searchAttribute } from './query.js'

// Subscriptions to an external list (blocklist, watched words) of an account
export function buildListSubscriptionWhere (options: { accountId: number, search?: string }): WhereOptions {
  const { accountId, search } = options
  if (!search) return { accountId }

  return {
    accountId,
    [Op.or]: [
      searchAttribute(search, 'name'),
      searchAttribute(search, 'url')
    ]
  }
}
