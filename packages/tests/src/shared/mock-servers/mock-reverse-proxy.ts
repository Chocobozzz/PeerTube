import { createServer, request, Server } from 'http'
import { connect, Socket } from 'net'
import { terminateServer } from './shared.js'

export class MockReverseProxy {
  // Can be changed at any time to route the inbox to another process
  inboxPort: number

  private server: Server
  private readonly upgradedSockets = new Set<Socket>()

  constructor (readonly primaryPort: number) {
    this.inboxPort = primaryPort
  }

  initialize (port: number) {
    return new Promise<void>(resolve => {
      this.server = createServer((req, res) => {
        const proxied = request({
          hostname: '127.0.0.1',
          port: req.method === 'POST' && req.url.endsWith('/inbox')
            ? this.inboxPort
            : this.primaryPort,
          path: req.url,
          method: req.method,
          headers: req.headers
        }, proxiedRes => {
          res.writeHead(proxiedRes.statusCode, proxiedRes.headers)
          proxiedRes.pipe(res)
        })

        proxied.on('error', () => res.destroy())
        req.pipe(proxied)
      })

      // Websockets are routed to the primary
      this.server.on('upgrade', (req, socket: Socket, head: Buffer) => {
        const proxied = connect(this.primaryPort, '127.0.0.1', () => {
          let rawRequest = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`

          for (let i = 0; i < req.rawHeaders.length; i += 2) {
            rawRequest += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`
          }

          proxied.write(rawRequest + '\r\n')
          proxied.write(head)

          proxied.pipe(socket)
          socket.pipe(proxied)
        })

        for (const s of [ socket, proxied ]) {
          this.upgradedSockets.add(s)

          s.on('close', () => this.upgradedSockets.delete(s))
          s.on('error', () => {
            socket.destroy()
            proxied.destroy()
          })
        }
      })

      this.server.listen(port, () => resolve())
    })
  }

  terminate () {
    // Upgraded sockets are not tracked by the HTTP server, and would prevent it from closing
    for (const socket of this.upgradedSockets) {
      socket.destroy()
    }

    return terminateServer(this.server)
  }
}
