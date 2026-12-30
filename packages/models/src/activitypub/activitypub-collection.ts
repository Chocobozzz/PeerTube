import { Activity } from './activity.js'

export interface ActivityPubCollection {
  '@context': any[]
  type: 'Collection' | 'CollectionPage'
  totalItems: number | string
  partOf?: string
  actor?: string
  items: Activity[]
}
