import { pick } from '@peertube/peertube-core-utils'
import { ActorImageType, ChannelExportJSON } from '@peertube/peertube-models'
import { isPlayerChannelThemeSettingValid } from '@server/helpers/custom-validators/player-settings.js'
import {
  isVideoChannelDefaultVideoSortValid,
  isVideoChannelDescriptionValid,
  isVideoChannelDisplayNameValid,
  isVideoChannelPublicEmailValid,
  isVideoChannelSupportValid,
  isVideoChannelUsernameValid
} from '@server/helpers/custom-validators/video-channels.js'
import { runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { CONFIG } from '@server/initializers/config.js'
import { CONSTRAINTS_FIELDS } from '@server/initializers/constants.js'
import { JobQueue } from '@server/lib/job-queue/job-queue.js'
import { updateLocalActorImageFiles } from '@server/lib/local-actor.js'
import { createLocalVideoChannelWithoutKeys } from '@server/lib/video-channel.js'
import { PlayerSettingModel } from '@server/models/video/player-setting.js'
import { VideoChannelModel } from '@server/models/video/video-channel.js'
import { MChannelId } from '@server/types/models/index.js'
import { AbstractUserImporter } from './abstract-user-importer.js'

const logger = createLogger()

type SanitizedObject = Pick<
  ChannelExportJSON['channels'][0],
  'name' | 'displayName' | 'description' | 'support' | 'publicEmail' | 'defaultVideoSort' | 'playerSettings' | 'archiveFiles'
>

export class ChannelsImporter extends AbstractUserImporter<ChannelExportJSON, ChannelExportJSON['channels'][0], SanitizedObject> {
  protected getImportObjects (json: ChannelExportJSON) {
    return json.channels
  }

  protected sanitize (channelImportData: ChannelExportJSON['channels'][0]) {
    if (!isVideoChannelUsernameValid(channelImportData.name)) return undefined
    if (!isVideoChannelDisplayNameValid(channelImportData.displayName)) return undefined

    if (!isVideoChannelDescriptionValid(channelImportData.description)) channelImportData.description = null
    if (!isVideoChannelSupportValid(channelImportData.support)) channelImportData.support = null
    if (channelImportData.publicEmail && !isVideoChannelPublicEmailValid(channelImportData.publicEmail)) {
      channelImportData.publicEmail = null
    }

    // Use the default value if the archive doesn't have this field (older PeerTube version) or if it's invalid
    if (!isVideoChannelDefaultVideoSortValid(channelImportData.defaultVideoSort)) channelImportData.defaultVideoSort = undefined

    if (channelImportData.playerSettings) {
      if (!isPlayerChannelThemeSettingValid(channelImportData.playerSettings.theme)) channelImportData.playerSettings.theme = undefined
    }

    return pick(channelImportData, [
      'name',
      'displayName',
      'description',
      'support',
      'publicEmail',
      'defaultVideoSort',
      'playerSettings',
      'archiveFiles'
    ])
  }

  protected async importObject (channelImportData: SanitizedObject) {
    const account = this.user.Account
    const existingChannel = await VideoChannelModel.loadLocalByNameAndPopulateAccount(channelImportData.name)

    if (existingChannel) {
      logger.info(`Do not import channel ${existingChannel.name} that already exists on this PeerTube instance`)
    } else {
      const count = await VideoChannelModel.countByAccount(account.id)
      const maxChannels = CONFIG.VIDEO_CHANNELS.MAX_PER_USER
      if (count >= maxChannels) {
        throw new Error(`Cannot import channel ${channelImportData.name}: user cannot have more than ${maxChannels} channels`)
      }

      const videoChannelCreated = await runTransaction(async t => {
        return createLocalVideoChannelWithoutKeys(
          pick(channelImportData, [ 'displayName', 'name', 'description', 'support', 'publicEmail', 'defaultVideoSort' ]),
          account,
          t
        )
      })

      await this.importPlayerSettings(videoChannelCreated, channelImportData)

      await JobQueue.Instance.createJob({ type: 'actor-keys', payload: { actorId: videoChannelCreated.Actor.id } })

      for (const type of [ ActorImageType.AVATAR, ActorImageType.BANNER ]) {
        const relativePath = type === ActorImageType.AVATAR
          ? channelImportData.archiveFiles.avatar
          : channelImportData.archiveFiles.banner

        if (!relativePath) continue

        const absolutePath = this.getSafeArchivePathOrThrow(relativePath)
        if (!await this.isFileValidOrLog(absolutePath, CONSTRAINTS_FIELDS.ACTORS.IMAGE.FILE_SIZE.max)) continue

        await updateLocalActorImageFiles({
          accountOrChannel: videoChannelCreated,
          imagePhysicalFile: { path: absolutePath },
          type,
          sendActorUpdate: false
        })
      }

      logger.info('Video channel %s imported.', channelImportData.name)
    }

    return {
      duplicate: !!existingChannel
    }
  }

  private async importPlayerSettings (channel: MChannelId, channelImportData: SanitizedObject) {
    const playerSettings = channelImportData.playerSettings
    if (!playerSettings?.theme) return

    await PlayerSettingModel.create({
      theme: playerSettings.theme,
      channelId: channel.id
    })
  }
}
