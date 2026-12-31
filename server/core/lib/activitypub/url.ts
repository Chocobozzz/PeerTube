import { buildSUUID } from '@peertube/peertube-node-utils'
import { REMOTE_SCHEME, WEBSERVER } from '../../initializers/constants.js'
import {
  MAbuseSummary,
  MAbuseId,
  MActor,
  MActorFollow,
  MActorId,
  MActorUrl,
  MCommentId,
  MLocalVideoViewer,
  MVideoId,
  MVideoPlaylistElement,
  MVideoUUID,
  MVideoUrl,
  MVideoWithHost
} from '../../types/models/index.js'
import { MVideoPlaylist, MVideoPlaylistUUID } from '../../types/models/video/video-playlist.js'
import { MStreamingPlaylist } from '../../types/models/video/video-streaming-playlist.js'

export function getLocalVideoActivityPubUrl (video: MVideoUUID) {
  return WEBSERVER.URL + '/videos/watch/' + video.uuid
}

export function getLocalVideoPlaylistActivityPubUrl (videoPlaylist: MVideoPlaylist) {
  return WEBSERVER.URL + '/video-playlists/' + videoPlaylist.uuid
}

export function getLocalVideoPlaylistElementActivityPubUrl (playlist: MVideoPlaylistUUID, element: MVideoPlaylistElement) {
  return WEBSERVER.URL + '/video-playlists/' + playlist.uuid + '/videos/' + element.id
}

export function getLocalVideoCacheStreamingPlaylistActivityPubUrl (video: MVideoUUID, playlist: MStreamingPlaylist) {
  return `${WEBSERVER.URL}/redundancy/streaming-playlists/${playlist.getStringType()}/${video.uuid}`
}

export function getLocalVideoCommentActivityPubUrl (video: MVideoUUID, videoComment: MCommentId) {
  return WEBSERVER.URL + '/videos/watch/' + video.uuid + '/comments/' + videoComment.id
}

export function getLocalVideoChannelActivityPubUrl (videoChannelName: string) {
  return WEBSERVER.URL + '/video-channels/' + videoChannelName
}

export function getLocalChannelPlayerSettingsActivityPubUrl (videoChannelName: string) {
  return WEBSERVER.URL + '/video-channels/' + videoChannelName + '/player-settings'
}

export function getLocalAccountActivityPubUrl (accountName: string) {
  return WEBSERVER.URL + '/accounts/' + accountName
}

export function getLocalAbuseActivityPubUrl (abuse: MAbuseId) {
  return WEBSERVER.URL + '/admin/abuses/' + abuse.id
}

export function getLocalVideoViewActivityPubUrl (byActor: MActorUrl, video: MVideoId, viewerIdentifier: string) {
  return byActor.url + '/views/videos/' + video.id + '/' + viewerIdentifier
}

export function getLocalVideoViewerActivityPubUrl (stats: Pick<MLocalVideoViewer, 'uuid'>) {
  return WEBSERVER.URL + '/videos/local-viewer/' + stats.uuid
}

export function getVideoLikeActivityPubUrlByLocalActor (byActor: MActorUrl, video: MVideoId) {
  return byActor.url + '/likes/' + video.id
}

export function getVideoDislikeActivityPubUrlByLocalActor (byActor: MActorUrl, video: MVideoId) {
  return byActor.url + '/dislikes/' + video.id
}

export function getLocalVideoSharesActivityPubUrl (video: MVideoUrl) {
  return video.url + '/announces'
}

export function getLocalVideoCommentsActivityPubUrl (video: MVideoUrl) {
  return video.url + '/comments'
}

export function getLocalVideoChaptersActivityPubUrl (video: MVideoUrl) {
  return video.url + '/chapters'
}

export function getLocalVideoPlayerSettingsActivityPubUrl (video: MVideoUrl) {
  return video.url + '/player-settings'
}

export function getLocalVideoLikesActivityPubUrl (video: MVideoUrl) {
  return video.url + '/likes'
}

export function getLocalVideoDislikesActivityPubUrl (video: MVideoUrl) {
  return video.url + '/dislikes'
}

export function getLocalActorFollowActivityPubUrl (follower: MActor, following: MActorId) {
  return follower.url + '/follows/' + following.id
}

export function getLocalActorFollowAcceptActivityPubUrl (actorFollow: MActorFollow) {
  return WEBSERVER.URL + '/accepts/follows/' + actorFollow.id
}

export function getLocalActorFollowRejectActivityPubUrl () {
  return WEBSERVER.URL + '/rejects/follows/' + new Date().toISOString()
}

export function getLocalVideoAnnounceActivityPubUrl (byActor: MActorId, video: MVideoUrl) {
  return video.url + '/announces/' + byActor.id
}

export function getDeleteActivityPubUrl (originalUrl: string) {
  return originalUrl + '/delete'
}

export function getUpdateActivityPubUrl (originalUrl: string, updatedAt: string) {
  return originalUrl + '/updates/' + updatedAt
}

export function getUndoActivityPubUrl (originalUrl: string) {
  return originalUrl + '/undo'
}

export function getLocalActorPlayerSettingsActivityPubUrl (actor: MActorUrl) {
  return actor.url + '/player-settings'
}

export function getLocalApproveReplyActivityPubUrl (video: MVideoUUID, comment: MCommentId) {
  return getLocalVideoCommentActivityPubUrl(video, comment) + '/approve-reply'
}

export function getDownloadsActivityPubUrl (byActor: MActorUrl, video: MVideoId) {
  return byActor.url + '/downloads/videos/' + video.id + '/' + buildSUUID()
}

export function getVideoStatisticsActivityPubUrl (byActor: MActorUrl) {
  return byActor.url + '/video-statistics'
}

export function getUpdateVideoStatisticsActivityPubUrl (byActor: MActorUrl) {
  return getVideoStatisticsActivityPubUrl(byActor) + '/updates/' + buildSUUID()
}

// ---------------------------------------------------------------------------

// Try to fetch target URL
// If it doesn't exist anymore use abuse URL
export function getAbuseIdentifier (abuse: MAbuseSummary) {
  return abuse.VideoAbuse?.Video?.url ||
    abuse.VideoCommentAbuse?.VideoComment?.url ||
    abuse.FlaggedAccount?.Actor?.url ||
    abuse.id + ''
}

// ---------------------------------------------------------------------------

export function buildRemoteUrl (video: MVideoWithHost, path: string, scheme?: string) {
  if (!scheme) scheme = REMOTE_SCHEME.HTTP

  const host = video.VideoChannel.Actor.Server.host

  return scheme + '://' + host + path
}

// ---------------------------------------------------------------------------

export function checkUrlsSameHost (url1: string, url2: string) {
  const idHost = new URL(url1).host
  const actorHost = new URL(url2).host

  return idHost?.toLowerCase() === actorHost?.toLowerCase()
}

export function isLocalUrl (url: string) {
  try {
    return new URL(url).host?.toLowerCase() === WEBSERVER.HOST.toLowerCase()
  } catch {
    return false
  }
}
