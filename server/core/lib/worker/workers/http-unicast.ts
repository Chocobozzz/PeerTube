import { isRefusedPayloadError } from '@server/helpers/remote-errors.js'
import { doRequest, PeerTubeRequestOptions } from '@server/helpers/requests.js'

async function httpUnicast (payload: {
  uri: string
  requestOptions: PeerTubeRequestOptions
}): Promise<{ result: 'good' } | { result: 'refused' | 'bad', err: Error }> {
  try {
    await doRequest(payload.uri, payload.requestOptions)

    return { result: 'good' }
  } catch (err) {
    return { result: isRefusedPayloadError(err) ? 'refused' : 'bad', err }
  }
}

export default httpUnicast
