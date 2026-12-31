import { uuidRegex } from '../common/regexp.js'

// p2p-media-loader names the swarm of a stream `${peerProtocolVersion}-${swarmId}-${streamId}`
// The server needs to predict this name to only accept known infohashes in its tracker
// Must be equal to PEER_PROTOCOL_VERSION of p2p-media-loader
export const P2P_MEDIA_LOADER_PEER_PROTOCOL_VERSION = 'v3'

export function buildP2PMediaLoaderSwarmId (videoUUID: string) {
  return `pt-${videoUUID}`
}

// We can't rely on FPS and width/height because we may not have this information for very old videos
// Only resolution (not bitrate/codec) distinguishes streams of the same video
// PeerTube must not produces more than one file per resolution for a given video
export function buildP2PMediaLoaderStreamId (options: {
  streamType: 'main' | 'secondary'
  resolution: number

  audioTrackId?: string
}) {
  const { streamType, resolution, audioTrackId } = options

  // Video
  if (resolution) {
    const codecName = 'default' // To support other codecs in the future

    return `${streamType}-${codecName}-${resolution}`
  }

  // Audio
  const track = audioTrackId ?? 'default'
  const codecName = 'default' // And also other codecs
  return `${streamType}-${codecName}-${track}`
}

export function buildP2PMediaLoaderStreamSwarmId (options: {
  videoUUID: string
  streamType: 'main' | 'secondary'
  resolution: number

  audioTrackId?: string
}) {
  const { videoUUID, streamType, resolution, audioTrackId } = options

  return [
    P2P_MEDIA_LOADER_PEER_PROTOCOL_VERSION,
    buildP2PMediaLoaderSwarmId(videoUUID),
    buildP2PMediaLoaderStreamId({ streamType, resolution, audioTrackId })
  ].join('-')
}

const audioTrackRegex = new RegExp(`(${uuidRegex})-audio(?:-fragmented\\.mp4|\\.m3u8)(?:$|\\?)`)

export function getAudioTrackIdFromUrl (urlOrFilename: string) {
  return audioTrackRegex.exec(urlOrFilename)?.[1]
}
