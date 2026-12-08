import express, { Request, Response } from 'express'
import { Server } from 'http'
import { getPort, randomListen, terminateServer } from './shared.js'

export type ContentScanFamily = 'sexual' | 'violence'

type FamilyState = {
  score: number
  fail: boolean

  requests: { images: number, authorization: string }[]
}

// Mock of the detection services used by peertube-plugin-content-scan (`POST {service URL}/classify-images`)
export class MockContentScan {
  private server: Server
  private port: number

  private readonly families: Record<ContentScanFamily, FamilyState> = {
    sexual: { score: 0, fail: false, requests: [] },
    violence: { score: 0, fail: false, requests: [] }
  }

  async initialize () {
    const app = express()

    app.post(
      '/:family/classify-images',
      express.raw({ type: 'multipart/form-data', limit: '100mb' }),
      (req: Request, res: Response) => {
        this.classify(req, res)
          .catch(err => res.status(500).json({ error: err.message }))
      }
    )

    this.server = await randomListen(app)
    this.port = getPort(this.server)
  }

  getServiceUrl (family: ContentScanFamily) {
    return `http://127.0.0.1:${this.port}/${family}`
  }

  setScore (family: ContentScanFamily, score: number) {
    this.families[family].score = score
  }

  setScores (scores: Record<ContentScanFamily, number>) {
    for (const family of Object.keys(scores) as ContentScanFamily[]) {
      this.setScore(family, scores[family])
    }
  }

  setFailure (family: ContentScanFamily, fail: boolean) {
    this.families[family].fail = fail
  }

  getRequests (family: ContentScanFamily) {
    return this.families[family].requests
  }

  resetRequests () {
    for (const state of Object.values(this.families)) {
      state.requests = []
    }
  }

  terminate () {
    return terminateServer(this.server)
  }

  private async classify (req: Request, res: Response) {
    const family = req.params.family as ContentScanFamily
    if (!Object.hasOwn(this.families, family)) return res.sendStatus(404)

    const state = this.families[family]

    const form = await new globalThis.Response(req.body, { headers: { 'content-type': req.headers['content-type'] } }).formData()
    const images = form.getAll('files')

    state.requests.push({ images: images.length, authorization: req.headers['authorization'] })

    if (state.fail) return res.status(503).json({ error: 'Simulated failure' })

    return res.json({
      results: images.map(() => ({ scores: { [family]: state.score } }))
    })
  }
}
