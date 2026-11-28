import { FunctionProperties, PickWith, PickWithOpt } from '@peertube/peertube-typescript-utils'
import { VideoChannelModel } from '../../../models/video/video-channel.js'
import {
  MAccountAPI,
  MAccountActor,
  MAccountAudience,
  MAccountDefault,
  MAccountFormattable,
  MAccountId,
  MAccountIdActorId,
  MAccountLight,
  MAccountSummaryBlocks,
  MAccountSummaryFormattable,
  MAccountUrl,
  MAccountUserId
} from '../account/index.js'
import {
  MActor,
  MActorAPChannel,
  MActorAPI,
  MActorAccountChannelId,
  MActorAudience,
  MActorDefault,
  MActorDefaultBanner,
  MActorDefaultLight,
  MActorFormattable,
  MActorHost,
  MActorHostOnly,
  MActorId,
  MActorLight,
  MActorSummary,
  MActorSummaryFormattable,
  MActorUrl
} from '../actor/index.js'
import { MVideo } from './video.js'

type Use<K extends keyof VideoChannelModel, M> = PickWith<VideoChannelModel, K, M>

// ############################################################################

export type MChannel = Omit<VideoChannelModel, 'Actor' | 'Account' | 'Videos' | 'VideoPlaylists'>

// ############################################################################

export type MChannelId = Pick<MChannel, 'id'>

// ############################################################################

export type MChannelIdActor =
  & MChannelId
  & Use<'Actor', MActorAccountChannelId>

export type MChannelUserId =
  & Pick<MChannel, 'id' | 'accountId'>
  & Use<'Account', MAccountId & MAccountUserId>

export type MChannelAccountId =
  & Pick<MChannel, 'id' | 'accountId'>
  & Use<'Actor', MActorId>
  & Use<'Account', MAccountIdActorId>

export type MChannelAccountIdUrl =
  & Pick<MChannel, 'id' | 'accountId'>
  & Use<'Actor', MActorUrl & MActorId>
  & Use<'Account', MAccountIdActorId & MAccountUrl>

export type MChannelActor =
  & MChannel
  & Use<'Actor', MActor>

export type MChannelUrl = Use<'Actor', MActorUrl>
export type MChannelAudience = Use<'Actor', MActorAudience>
export type MChannelAccountAudience =
  & MChannelAudience
  & Use<'Account', MAccountAudience>

// Default scope
export type MChannelDefault =
  & MChannel
  & Use<'Actor', MActorDefault>

export type MChannelBannerDefault =
  & MChannel
  & Use<'Actor', MActorDefaultBanner>

// ############################################################################

// Not all association attributes

export type MChannelActorLight =
  & MChannel
  & Use<'Actor', MActorLight>

export type MChannelAccountLight =
  & MChannel
  & Use<'Actor', MActorDefaultLight>
  & Use<'Account', MAccountLight>

export type MChannelHost =
  & MChannel
  & Use<'Actor', MActorHost>

export type MChannelIdHost =
  & MChannelId
  & Use<'Actor', MActorHost>

export type MChannelHostOnly =
  & MChannelId
  & Use<'Actor', MActorHostOnly>

// ############################################################################

// Account associations

export type MChannelAccountActor =
  & MChannel
  & Use<'Account', MAccountActor>

export type MChannelBannerAccountDefault =
  & MChannel
  & Use<'Actor', MActorDefaultBanner>
  & Use<'Account', MAccountDefault>

export type MChannelAccountDefault =
  & MChannel
  & Use<'Actor', MActorDefault>
  & Use<'Account', MAccountDefault>

// ############################################################################

// Videos associations
export type MChannelVideos =
  & MChannel
  & Use<'Videos', MVideo[]>

// ############################################################################

// For API

export type MChannelSummary =
  & FunctionProperties<MChannel>
  & Pick<MChannel, 'id' | 'name' | 'description'>
  & Use<'Actor', MActorSummary>

export type MChannelSummaryAccount =
  & MChannelSummary
  & Use<'Account', MAccountSummaryBlocks>

export type MChannelAPI =
  & MChannel
  & Use<'Actor', MActorAPI>
  & Use<'Account', MAccountAPI>

// ############################################################################

// Format for API or AP object

export type MChannelSummaryFormattable =
  & FunctionProperties<MChannel>
  & Pick<MChannel, 'id' | 'name'>
  & Use<'Actor', MActorSummaryFormattable>

export type MChannelAccountSummaryFormattable =
  & MChannelSummaryFormattable
  & Use<'Account', MAccountSummaryFormattable>

export type MChannelFormattable =
  & FunctionProperties<MChannel>
  & Pick<MChannel, 'id' | 'name' | 'description' | 'createdAt' | 'updatedAt' | 'support' | 'accountId' | 'publicEmail' | 'defaultVideoSort'>
  & Use<'Actor', MActorFormattable>
  & PickWithOpt<VideoChannelModel, 'Account', MAccountFormattable>

export type MChannelAP =
  & Pick<MChannel, 'id' | 'name' | 'description' | 'support' | 'getClientUrl' | 'publicEmail' | 'defaultVideoSort'>
  & Use<'Actor', MActorAPChannel>
  & Use<'Account', MAccountUrl>
