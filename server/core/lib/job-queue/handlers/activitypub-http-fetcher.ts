import { ActivitypubHttpFetcherPayload, FetchType } from '@peertube/peertube-models'
import { AccountModel } from '@server/models/account/account.js'
import { Job } from 'bullmq'
import { isActivityValid } from '../../../helpers/custom-validators/activitypub/activity.js'
import { createLogger } from '../../../helpers/logger.js'
import { VideoCommentModel } from '../../../models/video/video-comment.js'
import { VideoShareModel } from '../../../models/video/video-share.js'
import { VideoModel } from '../../../models/video/video.js'
import { MAccountDefault, MVideo } from '../../../types/models/index.js'
import { crawlCollectionPage } from '../../activitypub/crawl.js'
import { createAccountPlaylists } from '../../activitypub/playlists/index.js'
import { processActivities } from '../../activitypub/process/index.js'
import { addVideoShares } from '../../activitypub/share.js'
import { addVideoComments } from '../../activitypub/video-comments.js'

const logger = createLogger()

async function processActivityPubHttpFetcher (job: Job, signal?: AbortSignal) {
  logger.info('Processing ActivityPub fetcher in job %s.', job.id)

  const payload = job.data as ActivitypubHttpFetcherPayload

  let video: MVideo
  if (payload.videoId) video = await VideoModel.load(payload.videoId)

  let account: MAccountDefault
  if (payload.accountId) account = await AccountModel.load(payload.accountId)

  const context = [ video?.url, video?.uuid, account?.Actor.url ].filter(Boolean)

  const fetcherType: { [id in FetchType]: (items: any[]) => Promise<any> } = {
    'activity': items => processActivities(items.filter(i => isActivityValid(i)), { outboxUrl: payload.uri, fromFetch: true }),
    'video-shares': items => logger.withContext([ video.uuid ], () => addVideoShares(items, video)),
    'video-comments': items => addVideoComments(items),
    'account-playlists': items => logger.withContext([ account.Actor.url ], () => createAccountPlaylists(items, account))
  }

  const cleanerType: { [id in FetchType]?: (crawlStartDate: Date) => Promise<any> } = {
    'video-shares': crawlStartDate => VideoShareModel.cleanOldSharesOf(video.id, crawlStartDate),
    'video-comments': crawlStartDate => VideoCommentModel.cleanOldCommentsOf(video.id, crawlStartDate)
  }

  return logger.withContext(context, () => {
    return crawlCollectionPage(payload.uri, fetcherType[payload.type], cleanerType[payload.type], signal)
  })
}

// ---------------------------------------------------------------------------

export {
  processActivityPubHttpFetcher
}
