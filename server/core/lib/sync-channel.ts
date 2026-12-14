import { StreamSyncState, VideoImportState } from '@peertube/peertube-models'
import { createLogger } from '@server/helpers/logger.js'
import { YoutubeDlImportError, YoutubeDlImportErrorCode, YoutubeDLWrapper } from '@server/helpers/youtube-dl/index.js'
import { getYoutubeDLCookiesPathIfEnabled } from '@server/lib/youtube-dl-cookies.js'
import { CONFIG } from '@server/initializers/config.js'
import { buildYoutubeDLImport } from '@server/lib/video-pre-import.js'
import { UserModel } from '@server/models/user/user.js'
import { VideoImportModel } from '@server/models/video/video-import.js'
import { MChannelAccountDefault, MChannelSync } from '@server/types/models/index.js'
import { CreateJobTypeAndPayload, JobQueue } from './job-queue/index.js'
import { ServerConfigManager } from './server-config-manager.js'
import { buildRetryImportJob } from './video-post-import.js'
import { getLeastPrivatePrivacy } from './video.js'

const logger = createLogger('channel-synchronization')

export async function synchronizeChannel (options: {
  channel: MChannelAccountDefault
  externalChannelUrl: string
  videosCountLimit: number
  channelSync?: MChannelSync
  skipPublishedBeforeOrEq?: Date
}) {
  const { channel, externalChannelUrl, videosCountLimit, skipPublishedBeforeOrEq, channelSync } = options
  const channelUsername = channel.Actor.preferredUsername

  if (channelSync) {
    channelSync.state = StreamSyncState.PROCESSING
    channelSync.lastSyncAt = new Date()
    await channelSync.save()
  }

  // Inner functions (skipImport, buildYoutubeDLImport...) inherit these tags without having to inject them
  return logger.withContext([ externalChannelUrl, channelUsername ], async () => {
    try {
      const user = await UserModel.loadByChannelActorId(channel.Actor.id)
      const youtubeDL = new YoutubeDLWrapper(
        externalChannelUrl,
        ServerConfigManager.Instance.getEnabledResolutions('vod'),
        CONFIG.TRANSCODING.ALWAYS_TRANSCODE_ORIGINAL_RESOLUTION,
        await getYoutubeDLCookiesPathIfEnabled()
      )

      const targetUrls = await youtubeDL.getInfoForListImport({
        userLanguage: user.getLanguage(),
        latestVideosCount: videosCountLimit
      })

      logger.info(`Fetched ${targetUrls.length} candidate URLs.`, { targetUrls })

      const children: CreateJobTypeAndPayload[] = []
      // Ids of video imports already persisted in DB
      // If job creation fails, these must be reverted to FAILED so they are picked up by the retry mechanism instead of staying stuck
      const touchedVideoImportIds: number[] = []

      let buildJobErrors = 0
      let stoppedByRateLimit = false
      let lastAttemptedPublishedAt: Date | undefined

      for (const targetUrl of targetUrls) {
        logger.debug(`Import candidate: ${targetUrl}`)

        try {
          if (await skipImport({ channel, channelSync, targetUrl })) continue

          const { job, videoImport } = await buildYoutubeDLImport({
            user,
            channel,
            targetUrl,
            channelSync,
            fromChannelImport: true,
            skipPublishedBeforeOrEq,
            importDataOverride: {
              privacy: channelSync?.videoPrivacy || getLeastPrivatePrivacy(),
              support: channel.support
            }
          })

          children.push(job)

          if (videoImport.Video?.originallyPublishedAt) {
            lastAttemptedPublishedAt = videoImport.Video.originallyPublishedAt
          }
          touchedVideoImportIds.push(videoImport.id)
        } catch (err) {
          if (err instanceof YoutubeDlImportError) {
            // Before the skipped videos: a rate limited video must be retried by the next synchronization
            if (err.isRateLimitError()) {
              logger.info(`Stopping synchronization due to rate limit error in channel ${channelUsername}.`, { err })
              stoppedByRateLimit = true
              break
            }

            if (
              err.code === YoutubeDlImportErrorCode.SKIP_PUBLICATION_DATE ||
              err.code === YoutubeDlImportErrorCode.IS_LIVE ||
              err.isUnavailableVideoError() ||
              err.isAgeLimitError() ||
              err.isRemovedVideoError()
            ) {
              continue
            }
          }

          buildJobErrors++

          logger.error(`Cannot build import for ${targetUrl} in channel ${channelUsername}`, { err })
        }
      }

      if (channelSync) {
        // Remember how far we got so we retry a full sync next time
        if (stoppedByRateLimit) {
          channelSync.fullSyncCutoffAt = lastAttemptedPublishedAt ?? buildRateLimitCutoff(skipPublishedBeforeOrEq)
        } else {
          // Not interrupted, reset full sync date
          channelSync.fullSyncCutoffAt = null
        }

        await channelSync.save()

        // Retry failed imports from this sync (if any)
        const failed = await VideoImportModel.listFailedBySyncId({ channelSyncId: channelSync.id })
        for (const videoImport of failed) {
          logger.info(`Retrying failed video import (id: ${videoImport.id}) for channel "${channel.Actor.preferredUsername}"`)

          children.push(await buildRetryImportJob(videoImport))
          touchedVideoImportIds.push(videoImport.id)
        }
      }

      // Will update the channel sync status
      const parent: CreateJobTypeAndPayload = {
        type: 'after-video-channel-import',
        payload: {
          channelSyncId: channelSync?.id,
          buildJobErrors,
          rateLimited: stoppedByRateLimit
        }
      }

      try {
        await JobQueue.Instance.createJobWithChildren(parent, children)
      } catch (err) {
        try {
          await VideoImportModel.updateStateByIds(touchedVideoImportIds, VideoImportState.FAILED, 'Failed to create the video import job')
        } catch (updateErr) {
          logger.error(`Failed to update state of video imports to FAILED after failing to create the video import job`, {
            updateErr
          })
        }

        throw err
      }
    } catch (err) {
      logger.error(`Failed to import ${externalChannelUrl} in channel ${channelUsername}`, { err })

      if (channelSync) {
        if (err instanceof YoutubeDlImportError && err.isRateLimitError()) {
          channelSync.state = StreamSyncState.RATE_LIMITED
          channelSync.fullSyncCutoffAt = buildRateLimitCutoff(skipPublishedBeforeOrEq)
        } else {
          channelSync.state = StreamSyncState.FAILED
        }

        await channelSync.save()
      }
    }
  })
}

// ---------------------------------------------------------------------------

function buildRateLimitCutoff (skipPublishedBeforeOrEq: Date | undefined) {
  return skipPublishedBeforeOrEq ?? new Date(0)
}

async function skipImport (options: {
  channel: MChannelAccountDefault
  channelSync?: MChannelSync
  targetUrl: string
}) {
  const { channel, channelSync, targetUrl } = options

  if (await VideoImportModel.urlAlreadyImported({ channelId: channel.id, channelSyncId: channelSync?.id, targetUrl })) {
    logger.debug(
      `${targetUrl} is already imported for channel ${channel.name}, skipping video channel synchronization.`,
      { channelSync }
    )

    return true
  }

  return false
}
