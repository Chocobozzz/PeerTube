import express from 'express'
import { Server } from 'http'
import { getPort, randomListen, terminateServer } from './shared.js'

export class MockHTTP {
  private server: Server

  async initialize () {
    const app = express()

    app.get(/^\/redirect\/(?<url>.*)$/, (req: express.Request, res: express.Response, next: express.NextFunction) => {
      return res.redirect(req.params.url as string)
    })

    app.get('/{*path}', (req: express.Request, res: express.Response, next: express.NextFunction) => {
      return res.sendStatus(200)
    })

    this.server = await randomListen(app)

    return getPort(this.server)
  }

  terminate () {
    return terminateServer(this.server)
  }
}
