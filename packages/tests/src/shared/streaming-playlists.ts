/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { generateSwarmId, getHLS, removeFragmentedMP4Ext, uuidRegex, wait } from '@peertube/peertube-core-utils'
import {
  FileStorage,
  HttpStatusCode,
  VideoCaption,
  VideoDetails,
  VideoFile,
  VideoPrivacy,
  VideoResolution,
  VideoStreamingPlaylist,
  VideoStreamingPlaylistType
} from '@peertube/peertube-models'
import { generateP2PMediaLoaderHash, sha256 } from '@peertube/peertube-node-utils'
import { makeRawRequest, PeerTubeServer } from '@peertube/peertube-server-commands'
import { expect } from 'chai'
import { basename, dirname, join } from 'path'
import { expectStartWith, getBucketBaseUrlFrom } from './checks.js'
import { checkWebTorrentWorks } from './p2p.js'
import { SQLCommand } from './sql-command.js'
import { checkTrackerInfohash } from './tracker.js'

export async function checkSegmentHash (options: {
  server: PeerTubeServer
  baseUrlPlaylist: string
  baseUrlSegment: string
  resolution: number
  hlsPlaylist: VideoStreamingPlaylist
  token?: string
}) {
  const { resolution, hlsPlaylist } = options

  const file = hlsPlaylist.files.find(f => f.resolution.id === resolution)

  await checkSegmentHashOfFile({ ...options, filename: basename(file.fileUrl) })
}

export async function checkSegmentHashOfFile (options: {
  server: PeerTubeServer
  baseUrlPlaylist: string
  baseUrlSegment: string
  filename: string
  hlsPlaylist: VideoStreamingPlaylist
  token?: string
}) {
  const { server, baseUrlPlaylist, baseUrlSegment, filename: videoName, hlsPlaylist, token } = options
  const command = server.streamingPlaylists

  const playlist = await command.get({ url: `${baseUrlPlaylist}/${removeFragmentedMP4Ext(videoName)}.m3u8`, token })

  const matches = /#EXT-X-BYTERANGE:(\d+)@(\d+)/.exec(playlist)

  const length = parseInt(matches[1], 10)
  const offset = parseInt(matches[2], 10)
  const range = `${offset}-${offset + length - 1}`

  const segmentBody = await command.getFragmentedSegment({
    url: `${baseUrlSegment}/${videoName}`,
    expectedStatus: HttpStatusCode.PARTIAL_CONTENT_206,
    range: `bytes=${range}`,
    token
  })

  const shaBody = await command.getSegmentSha256({ url: hlsPlaylist.segmentsSha256Url, token })
  expect(sha256(segmentBody)).to.equal(shaBody[videoName][range], `Invalid sha256 result for ${videoName} range ${range}`)
}

export async function checkLiveSegmentHash (options: {
  server: PeerTubeServer
  baseUrlSegment: string
  videoUUID: string
  segmentName: string
  hlsPlaylist: VideoStreamingPlaylist
  withRetry?: boolean
  currentRetry?: number
}) {
  const { server, baseUrlSegment, videoUUID, segmentName, hlsPlaylist, withRetry = false, currentRetry = 1 } = options
  const command = server.streamingPlaylists

  try {
    const segmentBody = await command.getFragmentedSegment({ url: `${baseUrlSegment}/${videoUUID}/${segmentName}`, withRetry: false })
    const shaBody = await command.getSegmentSha256({ url: hlsPlaylist.segmentsSha256Url, withRetry: false })

    expect(sha256(segmentBody)).to.equal(shaBody[segmentName])
  } catch (err) {
    if (!withRetry || currentRetry > 10) throw err

    await wait(250)

    return checkLiveSegmentHash({
      ...options,

      withRetry,
      currentRetry: currentRetry + 1
    })
  }
}

export async function checkPlaylistInfohash (options: {
  video: VideoDetails
  sqlCommand: SQLCommand
  files: { resolution: { id: number } }[]
}) {
  const { sqlCommand, video, files } = options
  const hls = getHLS(video)

  const peerProtocolVersion = 'v2'

  for (const file of files) {
    const isAudioOnly = file.resolution.id === VideoResolution.H_NOVIDEO

    const str = generateSwarmId({
      peerProtocolVersion,
      streamType: isAudioOnly ? 'secondary' : 'main',
      videoUUID: video.uuid,
      resolution: isAudioOnly ? 0 : file.resolution.id
    })

    const infohash = generateP2PMediaLoaderHash(str)
    const dbInfohashes = await sqlCommand.getPlaylistInfohash(hls.id)

    expect(dbInfohashes).to.include(infohash)

    await checkTrackerInfohash(video.account.host, Buffer.from(infohash, 'ascii').toString('hex'))
  }
}

// ---------------------------------------------------------------------------

export async function checkResolutionsInMasterPlaylist (options: {
  server: PeerTubeServer
  playlistUrl: string
  resolutions: number[]

  framerates?: { [id: number]: number }
  token?: string
  transcoded?: boolean // default true
  withRetry?: boolean // default false
  splittedAudio?: boolean // default false
  hasAudio?: boolean // default true
  hasVideo?: boolean // default true
  hasCaptions?: boolean // default false
}) {
  const {
    server,
    playlistUrl,
    resolutions,
    framerates,
    token,
    hasAudio = true,
    hasVideo = true,
    splittedAudio = false,
    withRetry = false,
    transcoded = true,
    hasCaptions = false
  } = options

  const masterPlaylist = await server.streamingPlaylists.get({ url: playlistUrl, token, withRetry })

  for (const resolution of resolutions) {
    // Audio is always splitted in HLS playlist if needed
    if (resolutions.length > 1 && resolution === VideoResolution.H_NOVIDEO) continue

    const resolutionStr = hasVideo
      ? `,RESOLUTION=\\d+x${resolution}`
      : ''

    let regexp = `#EXT-X-STREAM-INF:BANDWIDTH=\\d+${resolutionStr}`

    const videoCodec = hasVideo
      ? `avc1.6400[0-f]{2}`
      : ''

    const audioCodec = hasAudio
      ? 'mp4a.40.2'
      : ''

    const codecs = [ videoCodec, audioCodec ].filter(c => !!c).join(',')

    const audioGroup = splittedAudio && hasAudio && hasVideo
      ? ',AUDIO="(group_Audio|audio)"'
      : ''

    if (transcoded) {
      const framerateRegex = framerates
        ? framerates[resolution]
        : '\\d+'

      if (!framerateRegex) throw new Error('Unknown framerate for resolution ' + resolution)

      regexp += `,(FRAME-RATE=${framerateRegex},)?CODECS="${codecs}"${audioGroup}`
    }

    if (hasCaptions) {
      regexp += `,SUBTITLES="subtitles"`
    }

    expect(masterPlaylist, masterPlaylist).to.match(new RegExp(`${regexp}`))
  }

  if (splittedAudio && hasAudio && hasVideo) {
    expect(masterPlaylist).to.match(
      new RegExp(
        `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="(group_Audio|audio)",NAME="(Audio|audio_0)"(,AUTOSELECT=YES)?,DEFAULT=YES(,CHANNELS="2")?,URI="[^.]*0.m3u8"`
      )
    )
  }

  const playlistsLength = masterPlaylist.split('\n').filter(line => line.startsWith('#EXT-X-STREAM-INF:BANDWIDTH='))
  const playlistsLengthShouldBe = resolutions.length === 1
    ? 1
    : resolutions.filter(r => r !== VideoResolution.H_NOVIDEO).length

  expect(playlistsLength).to.have.lengthOf(playlistsLengthShouldBe)
}

export async function checkCaptionsInMasterPlaylist (options: {
  server: PeerTubeServer
  playlistUrl: string
  captions: VideoCaption[]
  withRetry?: boolean
  token?: string
}) {
  const { server, playlistUrl, captions, withRetry, token } = options

  const masterPlaylist = await server.streamingPlaylists.get({ url: playlistUrl, token, withRetry })

  for (const caption of captions) {
    const toContain =
      `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subtitles",NAME="${caption.language.label}",DEFAULT=NO,AUTOSELECT=NO,FORCED=NO,` +
      `LANGUAGE="${caption.language.id}",URI="${basename(caption.m3u8Url)}"`

    expect(masterPlaylist, `Master content:\n${masterPlaylist}\n\nTo contain:\n${toContain}\n\n`).to.contain(toContain)
  }
}

export async function completeCheckHlsPlaylist (options: {
  servers: PeerTubeServer[]
  videoUUID: string
  hlsOnly: boolean

  splittedAudio?: boolean // default false

  hasAudio?: boolean // default true
  hasVideo?: boolean // default true

  resolutions?: number[]
  captions?: VideoCaption[]

  objectStorageBaseUrl?: string
}) {
  const { videoUUID, hlsOnly, captions = [], splittedAudio, hasAudio = true, hasVideo = true, objectStorageBaseUrl } = options

  const hlsResolutions = options.resolutions ?? [ 240, 360, 480, 720 ]
  const webVideoResolutions = [ ...hlsResolutions ]

  if (splittedAudio && hasAudio && !hlsResolutions.some(r => r === VideoResolution.H_NOVIDEO)) {
    hlsResolutions.push(VideoResolution.H_NOVIDEO)
  }

  for (const server of options.servers) {
    const video = await server.videos.getWithToken({ id: videoUUID })
    const isOrigin = video.account.host === server.host

    const requiresAuth = video.privacy.id === VideoPrivacy.PRIVATE || video.privacy.id === VideoPrivacy.INTERNAL

    const privatePath = requiresAuth
      ? 'private/'
      : ''
    const token = requiresAuth
      ? server.accessToken
      : undefined

    const baseUrl = `http://${video.account.host}`

    expect(video.streamingPlaylists).to.have.lengthOf(1)

    const hlsPlaylist = video.streamingPlaylists.find(p => p.type === VideoStreamingPlaylistType.HLS)
    expect(hlsPlaylist).to.not.be.undefined

    const hlsFiles = hlsPlaylist.files
    expect(hlsFiles).to.have.lengthOf(hlsResolutions.length)

    if (hlsOnly) expect(video.files).to.have.lengthOf(0)
    else expect(video.files).to.have.lengthOf(webVideoResolutions.length)

    // Check JSON files
    for (const resolution of hlsResolutions) {
      const file = hlsFiles.find(f => f.resolution.id === resolution)

      await checkHLSResolution({
        file,
        resolution,
        hasAudio,
        splittedAudio,
        isOrigin,
        objectStorageBaseUrl,
        requiresAuth,
        server,
        video,
        privatePath,
        baseUrl,
        token
      })
    }

    // Check captions
    for (const caption of captions) {
      await checkHLSCaption({ caption, objectStorageBaseUrl, video, privatePath, baseUrl, token })
    }

    // Check master playlist
    {
      await checkResolutionsInMasterPlaylist({
        server,
        token,
        playlistUrl: hlsPlaylist.playlistUrl,
        resolutions: hlsResolutions,
        hasAudio,
        hasVideo,
        splittedAudio,
        hasCaptions: captions.length !== 0
      })

      await checkCaptionsInMasterPlaylist({
        server,
        token,
        playlistUrl: hlsPlaylist.playlistUrl,
        captions
      })

      const masterPlaylist = await server.streamingPlaylists.get({ url: hlsPlaylist.playlistUrl, token })

      for (const resolution of hlsResolutions) {
        expect(masterPlaylist).to.contain(`${resolution}.m3u8`)
      }
    }

    // Check resolution playlists
    for (const resolution of hlsResolutions) {
      const file = hlsFiles.find(f => f.resolution.id === resolution)
      const playlistName = removeFragmentedMP4Ext(basename(file.fileUrl)) + '.m3u8'

      let url: string
      if (objectStorageBaseUrl && requiresAuth) {
        url = `${baseUrl}/object-storage-proxy/streaming-playlists/hls/${privatePath}${videoUUID}/${playlistName}`
      } else if (objectStorageBaseUrl) {
        url = `${objectStorageBaseUrl}hls/${videoUUID}/${playlistName}`
      } else {
        url = `${baseUrl}/static/streaming-playlists/hls/${privatePath}${videoUUID}/${playlistName}`
      }

      const subPlaylist = await server.streamingPlaylists.get({ url, token })

      expect(subPlaylist).to.match(new RegExp(`${uuidRegex}-${resolution}-fragmented.mp4`))
      expect(subPlaylist).to.contain(basename(file.fileUrl))
    }

    // Segment hash
    {
      let baseUrlAndPath: string
      if (objectStorageBaseUrl && requiresAuth) {
        baseUrlAndPath = `${baseUrl}/object-storage-proxy/streaming-playlists/hls/${privatePath}${videoUUID}`
      } else if (objectStorageBaseUrl) {
        baseUrlAndPath = `${objectStorageBaseUrl}hls/${videoUUID}`
      } else {
        baseUrlAndPath = `${baseUrl}/static/streaming-playlists/hls/${privatePath}${videoUUID}`
      }

      for (const resolution of hlsResolutions) {
        await checkSegmentHash({
          server,
          token,
          baseUrlPlaylist: baseUrlAndPath,
          baseUrlSegment: baseUrlAndPath,
          resolution,
          hlsPlaylist
        })
      }
    }

    // Info hashed
    if (isOrigin) {
      const sqlCommand = new SQLCommand(server)

      await checkPlaylistInfohash({ video: video, sqlCommand, files: hlsFiles })
      await sqlCommand.cleanup()
    }
  }
}

export async function checkVideoFileTokenReinjection (options: {
  server: PeerTubeServer
  videoUUID: string
  videoFileToken: string
  resolutions: number[]
  isLive: boolean
}) {
  const { server, resolutions, videoFileToken, videoUUID, isLive } = options

  const action = async () => {
    const video = await server.videos.getWithToken({ id: videoUUID })
    const hls = video.streamingPlaylists[0]

    const query = { videoFileToken, reinjectVideoFileToken: 'true' }
    const { text } = await makeRawRequest({ url: hls.playlistUrl, query, expectedStatus: HttpStatusCode.OK_200 })

    for (let i = 0; i < resolutions.length; i++) {
      const resolution = resolutions[i]

      const suffix = isLive
        ? i
        : `-${resolution}`

      expect(text).to.contain(`${suffix}.m3u8?videoFileToken=${videoFileToken}&reinjectVideoFileToken=true`)
    }

    const resolutionPlaylists = extractResolutionPlaylistUrls(hls.playlistUrl, text)
    expect(resolutionPlaylists).to.have.lengthOf(resolutions.length)

    for (const url of resolutionPlaylists) {
      const { text } = await makeRawRequest({ url, query, expectedStatus: HttpStatusCode.OK_200 })

      const extension = isLive
        ? '.ts'
        : '.mp4'

      expect(text).to.contain(`${extension}?videoFileToken=${videoFileToken}`)
      expect(text).not.to.contain(`reinjectVideoFileToken=true`)
    }
  }

  try {
    await action()
  } catch (err) {
    await wait(2000)

    await action()
  }
}

export function extractResolutionPlaylistUrls (masterPath: string, masterContent: string) {
  return masterContent.match(/[a-z0-9-]+\.m3u8(?:[?a-zA-Z0-9=&-]+)?/mg)
    .map(filename => join(dirname(masterPath), filename))
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function checkHLSResolution (options: {
  file: VideoFile & { playlistUrl: string }
  resolution: number
  hasAudio: boolean
  splittedAudio: boolean
  isOrigin: boolean
  objectStorageBaseUrl: string | undefined
  requiresAuth: boolean
  server: PeerTubeServer
  video: VideoDetails
  privatePath: string
  baseUrl: string
  token: string | undefined
}) {
  const {
    file,
    resolution,
    hasAudio,
    splittedAudio,
    isOrigin,
    objectStorageBaseUrl,
    requiresAuth,
    server,
    video,
    privatePath,
    baseUrl,
    token
  } = options

  expect(file).to.not.be.undefined

  if (file.resolution.id === VideoResolution.H_NOVIDEO) {
    expect(file.resolution.label).to.equal('Audio only')
    expect(file.hasAudio).to.be.true
    expect(file.hasVideo).to.be.false

    expect(file.height).to.equal(0)
    expect(file.width).to.equal(0)
  } else {
    expect(file.resolution.label).to.equal(`${resolution}p`)

    expect(file.hasVideo).to.be.true
    expect(file.hasAudio).to.equal(hasAudio && !splittedAudio)

    expect(Math.min(file.height, file.width)).to.equal(resolution)
    expect(Math.max(file.height, file.width)).to.be.greaterThan(resolution)
  }

  if (isOrigin) {
    if (objectStorageBaseUrl) {
      expect(file.storage).to.equal(FileStorage.OBJECT_STORAGE)
    } else {
      expect(file.storage).to.equal(FileStorage.FILE_SYSTEM)
    }
  } else {
    expect(file.storage).to.be.null
  }

  expect(file.magnetUri).to.have.lengthOf.above(2)
  await checkWebTorrentWorks(file.magnetUri)

  expect(file.playlistUrl).to.equal(file.fileUrl.replace(/-fragmented.mp4$/, '.m3u8'))

  const nameReg = `${uuidRegex}-${file.resolution.id}`

  const torrentOnObjectStorage = isOrigin && !!objectStorageBaseUrl

  if (torrentOnObjectStorage) {
    expect(file.torrentUrl).to.match(new RegExp(`^${getBucketBaseUrlFrom(objectStorageBaseUrl, 'torrents')}${nameReg}-hls.torrent$`))
  } else {
    expect(file.torrentUrl).to.match(new RegExp(`${server.url}/lazy-static/torrents/${nameReg}-hls.torrent`))
  }

  if (objectStorageBaseUrl && requiresAuth) {
    expect(file.fileUrl).to.match(
      new RegExp(
        `${server.url}/object-storage-proxy/streaming-playlists/hls/${privatePath}${video.uuid}/${nameReg}-fragmented.mp4`
      )
    )
  } else if (objectStorageBaseUrl) {
    expectStartWith(file.fileUrl, objectStorageBaseUrl)
  } else {
    expect(file.fileUrl).to.match(
      new RegExp(`${baseUrl}/static/streaming-playlists/hls/${privatePath}${video.uuid}/${nameReg}-fragmented.mp4`)
    )
  }

  await Promise.all([
    makeRawRequest({ url: file.torrentUrl, token: torrentOnObjectStorage ? undefined : token, expectedStatus: HttpStatusCode.OK_200 }),
    makeRawRequest({ url: file.metadataUrl, token, expectedStatus: HttpStatusCode.OK_200 }),
    makeRawRequest({ url: file.fileUrl, token, expectedStatus: HttpStatusCode.OK_200 })
  ])

  if (video.downloadEnabled) {
    await Promise.all([
      makeRawRequest({
        url: file.torrentDownloadUrl,
        token,
        // Local torrents are stored in object storage
        expectedStatus: isOrigin && objectStorageBaseUrl
          ? HttpStatusCode.FOUND_302
          : HttpStatusCode.OK_200
      }),
      makeRawRequest({
        url: file.fileDownloadUrl,
        token,
        expectedStatus: objectStorageBaseUrl
          ? HttpStatusCode.FOUND_302
          : HttpStatusCode.OK_200
      })
    ])
  }
}

async function checkHLSCaption (options: {
  caption: VideoCaption
  objectStorageBaseUrl: string | undefined
  video: VideoDetails
  privatePath: string
  baseUrl: string
  token: string | undefined
}) {
  const { caption, objectStorageBaseUrl, video, privatePath, baseUrl, token } = options

  expect(caption.fileUrl).to.exist
  expect(caption.m3u8Url).to.exist
  expect(basename(caption.m3u8Url)).to.equal(basename(caption.fileUrl).replace(/\.vtt$/, '.m3u8'))

  if (objectStorageBaseUrl) {
    expectStartWith(caption.m3u8Url, objectStorageBaseUrl)
  } else {
    const nameReg = basename(caption.fileUrl).replace(/\.vtt$/, '.m3u8')

    expect(caption.m3u8Url).to.match(
      new RegExp(`${baseUrl}/static/streaming-playlists/hls/${privatePath}${video.uuid}/${nameReg}`)
    )
  }

  await makeRawRequest({ url: caption.fileUrl, token, expectedStatus: HttpStatusCode.OK_200 })

  const { text } = await makeRawRequest({ url: caption.m3u8Url, token, expectedStatus: HttpStatusCode.OK_200 })
  expect(text).to.match(new RegExp(`^#EXTM3U`))
  expect(text).to.include(`#EXT-X-TARGETDURATION:${video.duration}`)
  expect(text).to.include(caption.fileUrl)
}
