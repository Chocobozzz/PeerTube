import { CONFIG } from '@server/initializers/config.js'
import { buildRateLimiter } from '@server/middlewares/index.js'
import express from 'express'
import { commentFeedsRouter } from './comment-feeds.js'
import { videoFeedsRouter } from './video-feeds.js'
import { videoPodcastFeedsRouter } from './video-podcast-feeds.js'

const feedsRouter = express.Router()

const feedsRateLimiter = buildRateLimiter({
  enabled: CONFIG.RATES_LIMIT.FEEDS.ENABLED,
  name: 'feeds',
  windowMs: CONFIG.RATES_LIMIT.FEEDS.WINDOW_MS,
  max: CONFIG.RATES_LIMIT.FEEDS.MAX
})

feedsRouter.use('/feeds', feedsRateLimiter)

feedsRouter.use('/feeds', (req: express.Request, res: express.Response, next: express.NextFunction) => {
  // Some podcast directories may rely on search engine crawlers
  if (!req.path.toLowerCase().startsWith('/podcast/')) res.setHeader('X-Robots-Tag', 'noindex')

  next()
})

feedsRouter.use('/feeds', commentFeedsRouter)
feedsRouter.use('/feeds', videoFeedsRouter)
feedsRouter.use('/feeds', videoPodcastFeedsRouter)

// ---------------------------------------------------------------------------

export {
  feedsRouter
}
