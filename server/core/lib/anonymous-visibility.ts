import { VideoPlaylistPrivacy, VideoPrivacy } from '@peertube/peertube-models'
import { isUUIDValid } from '@server/helpers/custom-validators/misc.js'
import { MVideoPlaylist, MVideoWithBlacklistLight } from '@server/types/models/index.js'
import { BlocklistTargetAccount, getCachedMuteOfServer } from './blocklist.js'

export function isVideoPubliclyAvailable (options: {
  video: MVideoWithBlacklistLight
  urlParamId: string
}) {
  const { video, urlParamId } = options

  if (video.privacy === VideoPrivacy.PASSWORD_PROTECTED) return false

  return !video.requiresUserAuth({ urlParamId, checkBlacklist: true })
}

// Also hides videos of accounts or servers muted by the instance
export async function isVideoVisibleToAnonymous (options: {
  video: MVideoWithBlacklistLight & { VideoChannel: { Account: BlocklistTargetAccount } }
  urlParamId: string
}) {
  if (!isVideoPubliclyAvailable(options)) return false

  return !await getCachedMuteOfServer(options.video.VideoChannel.Account)
}

// ---------------------------------------------------------------------------

export function isPlaylistPubliclyAvailable (options: {
  playlist: Pick<MVideoPlaylist, 'privacy'>
  urlParamId: string
}) {
  const { playlist, urlParamId } = options

  if (playlist.privacy === VideoPlaylistPrivacy.PUBLIC) return true
  if (playlist.privacy === VideoPlaylistPrivacy.UNLISTED) return isUUIDValid(urlParamId)

  return false
}

// Also hides playlists of accounts or servers muted by the instance
export async function isPlaylistVisibleToAnonymous (options: {
  playlist: Pick<MVideoPlaylist, 'privacy'> & { OwnerAccount: BlocklistTargetAccount }
  urlParamId: string
}) {
  if (!isPlaylistPubliclyAvailable(options)) return false

  return !await getCachedMuteOfServer(options.playlist.OwnerAccount)
}
