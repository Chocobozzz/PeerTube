import { arrayify } from '@peertube/peertube-core-utils'
import {
  ActivityHashTagObject,
  ActivityMagnetUrlObject,
  ActivityPlaylistSegmentHashesObject,
  ActivityPlaylistUrlObject,
  ActivitySensitiveTagObject,
  ActivityTagObject,
  ActivityUrlObject,
  ActivityVideoFileMetadataUrlObject,
  ActivityVideoUrlObject,
  NSFWFlag,
  stringToNSFWFlag,
  VideoAudioTrackState,
  VideoEmbedPrivacyPolicy,
  VideoFileFormatFlag,
  VideoFileStream,
  VideoObject,
  VideoPrivacy,
  VideoResolution,
  VideoStreamingPlaylistType
} from '@peertube/peertube-models'
import { AttributesOnly } from '@peertube/peertube-typescript-utils'
import { hasAPPublic } from '@server/helpers/activity-pub-utils.js'
import { isActivityPubUrlValid } from '@server/helpers/custom-validators/activitypub/misc.js'
import { isAPVideoFileUrlMetadataObject } from '@server/helpers/custom-validators/activitypub/videos.js'
import { exists, isArray } from '@server/helpers/custom-validators/misc.js'
import { isVideoFileInfoHashValid } from '@server/helpers/custom-validators/videos.js'
import { generateImageFilename } from '@server/helpers/image-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { getExtFromMimetype } from '@server/helpers/video.js'
import { MIMETYPES, P2P_MEDIA_LOADER_PEER_VERSION } from '@server/initializers/constants.js'
import { generateTorrentFileName } from '@server/lib/paths.js'
import { VideoCaptionModel } from '@server/models/video/video-caption.js'
import { VideoFileModel } from '@server/models/video/video-file.js'
import { VideoStreamingPlaylistModel } from '@server/models/video/video-streaming-playlist.js'
import { FilteredModelAttributes } from '@server/types/index.js'
import {
  isStreamingPlaylist,
  MChannelId,
  MStreamingPlaylistVideo,
  MVideo,
  MVideoFile,
  MVideoId,
  MVideoLive,
  MVideoUUID
} from '@server/types/models/index.js'
import { decode as magnetUriDecode } from 'magnet-uri'
import { basename } from 'path'
import { getDurationFromActivityStream } from '../../activity.js'

const logger = createLogger()

export function getTagsFromObject (videoObject: VideoObject) {
  return videoObject.tag
    .filter(isAPHashTagObject)
    .map(t => t.name)
}

// ---------------------------------------------------------------------------

export function getFileAttributesFromUrl (
  videoOrPlaylist: MVideo | MStreamingPlaylistVideo,
  urls: (ActivityTagObject | ActivityUrlObject)[],
  oldFiles: MVideoFile[]
) {
  const fileUrlObjects = urls.filter(u => isAPVideoUrlObject(u))
  if (fileUrlObjects.length === 0) return []

  const metadataIndex = buildMetadataIndex(urls)
  const magnetIndex = buildMagnetIndex(urls)

  const result: { file: FilteredModelAttributes<VideoFileModel>, infoHash: string }[] = []

  // A video or a streaming playlist can only have one file per resolution/fps
  const resolutionFpsKeys = new Set<string>()

  for (const fileUrlObject of fileUrlObjects) {
    const resolution = Math.min(fileUrlObject.height ?? Infinity, fileUrlObject.width ?? Infinity)
    const fps = exists(fileUrlObject.fps) && fileUrlObject.fps >= 0
      ? fileUrlObject.fps
      : -1

    const resolutionFpsKey = `${resolution}-${fps}`
    if (resolutionFpsKeys.has(resolutionFpsKey)) {
      logger.debug(`Skipping remote file ${fileUrlObject.href} with duplicate resolution ${resolution} and fps ${fps}`)
      continue
    }
    resolutionFpsKeys.add(resolutionFpsKey)

    // Fetch associated metadata url, if any
    const metadata = findMetadata(metadataIndex, fileUrlObject)

    const extname = getExtFromMimetype(MIMETYPES.VIDEO.MIMETYPE_EXT, fileUrlObject.mediaType)

    const [ videoId, videoStreamingPlaylistId ] = isStreamingPlaylist(videoOrPlaylist)
      ? [ null, videoOrPlaylist.id ]
      : [ videoOrPlaylist.id, null ]

    const fileUrl = fileUrlObject.href
    const existingFile = oldFiles.find(f => f.fileUrl === fileUrl)
    const { torrentFilename, infoHash, torrentUrl } = getTorrentRelatedInfo({ videoOrPlaylist, magnetIndex, fileUrlObject, existingFile })

    const attribute: Partial<AttributesOnly<MVideoFile>> = {
      extname,
      resolution,

      size: fileUrlObject.size,
      fps,

      metadataUrl: metadata?.href,

      width: fileUrlObject.width,
      height: fileUrlObject.height,

      // Use the name of the remote file because we don't proxify video file requests
      filename: basename(fileUrl),
      fileUrl,

      torrentFilename,
      torrentUrl,

      formatFlags: buildFileFormatFlags(fileUrlObject, isStreamingPlaylist(videoOrPlaylist)),
      streams: buildFileStreams(fileUrlObject, resolution),

      // This is a video file owned by a video or by a streaming playlist
      videoId,
      videoStreamingPlaylistId
    }

    result.push({ file: attribute, infoHash })
  }

  return result
}

function buildFileFormatFlags (fileUrl: ActivityVideoUrlObject, isStreamingPlaylist: boolean) {
  const attachment = fileUrl.attachment || []

  const formatHints = attachment.filter(a => a.type === 'PropertyValue' && a.name === 'peertube_format_flag')
  if (formatHints.length === 0) {
    return isStreamingPlaylist
      ? VideoFileFormatFlag.FRAGMENTED
      : VideoFileFormatFlag.WEB_VIDEO
  }

  let formatFlags = VideoFileFormatFlag.NONE

  for (const hint of formatHints) {
    if (hint.value === 'fragmented') formatFlags |= VideoFileFormatFlag.FRAGMENTED
    else if (hint.value === 'web-video') formatFlags |= VideoFileFormatFlag.WEB_VIDEO
  }

  return formatFlags
}

function buildFileStreams (fileUrl: ActivityVideoUrlObject, resolution: number) {
  const attachment = fileUrl.attachment || []

  const formatHints = attachment.filter(a => a.type === 'PropertyValue' && a.name === 'ffprobe_codec_type')

  if (formatHints.length === 0) {
    if (resolution === VideoResolution.H_NOVIDEO) return VideoFileStream.AUDIO

    return VideoFileStream.VIDEO | VideoFileStream.AUDIO
  }

  let streams = VideoFileStream.NONE

  for (const hint of formatHints) {
    if (hint.value === 'audio') streams |= VideoFileStream.AUDIO
    else if (hint.value === 'video') streams |= VideoFileStream.VIDEO
  }

  return streams
}

// ---------------------------------------------------------------------------

export function getStreamingPlaylistAttributesFromObject (video: MVideoId & MVideoUUID, videoObject: VideoObject) {
  const playlistUrls = videoObject.url.filter(u => isAPStreamingPlaylistUrlObject(u))
  if (playlistUrls.length === 0) return []

  const result: {
    playlist: FilteredModelAttributes<VideoStreamingPlaylistModel>
    tags?: ActivityTagObject[]
    infoHashes: string[]
  }[] = []

  const audioTracks = getAudioTrackAttributesFromObject(videoObject)

  for (const playlistUrlObject of playlistUrls) {
    const segmentsSha256UrlObject = playlistUrlObject.tag.find(isAPPlaylistSegmentHashesUrlObject)

    const playlist = {
      type: VideoStreamingPlaylistType.HLS,

      playlistFilename: basename(playlistUrlObject.href),
      playlistUrl: playlistUrlObject.href,

      segmentsSha256Filename: segmentsSha256UrlObject?.href
        ? basename(segmentsSha256UrlObject.href)
        : null,

      segmentsSha256Url: segmentsSha256UrlObject?.href ?? null,
      p2pMediaLoaderPeerVersion: P2P_MEDIA_LOADER_PEER_VERSION,
      videoId: video.id
    }

    result.push({
      playlist,

      tags: playlistUrlObject.tag,

      // Persisted into the dedicated infohash table once the playlist is upserted (see setStreamingPlaylists)
      infoHashes: VideoStreamingPlaylistModel.buildP2PMediaLoaderInfoHashes({
        videoUUID: video.uuid,
        files: playlistUrlObject.tag
          .filter(u => isAPVideoUrlObject(u))
          .map(f => ({ resolution: Math.min(f.height ?? Infinity, f.width ?? Infinity) })),
        audioTracks
      })
    })
  }

  return result
}

export function getAudioTrackAttributesFromObject (videoObject: VideoObject) {
  return videoObject.audioTrack.map(audioTrack => {
    const file = audioTrack.url.find(u => u.mediaType === 'audio/mp4')
    const playlist = audioTrack.url.find(u => u.mediaType === 'application/x-mpegURL')

    return {
      language: audioTrack.identifier,
      label: audioTrack.name,
      state: VideoAudioTrackState.PUBLISHED,

      filename: basename(file.href),
      size: file.size,

      fileUrl: file.href,
      playlistUrl: playlist.href
    }
  })
}

export function getLiveAttributesFromObject (video: MVideoId, videoObject: VideoObject) {
  return {
    saveReplay: videoObject.liveSaveReplay,
    permanentLive: videoObject.permanentLive,
    latencyMode: videoObject.latencyMode,
    dvrWindow: getDurationFromActivityStream(videoObject.dvrWindow),
    videoId: video.id
  }
}
export function getLiveSchedulesAttributesFromObject (live: MVideoLive, videoObject: VideoObject) {
  const schedules = videoObject.schedules || []

  return schedules.map(s => ({
    liveVideoId: live.id,
    startAt: s.startDate
  }))
}

export function getCaptionAttributesFromObject (video: MVideoId, videoObject: VideoObject) {
  return videoObject.subtitleLanguage.map(c => {
    // This field is sanitized in validators
    const url = c.url

    const filename = VideoCaptionModel.generateCaptionName(c.identifier)

    return {
      videoId: video.id,
      filename,
      language: c.identifier,
      automaticallyGenerated: c.automaticallyGenerated === true,
      fileUrl: url.find(u => u.mediaType === 'text/vtt').href,
      m3u8Filename: VideoCaptionModel.generateM3U8Filename(filename),
      m3u8Url: url.find(u => u.mediaType === 'application/x-mpegURL')?.href,
      cached: false
    }
  })
}

export function getStoryboardAttributeFromObject (video: MVideoId, videoObject: VideoObject) {
  if (!isArray(videoObject.preview)) return undefined

  const storyboard = videoObject.preview.find(p => p.rel.includes('storyboard'))
  if (!storyboard) return undefined

  const url = arrayify(storyboard.url).find(u => MIMETYPES.IMAGE.MIMETYPE_EXT[u.mediaType])
  if (!url) return undefined

  return {
    // Derive the extension from the validated mediaType, not the remote URL
    filename: generateImageFilename(getExtFromMimetype(MIMETYPES.IMAGE.MIMETYPE_EXT, url.mediaType)),
    totalHeight: url.height,
    totalWidth: url.width,
    spriteHeight: url.tileHeight,
    spriteWidth: url.tileWidth,
    spriteDuration: getDurationFromActivityStream(url.tileDuration),
    fileUrl: url.href,
    videoId: video.id,
    cached: false
  }
}

export function getVideoAttributesFromObject (videoChannel: MChannelId, videoObject: VideoObject, to: string[] = []) {
  const privacy = hasAPPublic(to)
    ? VideoPrivacy.PUBLIC
    : VideoPrivacy.UNLISTED

  const language = videoObject.language?.identifier

  const category = videoObject.category
    ? parseInt(videoObject.category.identifier, 10)
    : undefined

  const licence = videoObject.licence
    ? parseInt(videoObject.licence.identifier, 10)
    : undefined

  const description = videoObject.content || null
  const support = videoObject.support || null

  return {
    name: videoObject.name,
    uuid: videoObject.uuid,
    url: videoObject.id,
    category,
    licence,
    language,
    description,
    support,

    nsfw: videoObject.sensitive,
    nsfwSummary: videoObject.sensitive
      ? (videoObject.summary ?? null)
      : null,
    nsfwFlags: videoObject.sensitive
      ? getNSFWFlags(videoObject.tag)
      : NSFWFlag.NONE,

    commentsPolicy: videoObject.commentsPolicy,

    recommendationScope: videoObject.recommendationScope,
    aiUsage: videoObject.aiUsage,
    commercialContent: videoObject.commercialContent,

    downloadEnabled: videoObject.downloadEnabled,
    waitTranscoding: videoObject.waitTranscoding,
    isLive: videoObject.isLiveBroadcast,
    state: videoObject.state,
    aspectRatio: videoObject.aspectRatio,
    channelId: videoChannel.id,
    duration: getDurationFromActivityStream(videoObject.duration),
    createdAt: new Date(videoObject.published),
    publishedAt: new Date(videoObject.published),

    originallyPublishedAt: videoObject.originallyPublishedAt
      ? new Date(videoObject.originallyPublishedAt)
      : null,

    inputFileUpdatedAt: videoObject.uploadDate
      ? new Date(videoObject.uploadDate)
      : null,

    embedPrivacyPolicy: videoObject.embedUrl
      ? VideoEmbedPrivacyPolicy.ALL_ALLOWED
      : VideoEmbedPrivacyPolicy.REMOTE_RESTRICTIONS,

    updatedAt: new Date(videoObject.updated),
    remoteUpdatedAt: new Date(videoObject.updated),
    views: videoObject.views,
    downloads: videoObject.downloads || 0,
    remote: true,
    privacy
  }
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

// Pre-built indexes so getFileAttributesFromUrl stays O(n) in the number of attacker-controlled url entries
function buildMetadataIndex (urls: (ActivityTagObject | ActivityUrlObject)[]) {
  const index = new Map<string, ActivityVideoFileMetadataUrlObject[]>()

  for (const url of urls) {
    if (!isAPVideoFileUrlMetadataObject(url)) continue

    const key = `${url.height}-${url.fps}`

    const existing = index.get(key)
    if (existing) existing.push(url)
    else index.set(key, [ url ])
  }

  return index
}

function findMetadata (
  metadataIndex: Map<string, ActivityVideoFileMetadataUrlObject[]>,
  fileUrlObject: ActivityVideoUrlObject
) {
  const candidates = metadataIndex.get(`${fileUrlObject.height}-${fileUrlObject.fps}`)
  if (!candidates) return undefined

  return candidates.find(u => u.rel.includes(fileUrlObject.mediaType))
}

function buildMagnetIndex (urls: (ActivityTagObject | ActivityUrlObject)[]) {
  const index = new Map<number, ActivityMagnetUrlObject>()

  for (const url of urls) {
    if (!isAPMagnetUrlObject(url)) continue

    if (!index.has(url.height)) index.set(url.height, url)
  }

  return index
}

function isAPVideoUrlObject (url: any): url is ActivityVideoUrlObject {
  return !!MIMETYPES.AP_VIDEO.MIMETYPE_EXT[url.mediaType]
}

function isAPStreamingPlaylistUrlObject (url: any): url is ActivityPlaylistUrlObject {
  return url?.mediaType === 'application/x-mpegURL'
}

function isAPPlaylistSegmentHashesUrlObject (tag: any): tag is ActivityPlaylistSegmentHashesObject {
  return tag?.name === 'sha256' && tag.type === 'Link' && tag.mediaType === 'application/json'
}

function isAPMagnetUrlObject (url: any): url is ActivityMagnetUrlObject {
  return url?.mediaType === 'application/x-bittorrent;x-scheme-handler/magnet'
}

function isAPHashTagObject (tag: any): tag is ActivityHashTagObject {
  return tag?.type === 'Hashtag'
}

function isAPSensitiveTagObject (tag: any): tag is ActivitySensitiveTagObject {
  return tag?.type === 'SensitiveTag'
}

function getTorrentRelatedInfo (options: {
  videoOrPlaylist: MVideo | MStreamingPlaylistVideo
  magnetIndex: Map<number, ActivityMagnetUrlObject>
  fileUrlObject: ActivityVideoUrlObject
  existingFile?: MVideoFile
}) {
  const { magnetIndex, fileUrlObject, videoOrPlaylist, existingFile } = options

  // Fetch associated magnet uri
  const magnet = magnetIndex.get(fileUrlObject.height)

  if (!magnet) {
    return {
      torrentUrl: null,
      torrentFilename: null,
      infoHash: null
    }
  }

  const magnetParsed = magnetUriDecode(magnet.href)
  if (magnetParsed && isVideoFileInfoHashValid(magnetParsed.infoHash) === false) {
    throw new Error('Info hash is not valid in magnet URI ' + magnet.href)
  }

  const xs = Array.isArray(magnetParsed.xs)
    ? magnetParsed.xs[0]
    : magnetParsed.xs

  const torrentUrl = isActivityPubUrlValid(xs)
    ? xs
    : null

  return {
    torrentUrl,

    // Use our own torrent name since we proxify torrent requests
    torrentFilename: existingFile?.torrentFilename ?? generateTorrentFileName(videoOrPlaylist, fileUrlObject.height),

    infoHash: magnetParsed.infoHash
  }
}

function getNSFWFlags (tags: ActivityTagObject[]) {
  return tags.filter(t => isAPSensitiveTagObject(t))
    .map(t => stringToNSFWFlag(t.name))
    .filter(t => !!t)
    .reduce((acc, t) => acc | t, 0)
}
