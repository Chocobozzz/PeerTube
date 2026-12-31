import { Memoize } from '@server/helpers/memoize.js'
import { VideoPlaylistElementModel } from '../../video-playlist-element.js'
import { FormattableVideoTableAttributes } from '../video/formattable-video-table-attributes.js'

export class VideoPlaylistElementTableAttributes extends FormattableVideoTableAttributes {
  @Memoize()
  getElementAttributes () {
    return VideoPlaylistElementModel.getSQLAttributes('VideoPlaylistElementModel').join(', ')
  }

  @Memoize()
  getVideoBlacklistAttributes () {
    return '"Video->VideoBlacklist"."id" AS "Video.VideoBlacklist.id", ' +
      '"Video->VideoBlacklist"."reason" AS "Video.VideoBlacklist.reason", ' +
      '"Video->VideoBlacklist"."unfederated" AS "Video.VideoBlacklist.unfederated"'
  }

  @Memoize()
  getBlockedOwnerAttributes () {
    return '"Video->VideoChannel->Account->BlockedBy"."id" AS "Video.VideoChannel.Account.BlockedBy.id", ' +
      '"Video->VideoChannel->Account->Actor->Server->BlockedBy"."id" AS "Video.VideoChannel.Account.Actor.Server.BlockedBy.id"'
  }

  @Memoize()
  getUserHistoryAttributes () {
    return '"Video->UserVideoHistories"."id" AS "Video.UserVideoHistories.id", ' +
      '"Video->UserVideoHistories"."currentTime" AS "Video.UserVideoHistories.currentTime"'
  }
}
