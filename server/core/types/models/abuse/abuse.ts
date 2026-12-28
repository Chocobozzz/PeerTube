import { VideoAbuseModel } from '@server/models/abuse/video-abuse.js'
import { VideoCommentAbuseModel } from '@server/models/abuse/video-comment-abuse.js'
import { VideoCommentModel } from '@server/models/video/video-comment.js'
import { PickWith } from '@peertube/peertube-typescript-utils'
import { AbuseModel } from '../../../models/abuse/abuse.js'
import { MAccountFormattable, MAccountLight, MAccountSummary, MAccountUrl } from '../account/index.js'
import { MComment, MCommentOwner, MCommentVideo } from '../video/index.js'
import { MVideo, MVideoAccountLightBlacklist } from '../video/video.js'

type Use<K extends keyof AbuseModel, M> = PickWith<AbuseModel, K, M>
type UseVideoAbuse<K extends keyof VideoAbuseModel, M> = PickWith<VideoAbuseModel, K, M>
type UseCommentAbuse<K extends keyof VideoCommentAbuseModel, M> = PickWith<VideoCommentAbuseModel, K, M>

// ############################################################################

export type MAbuse = Omit<AbuseModel, 'VideoCommentAbuse' | 'VideoAbuse' | 'ReporterAccount' | 'FlaggedAccount' | 'toActivityPubObject'>

export type MVideoAbuse = Omit<VideoAbuseModel, 'Abuse' | 'Video'>

export type MCommentAbuse = Omit<VideoCommentAbuseModel, 'Abuse' | 'VideoComment'>

// ############################################################################

export type MVideoAbuseVideo =
  & MVideoAbuse
  & UseVideoAbuse<'Video', MVideo>

export type MVideoAbuseVideoFull =
  & MVideoAbuse
  & UseVideoAbuse<'Video', MVideoAccountLightBlacklist>

export type MVideoAbuseFormattable =
  & MVideoAbuse
  & UseVideoAbuse<
    'Video',
    Pick<
      MVideoAccountLightBlacklist,
      | 'id'
      | 'uuid'
      | 'name'
      | 'nsfw'
      | 'isBlacklisted'
      | 'VideoChannel'
      | 'Thumbnails'
      | 'getSmallestThumbnail'
      | 'getSmallestThumbnailStaticPath'
      | 'filterThumbnails'
    >
  >

// ############################################################################

export type MCommentAbuseAccount =
  & MCommentAbuse
  & UseCommentAbuse<'VideoComment', MCommentOwner>

export type MCommentAbuseAccountVideo =
  & MCommentAbuse
  & UseCommentAbuse<'VideoComment', MCommentOwner & PickWith<VideoCommentModel, 'Video', MVideo>>

export type MCommentAbuseFormattable =
  & MCommentAbuse
  & UseCommentAbuse<'VideoComment', MComment & PickWith<MCommentVideo, 'Video', Pick<MVideo, 'id' | 'uuid' | 'name'>>>

// ############################################################################

type MAbuseVideoSummary = Pick<MVideo, 'id' | 'uuid' | 'url' | 'name' | 'state'>

export type MAbuseId = Pick<AbuseModel, 'id'>

export type MAbuseFull =
  & MAbuse
  & Pick<AbuseModel, 'toActivityPubObject'>
  & Use<'ReporterAccount', MAccountLight>
  & Use<'FlaggedAccount', MAccountLight>
  & Use<'VideoAbuse', MVideoAbuseVideoFull>
  & Use<'VideoCommentAbuse', MCommentAbuseAccountVideo>

export type MAbuseSummary =
  & MAbuse
  & Use<'ReporterAccount', MAccountSummary>
  & Use<'FlaggedAccount', MAccountSummary>
  & Use<'VideoAbuse', MVideoAbuse & UseVideoAbuse<'Video', MAbuseVideoSummary>>
  & Use<
    'VideoCommentAbuse',
    & MCommentAbuse
    & UseCommentAbuse<
      'VideoComment',
      & Pick<MComment, 'id' | 'url' | 'text' | 'originCommentId' | 'getThreadId'>
      & PickWith<VideoCommentModel, 'Video', MAbuseVideoSummary>
    >
  >

// ############################################################################

// Format for API or AP object

export type MAbuseAdminFormattable =
  & MAbuse
  & Use<'ReporterAccount', MAccountFormattable>
  & Use<'FlaggedAccount', MAccountFormattable>
  & Use<'VideoAbuse', MVideoAbuseFormattable>
  & Use<'VideoCommentAbuse', MCommentAbuseFormattable>

export type MAbuseUserFormattable =
  & MAbuse
  & Use<'FlaggedAccount', MAccountFormattable>
  & Use<'VideoAbuse', MVideoAbuseFormattable>
  & Use<'VideoCommentAbuse', MCommentAbuseFormattable>

export type MAbuseAP =
  & MAbuse
  & Pick<AbuseModel, 'toActivityPubObject'>
  & Use<'ReporterAccount', MAccountUrl>
  & Use<'FlaggedAccount', MAccountUrl>
  & Use<'VideoAbuse', MVideoAbuseVideo>
  & Use<'VideoCommentAbuse', MCommentAbuseAccount>
