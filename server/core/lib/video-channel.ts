import { VideoChannelCreate } from '@peertube/peertube-models'
import * as Sequelize from 'sequelize'
import { VideoChannelModel } from '../models/video/video-channel.js'
import { VideoModel } from '../models/video/video.js'
import { MAccountId, MChannelId } from '../types/models/index.js'
import { getLocalVideoChannelActivityPubUrl } from './activitypub/url.js'
import { scheduleVideoFederation } from './activitypub/videos/index.js'
import { buildActorInstance } from './local-actor.js'

export async function createLocalVideoChannel (options: {
  body: VideoChannelCreate
  account: MAccountId
  // Generate them before the transaction
  keys: { publicKey: string, privateKey: string }
  transaction: Sequelize.Transaction
}) {
  const { body, account, keys, transaction: t } = options

  const channel = await VideoChannelModel.create({
    name: body.displayName,
    description: body.description,
    support: body.support,
    publicEmail: body.publicEmail,
    accountId: account.id
  }, { transaction: t })

  const url = getLocalVideoChannelActivityPubUrl(body.name)
  const actor = buildActorInstance('Group', url, body.name)
  actor.videoChannelId = channel.id
  actor.publicKey = keys.publicKey
  actor.privateKey = keys.privateKey
  await actor.save({ transaction: t })

  // No need to send this empty video channel to followers
  return Object.assign(channel, { Actor: actor })
}

export async function federateAllVideosOfChannel (videoChannel: MChannelId) {
  const videos = await VideoModel.listForFederationFromChannel({ videoChannel, count: 1000 })

  for (const video of videos) {
    scheduleVideoFederation({ video })
  }
}
