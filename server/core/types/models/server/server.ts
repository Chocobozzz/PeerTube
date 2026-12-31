import { FunctionProperties } from '@peertube/peertube-typescript-utils'
import { ServerModel } from '../../../models/server/server.js'

// ############################################################################

export type MServer = Omit<ServerModel, 'Actors' | 'BlockedByAccounts'>

// ############################################################################

export type MServerHost = Pick<MServer, 'host'>
// ############################################################################

// Format for API or AP object

export type MServerFormattable =
  & FunctionProperties<MServer>
  & Pick<MServer, 'host'>
