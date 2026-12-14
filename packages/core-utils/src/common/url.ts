import { Video, VideoPlaylist } from '@peertube/peertube-models'
import { secondsToTime } from './date.js'

function addQueryParams (url: string, params: { [id: string]: string }, baseUrl?: string) {
  const objUrl = new URL(url, baseUrl)

  for (const key of Object.keys(params)) {
    objUrl.searchParams.append(key, params[key])
  }

  return objUrl.toString()
}

function removeQueryParams (url: string, baseUrl?: string) {
  const objUrl = new URL(url, baseUrl)

  objUrl.searchParams.forEach((_v, k) => objUrl.searchParams.delete(k))

  return objUrl.toString()
}

// Hide the secrets of object storage pre-signed URLs (S3 signature v4) in a text (logs...)
function redactSignedUrls (text: string) {
  if (!text) return text

  return text.replace(/(X-Amz-(?:Signature|Credential|Security-Token)=)[^&\s'"]+/gi, '$1REDACTED')
}

function redactRTMPStreamKeys (text: string) {
  if (!text) return text

  return text.replace(/(rtmps?:\/\/[^/\s'"]+\/[^/\s'"]+\/)[^\s'"?/:]+/gi, '$1REDACTED')
}

// Hide the credentials of URLs (user:password@host, of proxies...)
function redactUrlCredentials (text: string) {
  if (!text) return text

  // Greedy so a password containing an unencoded "@" is entirely hidden: the host cannot contain one
  // Quotes are allowed (including shell escaped ones in commands), but not "/", "?", "#" or whitespace
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/?#]+@/gi, '$1REDACTED@')
}

function redactUrlSecrets (text: string) {
  return redactUrlCredentials(redactRTMPStreamKeys(redactSignedUrls(text)))
}

function queryParamsToObject (entries: URLSearchParams) {
  const result: { [id: string]: string | number | boolean } = {}

  for (const [ key, value ] of entries) {
    result[key] = value
  }

  return result
}

// ---------------------------------------------------------------------------

function buildDownloadFilesUrl (options: {
  baseUrl: string
  videoUUID: string
  videoFiles: number[]
  videoFileToken?: string
  extension?: string
}) {
  const { baseUrl, videoFiles, videoUUID, videoFileToken, extension = '' } = options

  let url = `${baseUrl}/download/videos/generate/${videoUUID}${extension}?`
  url += videoFiles.map(f => 'videoFileIds=' + f).join('&')

  if (videoFileToken) url += `&videoFileToken=${videoFileToken}`

  return url
}

function buildPlaylistLink (playlist: Pick<VideoPlaylist, 'shortUUID'>, base?: string) {
  return (base ?? window.location.origin) + buildPlaylistWatchPath(playlist)
}

function buildPlaylistWatchPath (playlist: Pick<VideoPlaylist, 'shortUUID'>) {
  return '/w/p/' + playlist.shortUUID
}

function buildVideoWatchPath (video: Pick<Video, 'shortUUID'>) {
  return '/w/' + video.shortUUID
}

function buildVideoLink (video: Pick<Video, 'shortUUID'>, base?: string) {
  return (base ?? window.location.origin) + buildVideoWatchPath(video)
}

function buildPlaylistEmbedPath (playlist: Partial<Pick<VideoPlaylist, 'shortUUID' | 'uuid'>>) {
  return '/video-playlists/embed/' + (playlist.shortUUID || playlist.uuid)
}

function buildPlaylistEmbedLink (playlist: Partial<Pick<VideoPlaylist, 'shortUUID' | 'uuid'>>, base?: string) {
  return (base ?? window.location.origin) + buildPlaylistEmbedPath(playlist)
}

function buildVideoEmbedPath (video: Partial<Pick<Video, 'shortUUID' | 'uuid'>>) {
  return '/videos/embed/' + (video.shortUUID || video.uuid)
}

function buildVideoEmbedLink (video: Partial<Pick<Video, 'shortUUID' | 'uuid'>>, base?: string) {
  return (base ?? window.location.origin) + buildVideoEmbedPath(video)
}

function decorateVideoLink (options: {
  url: string

  startTime?: number
  stopTime?: number

  subtitle?: string

  loop?: boolean
  autoplay?: boolean
  muted?: boolean

  // Embed options
  title?: boolean
  warningTitle?: boolean

  controls?: boolean
  controlBar?: boolean

  peertubeLink?: boolean
  p2p?: boolean
  api?: boolean

  version?: number
}) {
  const { url } = options

  const params = new URLSearchParams()

  if (options.startTime !== undefined && options.startTime !== null) {
    const startTimeInt = Math.floor(options.startTime)
    params.set('start', secondsToTime(startTimeInt))
  }

  if (options.stopTime) {
    const stopTimeInt = Math.floor(options.stopTime)
    params.set('stop', secondsToTime(stopTimeInt))
  }

  if (options.subtitle) params.set('subtitle', options.subtitle)

  if (options.loop === true) params.set('loop', '1')
  if (options.autoplay === true) params.set('autoplay', '1')
  if (options.muted === true) params.set('muted', '1')
  if (options.title === false) params.set('title', '0')
  if (options.warningTitle === false) params.set('warningTitle', '0')

  if (options.controls === false) params.set('controls', '0')
  if (options.controlBar === false) params.set('controlBar', '0')

  if (options.peertubeLink === false) params.set('peertubeLink', '0')
  if (options.p2p !== undefined) params.set('p2p', options.p2p ? '1' : '0')
  if (options.api !== undefined) params.set('api', options.api ? '1' : '0')

  if (options.version !== undefined) params.set('v', options.version + '')

  return buildUrl(url, params)
}

function decoratePlaylistLink (options: {
  url: string

  playlistPosition?: number
}) {
  const { url } = options

  const params = new URLSearchParams()

  if (options.playlistPosition) params.set('playlistPosition', '' + options.playlistPosition)

  return buildUrl(url, params)
}

// ---------------------------------------------------------------------------

export {
  addQueryParams,
  buildDownloadFilesUrl,
  buildPlaylistEmbedLink,
  buildPlaylistEmbedPath,
  buildPlaylistLink,
  buildPlaylistWatchPath,
  buildVideoEmbedLink,
  buildVideoEmbedPath,
  buildVideoLink,
  buildVideoWatchPath,
  decoratePlaylistLink,
  decorateVideoLink,
  queryParamsToObject,
  redactRTMPStreamKeys,
  redactSignedUrls,
  redactUrlCredentials,
  redactUrlSecrets,
  removeQueryParams
}

function buildUrl (url: string, params: URLSearchParams) {
  let hasParams = false
  params.forEach(() => {
    hasParams = true
  })

  if (hasParams) return url + '?' + params.toString()

  return url
}
