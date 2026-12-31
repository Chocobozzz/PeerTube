import { AbuseMessageModel } from '@server/models/abuse/abuse-message.js'
import { PickWith } from '@peertube/peertube-typescript-utils'
import { MAccountFormattable } from '../account/index.js'

type Use<K extends keyof AbuseMessageModel, M> = PickWith<AbuseMessageModel, K, M>

// ############################################################################

export type MAbuseMessage = Omit<AbuseMessageModel, 'Account' | 'Abuse'>

// ############################################################################

// Format for API

export type MAbuseMessageFormattable =
  & MAbuseMessage
  & Use<'Account', MAccountFormattable>
