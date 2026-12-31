import { promiseMap } from '@peertube/peertube-core-utils'
import { createLogger } from '@server/helpers/logger.js'
import { isRefusedPayloadError } from '@server/helpers/remote-errors.js'
import { doRequest, PeerTubeRequestOptions } from '@server/helpers/requests.js'
import { BROADCAST_CONCURRENCY } from '@server/initializers/constants.js'

const logger = createLogger()

async function httpBroadcast (payload: {
  uris: string[]
  requestOptions: PeerTubeRequestOptions
}) {
  const { uris, requestOptions } = payload

  const badUrls: string[] = []
  const goodUrls: string[] = []
  const refusedUrls: string[] = []

  await promiseMap(uris, async uri => {
    try {
      await doRequest(uri, requestOptions)
      goodUrls.push(uri)
    } catch (err) {
      logger.debug('HTTP broadcast to %s failed.', uri, { err })

      if (isRefusedPayloadError(err)) refusedUrls.push(uri)
      else badUrls.push(uri)
    }
  }, { concurrency: BROADCAST_CONCURRENCY })

  return { goodUrls, refusedUrls, badUrls }
}

export default httpBroadcast
