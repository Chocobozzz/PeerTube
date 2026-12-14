import { createServer, IncomingMessage } from 'http'
import { createProxy, ProxyServer } from 'proxy'
import { getPort, terminateServer } from './shared.js'

class MockProxy {
  private server: ProxyServer

  private expectedAuthorization: string
  private refuseRequests = false

  initialize () {
    return new Promise<number>(res => {
      this.server = createProxy(createServer())
      this.server.authenticate = req => this.authenticate(req)

      this.server.listen(0, () => res(getPort(this.server)))
    })
  }

  // Answer 407 to requests without these credentials
  requireCredentials (credentials?: { username: string, password: string }) {
    this.expectedAuthorization = credentials
      ? 'Basic ' + Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')
      : undefined
  }

  // Answer 407 to all requests
  setRefuseRequests (refuse: boolean) {
    this.refuseRequests = refuse
  }

  terminate () {
    return terminateServer(this.server)
  }

  private authenticate (req: IncomingMessage) {
    if (this.refuseRequests) return false
    if (!this.expectedAuthorization) return true

    return req.headers['proxy-authorization'] === this.expectedAuthorization
  }
}

// ---------------------------------------------------------------------------

export {
  MockProxy
}
