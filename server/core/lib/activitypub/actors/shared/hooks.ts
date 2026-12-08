import { ActivityPubActor } from '@peertube/peertube-models'
import { isChannelActor } from '@server/helpers/actors.js'
import { createLogger } from '@server/helpers/logger.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { PluginManager } from '@server/lib/plugins/plugin-manager.js'
import { AccountModel } from '@server/models/account/account.js'
import { VideoChannelModel } from '@server/models/video/video-channel.js'
import { MAccount, MActorFull, MChannel } from '@server/types/models/index.js'

const logger = createLogger('ap', 'actor')

export function buildRemoteActorProfile (actor: MActorFull, accountOrChannel: MAccount | MChannel) {
  const channel = accountOrChannel instanceof VideoChannelModel
    ? accountOrChannel as MChannel
    : undefined

  return {
    preferredUsername: actor.preferredUsername,
    name: accountOrChannel.name,
    description: accountOrChannel.description ?? null,
    support: channel?.support ?? null,
    publicEmail: channel?.publicEmail ?? null,
    avatars: (actor.Avatars || []).map(i => i.fileUrl).sort(),
    banners: (actor.Banners || []).map(i => i.fileUrl).sort()
  }
}

// Must be called after the commit of the transaction that created/updated the actor
export async function runRemoteActorHook (options: {
  actor: MActorFull
  actorObject: ActivityPubActor
  event: 'created' | 'updated'
}) {
  const { actor, actorObject, event } = options

  try {
    if (isChannelActor(actor.type)) {
      const hookName = event === 'created'
        ? 'action:activity-pub.remote-video-channel.created'
        : 'action:activity-pub.remote-video-channel.updated'

      if (!PluginManager.Instance.hasHook(hookName)) return

      const videoChannel = await VideoChannelModel.loadAndPopulateAccount(actor.VideoChannel.id)
      if (!videoChannel) return

      Hooks.runAction(hookName, { videoChannel, actorAPObject: actorObject })

      return
    }

    if (!actor.Account) return

    const hookName = event === 'created'
      ? 'action:activity-pub.remote-account.created'
      : 'action:activity-pub.remote-account.updated'

    if (!PluginManager.Instance.hasHook(hookName)) return

    const account = await AccountModel.load(actor.Account.id)
    if (!account) return

    Hooks.runAction(hookName, { account, actorAPObject: actorObject })
  } catch (err) {
    logger.error(`Cannot run ${event} plugin hook of remote actor ${actor.url}`, { err })
  }
}
