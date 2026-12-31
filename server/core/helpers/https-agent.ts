import https from 'https'
import { Duplex } from 'stream'
import { TLSSocket } from 'tls'

type TLSSocketInternals = TLSSocket & { ssl: unknown, _handle: unknown }

/**
 * Workaround for https://github.com/nodejs/node/issues/68683
 * TODO: remove when upstream is fixed
 */
export class LeakFreeHttpsAgent extends https.Agent {
  createConnection (options: https.RequestOptions, callback?: (err: Error | null, stream: Duplex) => void) {
    const socket = super.createConnection(options, callback) as TLSSocketInternals

    socket?.on('connectionAttempt', () => {
      socket.ssl ??= socket._handle
    })

    return socket
  }
}
