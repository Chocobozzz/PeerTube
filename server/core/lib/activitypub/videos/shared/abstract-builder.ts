import { guessAspectRatio } from '@peertube/peertube-core-utils'
import { ActivityTagObject, VideoChaptersObject, VideoObject, VideoStreamingPlaylistType_Type } from '@peertube/peertube-models'
import { sanitizeAndCheckVideoChaptersObject } from '@server/helpers/custom-validators/activitypub/video-chapters.js'
import { deleteAllModels, filterNonExistingModels, retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { removeRedundanciesOfStreamingPlaylist } from '@server/lib/redundancy.js'
import { updateRemoteVideoThumbnail } from '@server/lib/thumbnail.js'
import { replaceChapters } from '@server/lib/video-chapters.js'
import { setVideoTags } from '@server/lib/video.js'
import { bulkSaveInstances } from '@server/models/shared/index.js'
import { StoryboardModel } from '@server/models/video/storyboard.js'
import { VideoAudioTrackModel } from '@server/models/video/video-audio-track.js'
import { VideoCaptionModel } from '@server/models/video/video-caption.js'
import { VideoFileModel } from '@server/models/video/video-file.js'
import { VideoInfohashModel } from '@server/models/video/video-infohash.js'
import { VideoLiveScheduleModel } from '@server/models/video/video-live-schedule.js'
import { VideoLiveModel } from '@server/models/video/video-live.js'
import { VideoStreamingPlaylistModel } from '@server/models/video/video-streaming-playlist.js'
import {
  MStreamingPlaylist,
  MStreamingPlaylistFiles,
  MStreamingPlaylistFilesVideo,
  MStreamingPlaylistFormattable,
  MVideo,
  MVideoAudioTrack,
  MVideoCaption,
  MVideoFile,
  MVideoFull,
  MVideoThumbnails
} from '@server/types/models/index.js'
import { CreationAttributes, Transaction } from 'sequelize'
import { fetchAP } from '../../activity.js'
import { FetchActorPlaylists, findOwner, getOrCreateAPActor } from '../../actors/index.js'
import { upsertAPPlayerSettings } from '../../player-settings.js'
import {
  getAudioTrackAttributesFromObject,
  getCaptionAttributesFromObject,
  getFileAttributesFromUrl,
  getLiveAttributesFromObject,
  getLiveSchedulesAttributesFromObject,
  getStoryboardAttributeFromObject,
  getStreamingPlaylistAttributesFromObject,
  getTagsFromObject
} from './object-to-model-attributes.js'
import { getTrackerUrls, setVideoTrackers } from './trackers.js'

const logger = createLogger()

export abstract class APVideoAbstractBuilder {
  protected abstract videoObject: VideoObject

  protected async getOrCreateVideoChannelFromVideoObject (options: {
    fetchPlaylists?: FetchActorPlaylists
  } = {}) {
    const channel = await findOwner({
      rootUrl: this.videoObject.id,
      attributedTo: this.videoObject.attributedTo,
      audience: this.videoObject.audience,
      type: 'Group'
    })

    if (!channel) throw new Error('Cannot find associated video channel to video ' + this.videoObject.id)

    const actor = await getOrCreateAPActor(channel.url, 'all', {
      fetchPlaylists: options.fetchPlaylists,
      fetchedActorObject: channel.actorObject
    })
    if (!actor.VideoChannel) throw new Error(`Actor ${actor.url} associated to video ${this.videoObject.id} is not a video channel`)

    return actor
  }

  protected async setThumbnails (video: MVideoThumbnails, t?: Transaction) {
    const icons = this.videoObject.icon
    if (icons.length === 0) {
      logger.warn('Cannot find thumbnails in video object', { object: this.videoObject })
      return undefined
    }

    const thumbnails = icons.map(icon => {
      return updateRemoteVideoThumbnail({
        fileUrl: icon.url,
        video,
        size: { ...icon, aspectRatio: guessAspectRatio(icon.width, icon.height) }
      })
    })

    await video.replaceAndSaveThumbnails(thumbnails, t)
  }

  protected async setTags (video: MVideoFull, t: Transaction) {
    const tags = getTagsFromObject(this.videoObject)
    await setVideoTags({ video, tags, transaction: t })
  }

  protected async setTrackers (video: MVideoFull, t: Transaction) {
    const trackers = getTrackerUrls(this.videoObject, video)
    await setVideoTrackers({ video, trackers, transaction: t })
  }

  protected async insertOrReplaceCaptions (video: MVideoFull, t: Transaction) {
    const existingCaptions = await VideoCaptionModel.listVideoCaptions(video, t)

    let captionsToCreate = getCaptionAttributesFromObject(video, this.videoObject)
      .map(a => new VideoCaptionModel(a) as MVideoCaption)

    for (const existingCaption of existingCaptions) {
      // Only keep captions that do not already exist
      const filtered = captionsToCreate.filter(c => !c.isEqual(existingCaption))

      // This caption already exists, we don't need to destroy and create it
      if (filtered.length !== captionsToCreate.length) {
        captionsToCreate = filtered
        continue
      }

      // Destroy this caption that does not exist anymore
      await existingCaption.destroy({ transaction: t })
    }

    await bulkSaveInstances({ model: VideoCaptionModel, instances: captionsToCreate, transaction: t })
  }

  protected async insertOrReplaceStoryboard (video: MVideoFull, t: Transaction) {
    const storyboardAttributes = getStoryboardAttributeFromObject(video, this.videoObject)

    const existingStoryboard = await StoryboardModel.loadByVideo(video.id, t)
    if (existingStoryboard?.fileUrl === storyboardAttributes?.fileUrl) return

    if (existingStoryboard) await existingStoryboard.destroy({ transaction: t })

    if (storyboardAttributes) {
      await StoryboardModel.create(storyboardAttributes, { transaction: t })
    }
  }

  protected async insertOrReplaceLive (video: MVideoFull, transaction: Transaction) {
    const attributes = getLiveAttributesFromObject(video, this.videoObject)
    const [ videoLive ] = await VideoLiveModel.upsert(attributes, { transaction, returning: true })

    await VideoLiveScheduleModel.deleteAllOfLiveId(videoLive.id, transaction)

    // bulkCreate skips model validation: schedules are sanitized by sanitizeAndCheckVideoTorrentObject
    videoLive.LiveSchedules = await VideoLiveScheduleModel.bulkCreate(
      getLiveSchedulesAttributesFromObject(videoLive, this.videoObject),
      { transaction }
    )
  }

  protected async setWebVideoFiles (video: MVideoFull, t: Transaction) {
    const oldFiles = video.VideoFiles || []

    const toCreate = getFileAttributesFromUrl(video, this.videoObject.url, oldFiles)
      .map(({ file, infoHash }) => ({ file: new VideoFileModel(file), infoHash }))

    video.VideoFiles = await this.saveFiles({ toCreate, oldFiles, t, mode: 'video' })
  }

  protected async updateChapters (video: MVideoFull) {
    if (!this.videoObject.hasParts || typeof this.videoObject.hasParts !== 'string') return

    const { body } = await fetchAP<VideoChaptersObject>(this.videoObject.hasParts, { preventCrossHostRedirect: false })
    if (!sanitizeAndCheckVideoChaptersObject(body)) {
      logger.warn('Chapters AP object is not valid, skipping', { body })
      return
    }

    logger.debug('Fetched chapters AP object', { body })

    return retryTransactionWrapper(() => {
      return runTransaction(async t => {
        const chapters = body.hasPart.map(p => ({ title: p.name, timecode: p.startOffset }))

        await replaceChapters({ chapters, transaction: t, video })
      })
    })
  }

  protected async upsertPlayerSettings (video: MVideoFull) {
    if (typeof this.videoObject.playerSettings !== 'string') return

    await upsertAPPlayerSettings({
      settingsObject: this.videoObject.playerSettings,
      video,
      channel: undefined,
      contextUrl: video.url
    })
  }

  protected async setStreamingPlaylists (video: MVideoFull, t: Transaction) {
    const toCreate = getStreamingPlaylistAttributesFromObject(video, this.videoObject)

    // Remove video playlists that do not exist anymore
    await deleteAllModels(
      filterNonExistingModels(
        video.VideoStreamingPlaylists || [],
        toCreate.map(({ playlist }) => new VideoStreamingPlaylistModel(playlist))
      ),
      t
    )

    const oldPlaylists = video.VideoStreamingPlaylists
    video.VideoStreamingPlaylists = []

    for (const { playlist, tags, infoHashes } of toCreate) {
      const streamingPlaylistModel = await this.insertOrReplaceStreamingPlaylist(playlist, t)
      streamingPlaylistModel.Video = video

      await streamingPlaylistModel.setInfoHashes(infoHashes ?? [], t)

      await this.setStreamingPlaylistFiles(oldPlaylists, streamingPlaylistModel, tags ?? [], t)
      await this.setStreamingPlaylistAudioTracks(streamingPlaylistModel, t)

      video.VideoStreamingPlaylists.push(streamingPlaylistModel)
    }
  }

  private async setStreamingPlaylistAudioTracks (playlist: MStreamingPlaylist, t: Transaction) {
    const existingTracks = await VideoAudioTrackModel.listByPlaylistId(playlist.id, t)

    const newTracks = getAudioTrackAttributesFromObject(this.videoObject)
      .map(a => new VideoAudioTrackModel({ ...a, videoStreamingPlaylistId: playlist.id }) as MVideoAudioTrack)

    const toDelete = existingTracks.filter(existing => !newTracks.some(t => t.isEqual(existing)))
    const toCreate = newTracks.filter(newTrack => !existingTracks.some(t => t.isEqual(newTrack)))

    if (toDelete.length === 0 && toCreate.length === 0) return

    for (const audioTrack of toDelete) {
      await audioTrack.destroy({ transaction: t })
    }

    for (const audioTrack of toCreate) {
      await audioTrack.save({ transaction: t })
    }

    await removeRedundanciesOfStreamingPlaylist(playlist.id, t)
  }

  private async insertOrReplaceStreamingPlaylist (attributes: CreationAttributes<VideoStreamingPlaylistModel>, t: Transaction) {
    const [ streamingPlaylist ] = await VideoStreamingPlaylistModel.upsert(attributes, { returning: true, transaction: t })

    return streamingPlaylist as MStreamingPlaylistFilesVideo & MStreamingPlaylistFormattable
  }

  private getStreamingPlaylistFiles (oldPlaylists: MStreamingPlaylistFiles[], type: VideoStreamingPlaylistType_Type) {
    const playlist = oldPlaylists.find(s => s.type === type)
    if (!playlist) return []

    return playlist.VideoFiles
  }

  private async setStreamingPlaylistFiles (
    oldPlaylists: MStreamingPlaylistFiles[],
    playlistModel: MStreamingPlaylistFilesVideo,
    tagObjects: ActivityTagObject[],
    t: Transaction
  ) {
    const oldStreamingPlaylistFiles = this.getStreamingPlaylistFiles(oldPlaylists || [], playlistModel.type)

    const toCreate = getFileAttributesFromUrl(
      playlistModel,
      tagObjects,
      oldStreamingPlaylistFiles
    ).map(({ file, infoHash }) => ({ file: new VideoFileModel(file), infoHash }))

    playlistModel.VideoFiles = await this.saveFiles({ toCreate, oldFiles: oldStreamingPlaylistFiles, t, mode: 'streaming-playlist' })
  }

  // The automatic tags are built from the name and the description, so they only have to be rebuilt when one changed
  // TODO: add support if remote file changed
  protected automaticTagsNeedRebuild (options: {
    video: MVideo
    oldVideo?: Pick<MVideo, 'name' | 'description'>
  }) {
    const { video, oldVideo } = options

    return video.name !== oldVideo?.name || video.description !== oldVideo.description
  }

  protected async saveFiles (options: {
    toCreate: { file: MVideoFile, infoHash: string }[]
    oldFiles: MVideoFile[]
    t: Transaction
    mode: 'video' | 'streaming-playlist'
  }) {
    const { toCreate, oldFiles, t, mode } = options

    // Remove video files that do not exist anymore
    const toDelete = filterNonExistingModels(oldFiles, toCreate.map(({ file }) => file))
    await deleteAllModels(toDelete, t)

    // Our cached copy of this playlist still contains the removed resolutions, so it's outdated
    if (mode === 'streaming-playlist' && toDelete.length !== 0) {
      await removeRedundanciesOfStreamingPlaylist(toDelete[0].videoStreamingPlaylistId, t)
    }

    // Update or add the other ones
    const newFiles = await VideoFileModel.customUpsertMultiple(toCreate.map(({ file }) => file), mode, t)

    const infoHashes = await VideoInfohashModel.replaceFileInfohashes(
      newFiles.map((file, i) => ({ fileId: file.id, infohashHex: toCreate[i].infoHash })),
      t
    )

    return newFiles.map(file => Object.assign(file, { InfoHash: infoHashes.get(file.id) }))
  }
}
