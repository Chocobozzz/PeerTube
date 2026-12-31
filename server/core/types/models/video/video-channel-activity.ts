import { FunctionProperties, PickWith } from '@peertube/peertube-typescript-utils'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import { VideoChannelModel } from '@server/models/video/video-channel.js'
import { VideoImportModel } from '@server/models/video/video-import.js'
import { MAccountSummaryFormattable } from '../account/account.js'
import { MActorUrl, MActorUsername } from '../actor/actor.js'
import { MChannelSync, MVideoImport, MVideoPlaylist } from './index.js'
import { MChannel } from './video-channel.js'
import { MVideo } from './video.js'

type Use<K extends keyof VideoChannelActivityModel, M> = PickWith<VideoChannelActivityModel, K, M>

export type MChannelActivity = Omit<
  VideoChannelActivityModel,
  'VideoChannel' | 'Account' | 'Video' | 'VideoPlaylist' | 'VideoChannelSync' | 'VideoImport'
>

export type MChannelActivityFormattable =
  & FunctionProperties<MChannelActivity>
  & MChannelActivity
  & Use<'VideoChannel', Pick<MChannel, 'id' | 'name'> & PickWith<VideoChannelModel, 'Actor', MActorUsername & MActorUrl>>
  & Use<'Account', MAccountSummaryFormattable>
  & Use<'Video', Pick<MVideo, 'id' | 'name' | 'uuid' | 'url' | 'isLive'>>
  & Use<'VideoPlaylist', Pick<MVideoPlaylist, 'id' | 'name' | 'uuid' | 'url'>>
  & Use<'VideoChannelSync', Pick<MChannelSync, 'id' | 'externalChannelUrl'>>
  & Use<
    'VideoImport',
    Pick<MVideoImport, 'id' | 'targetUrl'> & PickWith<VideoImportModel, 'Video', Pick<MVideo, 'id' | 'name' | 'uuid' | 'url'>>
  >
