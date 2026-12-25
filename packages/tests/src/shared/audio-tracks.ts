/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { generateSwarmId, getAudioTrackIdFromUrl, getHLS, uuidRegex } from '@peertube/peertube-core-utils'
import { ffprobePromise } from '@peertube/peertube-ffmpeg'
import {
  HttpStatusCode,
  VideoAudioTrack,
  VideoAudioTrackState,
  VideoDetails,
  VideoPrivacy,
  VideoStreamingPlaylist
} from '@peertube/peertube-models'
import { generateP2PMediaLoaderHash } from '@peertube/peertube-node-utils'
import {
  createMultipleServers,
  doubleFollow,
  makeRawRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'
import { execFile } from 'child_process'
import { basename, dirname } from 'path'
import { promisify } from 'util'
import { expectStartWith } from './checks.js'
import { SQLCommand } from './sql-command.js'
import { checkSegmentHashOfFile } from './streaming-playlists.js'
import { checkTrackerInfohash } from './tracker.js'

const execFilePromise = promisify(execFile)

type ExpectedAudioTrack = { language: string, label: string }

export async function createAudioTrackServers () {
  const servers = await createMultipleServers(2)

  await setAccessTokensToServers(servers)
  await setDefaultVideoChannel(servers)
  await doubleFollow(servers[0], servers[1])

  await servers[0].config.enableMinimumTranscoding({ splitAudioAndVideo: true })

  const userToken = await servers[0].users.generateUserAndToken('user1')

  return { servers, userToken }
}

export async function uploadVideoForTracks (
  servers: PeerTubeServer[],
  options?: { fixture?: string, privacy?: typeof VideoPrivacy.PRIVATE }
) {
  const { uuid } = await servers[0].videos.upload({ attributes: { name: 'video', language: undefined, ...options } })
  await waitJobs(servers)

  return uuid
}

export async function addAudioTrack (
  servers: PeerTubeServer[],
  options: { videoId: string, language: string, label?: string, fixture: string, token?: string }
) {
  await servers[0].audioTracks.add(options)
  await waitJobs(servers)
}

export async function listAudioTracks (servers: PeerTubeServer[], videoId: string) {
  const { data } = await servers[0].audioTracks.list({ videoId, token: servers[0].accessToken })

  return data
}

export async function completeCheckAudioTracks (options: {
  servers: PeerTubeServer[]
  videoUUID: string

  // Sorted by language
  audioTracks: ExpectedAudioTrack[]

  // null if the video does not have an original audio
  originalAudio: { name: string, language?: string } | null

  objectStorageBaseUrl?: string
}) {
  const { servers, videoUUID, audioTracks, originalAudio, objectStorageBaseUrl } = options

  for (const server of servers) {
    const video = await server.videos.getWithToken({ id: videoUUID })
    const hls = getHLS(video)

    const requiresAuth = video.privacy.id === VideoPrivacy.PRIVATE || video.privacy.id === VideoPrivacy.INTERNAL
    const token = requiresAuth
      ? server.accessToken
      : undefined

    const { data, total } = await server.audioTracks.list({ videoId: videoUUID, token })

    expect(total).to.equal(audioTracks.length)
    expect(data.map(({ language, label }) => ({ language: language.id, label }))).to.deep.equal(audioTracks)

    // Audio tracks are not files of the video
    expect(hls.files.some(f => data.some(a => a.fileUrl === f.fileUrl))).to.be.false

    for (const audioTrack of data) {
      await checkAudioTrackFiles({ server, video, hls, audioTrack, objectStorageBaseUrl, token })
    }

    await checkAudioTracksInMasterPlaylist({ server, hls, audioTracks: data, originalAudio, token })
  }
}

export async function checkAudioTracksInMasterPlaylist (options: {
  server: PeerTubeServer
  hls: VideoStreamingPlaylist
  audioTracks: VideoAudioTrack[]
  originalAudio: { name: string, language?: string } | null
  token?: string
}) {
  const { server, hls, audioTracks, originalAudio, token } = options

  const content = await server.streamingPlaylists.get({ url: hls.playlistUrl, token })

  const expected: string[] = []

  if (originalAudio) {
    const { name, language } = originalAudio

    expected.push(
      `TYPE=AUDIO,GROUP-ID="audio",NAME="${name}",` +
        (language ? `LANGUAGE="${language}",` : '') +
        `AUTOSELECT=YES,DEFAULT=YES,URI="${basename(getOriginalAudioPlaylistUrl(hls))}"`
    )
  }

  for (const { label, language, playlistUrl } of audioTracks) {
    expected.push(
      `TYPE=AUDIO,GROUP-ID="audio",NAME="${label}",LANGUAGE="${language.id}",` +
        `AUTOSELECT=YES,DEFAULT=${expected.length === 0 ? 'YES' : 'NO'},URI="${basename(playlistUrl)}"`
    )
  }

  const lines = content.split('\n')
  const renditions = lines.filter(l => l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO'))
  expect(renditions).to.deep.equal(expected.map(e => `#EXT-X-MEDIA:${e}`))

  const variants = lines.filter(l => l.startsWith('#EXT-X-STREAM-INF:'))
  expect(variants).to.have.length.above(0)

  for (const variant of variants) {
    if (expected.length === 0) expect(variant).to.not.include('AUDIO=')
    else expect(variant).to.include('AUDIO="audio"')
  }
}

export async function generateAudioStreams (output: string, outputStreams: { channels: number, sampleRate: number }[]) {
  await execFilePromise('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=5',
    ...outputStreams.flatMap(({ channels, sampleRate }, i) => [
      '-map',
      '0:a',
      `-ac:a:${i}`,
      channels + '',
      `-ar:a:${i}`,
      sampleRate + ''
    ]),
    output
  ])
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function getOriginalAudioPlaylistUrl (hls: VideoStreamingPlaylist) {
  return hls.files.find(f => f.hasAudio && !f.hasVideo).playlistUrl
}

async function checkAudioTrackFiles (options: {
  server: PeerTubeServer
  video: VideoDetails
  hls: VideoStreamingPlaylist
  audioTrack: VideoAudioTrack
  objectStorageBaseUrl?: string
  token?: string
}) {
  const { server, video, hls, audioTrack, objectStorageBaseUrl, token } = options

  expect(audioTrack.state.id).to.equal(VideoAudioTrackState.PUBLISHED)
  expect(audioTrack.state.label).to.equal('Published')
  expect(audioTrack.size).to.be.above(0)

  expect(audioTrack.fileUrl).to.match(new RegExp(`/${uuidRegex}-audio-fragmented.mp4$`))
  expect(audioTrack.playlistUrl).to.equal(audioTrack.fileUrl.replace(/-fragmented.mp4$/, '.m3u8'))

  // Same permissions, same storage
  expect(dirname(audioTrack.fileUrl)).to.equal(dirname(hls.playlistUrl))
  if (objectStorageBaseUrl) expectStartWith(audioTrack.fileUrl, objectStorageBaseUrl)

  const { body } = await makeRawRequest({
    url: audioTrack.fileUrl,
    token,
    responseType: 'arraybuffer',
    expectedStatus: HttpStatusCode.OK_200
  })
  expect(body.length).to.equal(audioTrack.size)

  const playlistContent = await server.streamingPlaylists.get({ url: audioTrack.playlistUrl, token })
  expect(playlistContent).to.include(basename(audioTrack.fileUrl))

  // Players must be able to switch to this track at any time of the video
  const segmentDurations = [ ...playlistContent.matchAll(/^#EXTINF:([\d.]+),/mg) ].map(m => parseFloat(m[1]))
  expect(segmentDurations.reduce((p, c) => p + c, 0)).to.be.approximately(video.duration, 0.6)

  await checkSegmentHashOfFile({
    server,
    baseUrlPlaylist: dirname(audioTrack.playlistUrl),
    baseUrlSegment: dirname(audioTrack.fileUrl),
    filename: basename(audioTrack.fileUrl),
    hlsPlaylist: hls,
    token
  })

  if (!token && !objectStorageBaseUrl) {
    const { streams } = await ffprobePromise(audioTrack.fileUrl)

    expect(streams).to.have.lengthOf(1)
    expect(streams[0].codec_name).to.equal('aac')
  }

  if (video.account.host === server.host) await checkAudioTrackInfohash({ server, video, hls, audioTrack })
}

async function checkAudioTrackInfohash (options: {
  server: PeerTubeServer
  video: VideoDetails
  hls: VideoStreamingPlaylist
  audioTrack: VideoAudioTrack
}) {
  const { server, video, hls, audioTrack } = options

  const infohashes = ([ 'main', 'secondary' ] as const).map(streamType => {
    return generateP2PMediaLoaderHash(generateSwarmId({
      peerProtocolVersion: 'v2',
      streamType,
      videoUUID: video.uuid,
      resolution: 0,
      audioTrackId: getAudioTrackIdFromUrl(audioTrack.fileUrl)
    }))
  })

  const sqlCommand = new SQLCommand(server)

  try {
    expect(await sqlCommand.getPlaylistInfohash(hls.id)).to.include.members(infohashes)
  } finally {
    await sqlCommand.cleanup()
  }

  for (const infohash of infohashes) {
    await checkTrackerInfohash(server.host, Buffer.from(infohash, 'ascii').toString('hex'))
  }
}
