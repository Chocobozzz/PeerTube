import {
  NSFWFlag,
  VideoAIUsage,
  VideoChannelActivityAction,
  VideoCommercialContent,
  VideoEmbedPrivacyPolicy,
  VideoImportCreate,
  VideoImportPayload,
  VideoImportState,
  VideoPrivacy,
  VideoState
} from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import { isVTTFileValid } from '@server/helpers/custom-validators/video-captions.js'
import { isVideoFileExtnameValid } from '@server/helpers/custom-validators/videos.js'
import { isResolvingToUnicastOnly } from '@server/helpers/dns.js'
import { guessLanguageFromReq, t } from '@server/helpers/i18n.js'
import { createLogger } from '@server/helpers/logger.js'
import { YoutubeDlImportError, YoutubeDlImportErrorCode, YoutubeDLInfo, YoutubeDLWrapper } from '@server/helpers/youtube-dl/index.js'
import { getYoutubeDLCookiesPathIfEnabled } from '@server/lib/youtube-dl-cookies.js'
import { CONFIG } from '@server/initializers/config.js'
import { runTransaction } from '@server/helpers/database-utils.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import { ServerConfigManager } from '@server/lib/server-config-manager.js'
import { autoBlacklistVideoIfNeeded } from '@server/lib/video-blacklist.js'
import { setVideoTags } from '@server/lib/video.js'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import { VideoImportModel } from '@server/models/video/video-import.js'
import { VideoPasswordModel } from '@server/models/video/video-password.js'
import { VideoModel } from '@server/models/video/video.js'
import { FilteredModelAttributes } from '@server/types/index.js'
import {
  MChannelAccountDefault,
  MChannelSync,
  MThumbnail,
  MUserAccountId,
  MVideo,
  MVideoAccountDefault,
  MVideoImportFormattable,
  MVideoTag,
  MVideoThumbnails,
  MVideoWithBlacklistLight
} from '@server/types/models/index.js'
import express from 'express'
import { ensureDir, remove } from 'fs-extra/esm'
import { join } from 'path'
import { getLocalVideoActivityPubUrl } from './activitypub/url.js'
import { createLocalVideoThumbnailsFromImage, createLocalVideoThumbnailsFromUrl } from './thumbnail.js'
import { createLocalCaption } from './video-captions.js'
import { replaceChapters, replaceChaptersFromDescriptionIfNeeded } from './video-chapters.js'

const logger = createLogger()

// ---------------------------------------------------------------------------

export async function insertFromImportIntoDB (parameters: {
  video: MVideoThumbnails
  thumbnails: MThumbnail[]
  videoChannel: MChannelAccountDefault
  tags: string[]
  videoImportAttributes: FilteredModelAttributes<VideoImportModel>
  user: MUserAccountId
  videoPasswords?: string[]
}): Promise<MVideoImportFormattable> {
  const { video, thumbnails, videoChannel, tags, videoImportAttributes, user, videoPasswords } = parameters

  const videoImport = await runTransaction(async t => {
    const sequelizeOptions = { transaction: t }

    const videoCreated = await video.save(
      sequelizeOptions
    ) as (MVideoAccountDefault & MVideoWithBlacklistLight & MVideoTag & MVideoThumbnails)
    videoCreated.VideoChannel = videoChannel

    if (thumbnails.length !== 0) {
      await videoCreated.replaceAndSaveThumbnails(thumbnails, t)
    }

    if (videoCreated.privacy === VideoPrivacy.PASSWORD_PROTECTED) {
      await VideoPasswordModel.addPasswords(videoPasswords, video.id, t)
    }

    // The automatic tags of the video are built once its file has been downloaded, so plugin auto taggers can analyze it
    // The video stays in the `TO_IMPORT` state until then, so it is neither federated nor notified
    await autoBlacklistVideoIfNeeded({
      video: videoCreated,
      holdIfAutoTagPolicy: false,
      user,
      notify: false,
      isRemote: false,
      isNew: true,
      isNewFile: true,
      transaction: t
    })

    await setVideoTags({ video: videoCreated, tags, transaction: t })

    // Create video import object in database
    const videoImport = await VideoImportModel.create(
      Object.assign({ videoId: videoCreated.id }, videoImportAttributes),
      sequelizeOptions
    ) as MVideoImportFormattable
    videoImport.Video = videoCreated

    await VideoChannelActivityModel.addVideoImportActivity({
      action: VideoChannelActivityAction.CREATE,
      channel: videoChannel,
      videoImport,
      video: videoCreated,
      user,
      transaction: t
    })

    return videoImport
  })

  return videoImport
}

export async function buildVideoFromImport ({ channelId, importData, importDataOverride, importType }: {
  channelId: number
  importData: YoutubeDLInfo
  importDataOverride: Partial<VideoImportCreate>
  importType: 'url' | 'torrent'
}): Promise<MVideoThumbnails> {
  let videoData = {
    name: importDataOverride.name || importData.name || 'Unknown name',
    remote: false,
    category: importDataOverride.category || importData.category,
    licence: importDataOverride.licence ?? importData.licence ?? CONFIG.DEFAULTS.PUBLISH.LICENCE,
    language: importDataOverride.language || importData.language,
    commentsPolicy: importDataOverride.commentsPolicy ?? CONFIG.DEFAULTS.PUBLISH.COMMENTS_POLICY,
    recommendationScope: importDataOverride.recommendationScope ?? CONFIG.DEFAULTS.PUBLISH.RECOMMENDATION_SCOPE,
    aiUsage: importDataOverride.aiUsage ?? VideoAIUsage.NOT_SPECIFIED,
    commercialContent: importDataOverride.commercialContent ?? VideoCommercialContent.NONE,
    downloadEnabled: importDataOverride.downloadEnabled ?? CONFIG.DEFAULTS.PUBLISH.DOWNLOAD_ENABLED,
    waitTranscoding: importDataOverride.waitTranscoding ?? true,
    embedPrivacyPolicy: VideoEmbedPrivacyPolicy.ALL_ALLOWED,
    state: VideoState.TO_IMPORT,
    nsfw: importDataOverride.nsfw || importData.nsfw || false,
    nsfwFlags: importDataOverride.nsfwFlags || NSFWFlag.NONE,
    nsfwSummary: importDataOverride.nsfwSummary || null,
    description: importDataOverride.description || importData.description,
    support: importDataOverride.support || null,
    privacy: importDataOverride.privacy || VideoPrivacy.PRIVATE,
    duration: 0, // duration will be set by the import job
    channelId,
    originallyPublishedAt: importDataOverride.originallyPublishedAt
      ? new Date(importDataOverride.originallyPublishedAt)
      : importData.originallyPublishedAtWithoutTime
  }

  videoData = await Hooks.wrapObject(
    videoData,
    importType === 'url'
      ? 'filter:api.video.import-url.video-attribute.result'
      : 'filter:api.video.import-torrent.video-attribute.result'
  )

  const video = new VideoModel(videoData)
  video.url = getLocalVideoActivityPubUrl(video)

  return video
}

export async function buildYoutubeDLImport (options: {
  targetUrl: string
  channel: MChannelAccountDefault
  user: MUserAccountId
  importDataOverride: Partial<VideoImportCreate>

  channelSync?: MChannelSync
  fromChannelImport?: boolean // default false
  thumbnailFilePath?: string

  skipPublishedBeforeOrEq?: Date

  req?: express.Request
  res?: express.Response
}) {
  const {
    targetUrl,
    channel,
    channelSync,
    fromChannelImport = false,
    importDataOverride,
    thumbnailFilePath,
    user,
    skipPublishedBeforeOrEq,
    req,
    res
  } = options

  const userLanguage = req && res
    ? guessLanguageFromReq(req, res)
    : user.getLanguage()

  const youtubeDL = new YoutubeDLWrapper(
    targetUrl,
    ServerConfigManager.Instance.getEnabledResolutions('vod'),
    CONFIG.TRANSCODING.ALWAYS_TRANSCODE_ORIGINAL_RESOLUTION,
    await getYoutubeDLCookiesPathIfEnabled()
  )

  // Get video infos
  const youtubeDLInfo = await youtubeDL.getInfoForDownload({ userLanguage })

  if (skipPublishedBeforeOrEq && youtubeDLInfo.originallyPublishedAtWithoutTime) {
    const onlyAfterWithoutTime = new Date(skipPublishedBeforeOrEq)
    onlyAfterWithoutTime.setHours(0, 0, 0, 0)

    if (youtubeDLInfo.originallyPublishedAtWithoutTime.getTime() < onlyAfterWithoutTime.getTime()) {
      throw new YoutubeDlImportError({
        message: t(`Video originally published at {publishedAt} is before the limit of {limit}`, userLanguage, {
          publishedAt: youtubeDLInfo.originallyPublishedAtWithoutTime.toLocaleString(userLanguage),
          limit: onlyAfterWithoutTime.toLocaleString(userLanguage)
        }),
        code: YoutubeDlImportErrorCode.SKIP_PUBLICATION_DATE
      })
    }
  }

  if (!await hasUnicastURLsOnly(youtubeDLInfo)) {
    throw new YoutubeDlImportError({
      message: t('Cannot use non unicast IP as targetUrl.', userLanguage),
      code: YoutubeDlImportErrorCode.NOT_ONLY_UNICAST_URL
    })
  }

  const video = await buildVideoFromImport({
    channelId: channel.id,
    importData: youtubeDLInfo,
    importDataOverride,
    importType: 'url'
  })

  return logger.withContext([ video.uuid ], async () => {
    const thumbnails = await processThumbnails({
      inputPath: thumbnailFilePath,
      downloadUrl: youtubeDLInfo.thumbnailUrl,
      video
    })

    const videoImport = await insertFromImportIntoDB({
      video,
      thumbnails,
      videoChannel: channel,
      tags: importDataOverride.tags || youtubeDLInfo.tags,
      user,
      videoImportAttributes: {
        targetUrl,
        state: VideoImportState.PENDING,
        userId: user.id,
        videoChannelSyncId: channelSync?.id
      },
      videoPasswords: importDataOverride.videoPasswords
    })

    try {
      await runTransaction(async transaction => {
        // Priority to explicitly set description
        if (importDataOverride.description) {
          const inserted = await replaceChaptersFromDescriptionIfNeeded({
            newDescription: importDataOverride.description,
            video,
            transaction
          })
          if (inserted) return
        }

        // Then priority to youtube-dl chapters
        if (youtubeDLInfo.chapters.length !== 0) {
          logger.info(
            `Inserting chapters in video ${video.uuid} from youtube-dl`,
            { chapters: youtubeDLInfo.chapters }
          )

          await replaceChapters({ video, chapters: youtubeDLInfo.chapters, transaction })
          return
        }

        if (video.description) {
          await replaceChaptersFromDescriptionIfNeeded({ newDescription: video.description, video, transaction })
        }
      })

      // Get video subtitles
      await processYoutubeSubtitles({ youtubeDL, targetUrl, video, userLanguage })

      let fileExt = `.${youtubeDLInfo.ext}`
      if (!isVideoFileExtnameValid(fileExt)) fileExt = '.mp4'

      const payload: VideoImportPayload = {
        type: 'youtube-dl' as 'youtube-dl',
        videoImportId: videoImport.id,
        fileExt,
        generateTranscription: importDataOverride.generateTranscription ?? true,
        // If part of a sync process, there is a parent job that will aggregate children results
        preventException: !!channelSync,
        fromChannelImport
      }

      videoImport.payload = payload
      await videoImport.save()

      return {
        videoImport,
        job: { type: 'video-import' as const, payload }
      }
    } catch (err) {
      // Auto destroy video import  to not keep a "PENDING" import that never gets a job
      try {
        await videoImport.Video.destroy()
        await videoImport.destroy()
      } catch (cleanupErr) {
        logger.error(`Cannot cleanup video import for ${targetUrl} after a build error.`, { err: cleanupErr })
      }

      throw err
    }
  })
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function processThumbnails (options: {
  inputPath?: string
  downloadUrl?: string
  video: MVideoThumbnails
}): Promise<MThumbnail[]> {
  const { inputPath, downloadUrl, video } = options

  if (inputPath) {
    return createLocalVideoThumbnailsFromImage({
      inputPath,
      video,
      automaticallyGenerated: false
    })
  }

  if (downloadUrl) {
    try {
      return await createLocalVideoThumbnailsFromUrl({ downloadUrl, video })
    } catch (err) {
      logger.warn('Cannot process thumbnail %s from youtube-dl.', downloadUrl, { err })
    }
  }

  return []
}

async function processYoutubeSubtitles (options: {
  youtubeDL: YoutubeDLWrapper
  targetUrl: string
  video: MVideo
  userLanguage: string
}) {
  const { youtubeDL, targetUrl, video, userLanguage } = options

  // youtube-dl may write any number of files, and leave partial files when it fails
  const directory = join(CONFIG.STORAGE.TMP_DIR, 'youtube-dl-subtitles-' + buildUUID())

  try {
    await ensureDir(directory)

    const subtitles = await youtubeDL.getSubtitles({ userLanguage, directory })

    logger.info('Found %s subtitles candidates from youtube-dl import %s.', subtitles.length, targetUrl)

    for (const subtitle of subtitles) {
      if (!await isVTTFileValid(subtitle.path)) {
        logger.info('%s is not a valid youtube-dl subtitle, skipping', subtitle.path)
        await remove(subtitle.path)
        continue
      }

      await createLocalCaption({
        language: subtitle.language,
        path: subtitle.path,
        video,
        automaticallyGenerated: false
      })

      logger.info('Added %s youtube-dl subtitle', subtitle.path)
    }
  } catch (err) {
    logger.warn('Cannot get video subtitles.', { err })
  } finally {
    await remove(directory)
      .catch(err => logger.error('Cannot remove youtube-dl subtitles directory %s.', directory, { err }))
  }
}

async function hasUnicastURLsOnly (youtubeDLInfo: YoutubeDLInfo) {
  const urls = youtubeDLInfo.webpageUrl
    ? [ ...youtubeDLInfo.urls, youtubeDLInfo.webpageUrl ]
    : youtubeDLInfo.urls

  const hosts = urls.map(u => new URL(u).hostname)
  const uniqHosts = new Set(hosts)

  for (const h of uniqHosts) {
    if (await isResolvingToUnicastOnly(h) !== true) {
      return false
    }
  }

  return true
}
