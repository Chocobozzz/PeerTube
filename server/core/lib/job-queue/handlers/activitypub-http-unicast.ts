import { Job } from 'bullmq'
import { ActivitypubHttpUnicastPayload } from '@peertube/peertube-models'
import { buildGlobalHTTPHeaders, buildSignedRequestOptions, computeBody } from '@server/lib/activitypub/send/http.js'
import { createLogger } from '../../../helpers/logger.js'
import { ActorFollowHealthCache } from '../../actor-follow-health-cache.js'
import { httpUnicastFromWorker } from '@server/lib/worker/parent-process.js'

const logger = createLogger()

async function processActivityPubHttpUnicast (job: Job) {
  logger.info('Processing ActivityPub unicast in job %s.', job.id)

  const payload = job.data as ActivitypubHttpUnicastPayload
  const uri = payload.uri

  const body = await computeBody(payload)
  const httpSignatureOptions = await buildSignedRequestOptions({ signatureActorId: payload.signatureActorId, hasPayload: true })

  const options = {
    method: 'POST' as 'POST',
    json: body,
    httpSignature: httpSignatureOptions,
    headers: await buildGlobalHTTPHeaders(body)
  }

  const delivery = await httpUnicastFromWorker({ uri, requestOptions: options })

  await ActorFollowHealthCache.Instance.updateActorFollowsHealth({
    goodInboxes: delivery.result === 'good' ? [ uri ] : [],
    refusedInboxes: delivery.result === 'refused' ? [ uri ] : [],
    badInboxes: delivery.result === 'bad' ? [ uri ] : []
  })

  if (delivery.result !== 'good') throw delivery.err
}

// ---------------------------------------------------------------------------

export {
  processActivityPubHttpUnicast
}
