import { UserNotificationSettingValue, UserNotificationSettingValueType } from '@peertube/peertube-models'
import { bulkSaveInstances } from '@server/models/shared/index.js'
import { UserNotificationModel } from '@server/models/user/user-notification.js'
import {
  MRegistration,
  MUser,
  MUserDefault,
  MUserWithNotificationSetting,
  UserNotificationModelForApi
} from '@server/types/models/user/index.js'
import { MVideoBlacklistLightVideo, MVideoBlacklistVideo } from '@server/types/models/video/video-blacklist.js'
import chunk from 'lodash-es/chunk.js'
import { createLogger } from '../../helpers/logger.js'
import {
  MAbuseSummary,
  MAbuseMessage,
  MActorFollowFull,
  MApplication,
  MChangeOwnershipFull,
  MChannelAccountDefault,
  MChannelCollaboratorAccount,
  MChannelDefault,
  MCommentOwnerVideo,
  MPlugin,
  MVideoAccountLight,
  MVideoCaptionVideo,
  MVideoFull,
  MVideoWithSchedule
} from '../../types/models/index.js'
import { hasUnverifiedEmail } from '../auth/auth-utils.js'
import { JobQueue } from '../job-queue/index.js'
import { PeerTubeSocket } from '../peertube-socket.js'
import { Hooks } from '../plugins/hooks.js'
import { RequestVideoChangeOwnership } from './shared/change-ownership/request-video-change-ownership.js'
import { VideoChangeOwnershipAccepted } from './shared/change-ownership/video-change-ownership-accepted.js'
import { VideoChangeOwnershipRejected } from './shared/change-ownership/video-change-ownership-rejected.js'
import { AcceptedToCollaborateToChannel } from './shared/channel/accepted-to-collaborate-to-channel.js'
import { InvitedToCollaborateToChannel } from './shared/channel/invited-to-collaborate-to-channel.js'
import { RefusedToCollaborateToChannel } from './shared/channel/refused-to-collaborate-to-channel.js'
import {
  AbstractNotification,
  AbuseStateChangeForReporter,
  AutoFollowForInstance,
  AutomaticBlocklistForModerators,
  ChannelChangeOwnershipAccepted,
  ChannelChangeOwnershipRejected,
  CommentMention,
  DirectRegistrationForModerators,
  DuplicationFailedForOwner,
  FollowForInstance,
  FollowForUser,
  ImportFinishedForOwner,
  ImportFinishedForOwnerPayload,
  NewAbuseForModerators,
  NewAbuseMessageForModerators,
  NewAbuseMessageForReporter,
  NewAbusePayload,
  NewAutoBlacklistForModerators,
  NewBlacklistForOwner,
  NewCommentForVideoOwner,
  NewPeerTubeVersionForAdmins,
  NewPluginVersionForAdmins,
  NewVideoOrLiveForSubscribers,
  OwnedPublicationAfterAutoUnblacklist,
  OwnedPublicationAfterScheduleUpdate,
  OwnedPublicationAfterTranscoding,
  RegistrationRequestForModerators,
  RequestChannelChangeOwnership,
  StudioEditionFinishedForOwner,
  UnblacklistForOwner,
  VideoTranscriptionGeneratedForOwner
} from './shared/index.js'

const logger = createLogger('notifier')

// A channel can have thousands of subscribers: don't create all the notifications in a single query
const NOTIFICATIONS_CHUNK_SIZE = 500

type NotificationToCreate = {
  webNotificationEnabled: boolean
  emailNotificationEnabled: boolean
  user: MUserWithNotificationSetting
  notification: UserNotificationModelForApi
}

class Notifier {
  private readonly notificationModels = {
    newVideoOrLive: [ NewVideoOrLiveForSubscribers ],

    publicationAfterTranscoding: [ OwnedPublicationAfterTranscoding ],
    publicationAfterScheduleUpdate: [ OwnedPublicationAfterScheduleUpdate ],
    publicationAfterAutoUnblacklist: [ OwnedPublicationAfterAutoUnblacklist ],
    videoStudioEditionFinished: [ StudioEditionFinishedForOwner ],
    videoDuplicationFailed: [ DuplicationFailedForOwner ],
    videoTranscriptionGenerated: [ VideoTranscriptionGeneratedForOwner ],

    newComment: [ CommentMention, NewCommentForVideoOwner ],
    commentApproval: [ CommentMention ],

    newAbuse: [ NewAbuseForModerators ],
    abuseStateChange: [ AbuseStateChangeForReporter ],
    newAbuseMessage: [ NewAbuseMessageForReporter, NewAbuseMessageForModerators ],

    newBlacklist: [ NewBlacklistForOwner ],
    newAutoBlacklist: [ NewAutoBlacklistForModerators ],
    unblacklist: [ UnblacklistForOwner ],

    importFinished: [ ImportFinishedForOwner ],

    directRegistration: [ DirectRegistrationForModerators ],
    registrationRequest: [ RegistrationRequestForModerators ],

    userFollow: [ FollowForUser ],
    instanceFollow: [ FollowForInstance ],
    autoInstanceFollow: [ AutoFollowForInstance ],

    newPeertubeVersion: [ NewPeerTubeVersionForAdmins ],
    newPluginVersion: [ NewPluginVersionForAdmins ],

    automaticBlocklist: [ AutomaticBlocklistForModerators ],

    channelCollaboratorInvitation: [ InvitedToCollaborateToChannel ],
    channelCollaborationAccepted: [ AcceptedToCollaborateToChannel ],
    channelCollaborationRefused: [ RefusedToCollaborateToChannel ],

    changeVideoOwnershipRequest: [ RequestVideoChangeOwnership ],
    changeVideoOwnershipAccepted: [ VideoChangeOwnershipAccepted ],
    changeVideoOwnershipRejected: [ VideoChangeOwnershipRejected ],

    changeChannelOwnershipRequest: [ RequestChannelChangeOwnership ],
    changeChannelOwnershipAccepted: [ ChannelChangeOwnershipAccepted ],
    changeChannelOwnershipRejected: [ ChannelChangeOwnershipRejected ]
  }

  private static instance: Notifier

  private constructor () {
  }

  notifyOnNewVideoOrLiveIfNeeded (video: MVideoAccountLight): void {
    const models = this.notificationModels.newVideoOrLive

    logger.debug('Notify on new video or live if needed', { video: video.url })

    this.sendNotifications(models, video)
      .catch(err => logger.error('Cannot notify subscribers of new video %s.', video.url, { err }))
  }

  notifyOnVideoPublishedAfterTranscoding (video: MVideoAccountLight & MVideoWithSchedule): void {
    const models = this.notificationModels.publicationAfterTranscoding

    logger.debug('Notify on published video after transcoding', { video: video.url })

    this.sendNotifications(models, video)
      .catch(err => logger.error('Cannot notify owner that its video %s has been published after transcoding.', video.url, { err }))
  }

  notifyOnVideoPublishedAfterScheduledUpdate (video: MVideoAccountLight & MVideoWithSchedule): void {
    const models = this.notificationModels.publicationAfterScheduleUpdate

    logger.debug('Notify on published video after scheduled update', { video: video.url })

    this.sendNotifications(models, video)
      .catch(err => logger.error('Cannot notify owner that its video %s has been published after scheduled update.', video.url, { err }))
  }

  notifyOnVideoPublishedAfterRemovedFromAutoBlacklist (video: MVideoAccountLight & MVideoWithSchedule): void {
    const models = this.notificationModels.publicationAfterAutoUnblacklist

    logger.debug('Notify on published video after being removed from auto blacklist', { video: video.url })

    this.sendNotifications(models, video)
      .catch(err => {
        logger.error('Cannot notify owner that its video %s has been published after removed from auto-blacklist.', video.url, { err })
      })
  }

  notifyOnNewComment (comment: MCommentOwnerVideo): void {
    const models = this.notificationModels.newComment

    logger.debug('Notify on new comment', { comment: comment.url })

    this.sendNotifications(models, comment)
      .catch(err => logger.error('Cannot notify of new comment %s.', comment.url, { err }))
  }

  notifyOnNewCommentApproval (comment: MCommentOwnerVideo): void {
    const models = this.notificationModels.commentApproval

    logger.debug('Notify on comment approval', { comment: comment.url })

    this.sendNotifications(models, comment)
      .catch(err => logger.error('Cannot notify on comment approval %s.', comment.url, { err }))
  }

  notifyOnNewAbuse (payload: NewAbusePayload): void {
    const models = this.notificationModels.newAbuse

    logger.debug('Notify on new abuse', { abuse: payload.abuseInstance.id })

    this.sendNotifications(models, payload)
      .catch(err => logger.error('Cannot notify of new abuse %d.', payload.abuseInstance.id, { err }))
  }

  notifyOnVideoAutoBlacklist (videoBlacklist: MVideoBlacklistLightVideo): void {
    const models = this.notificationModels.newAutoBlacklist

    logger.debug('Notify on video auto blacklist', { video: videoBlacklist?.Video?.url })

    this.sendNotifications(models, videoBlacklist)
      .catch(err => logger.error('Cannot notify of auto-blacklist of video %s.', videoBlacklist.Video.url, { err }))
  }

  notifyOnVideoBlacklist (videoBlacklist: MVideoBlacklistVideo): void {
    const models = this.notificationModels.newBlacklist

    logger.debug('Notify on video manual blacklist', { video: videoBlacklist?.Video?.url })

    this.sendNotifications(models, videoBlacklist)
      .catch(err => logger.error('Cannot notify video owner of new video blacklist of %s.', videoBlacklist.Video.url, { err }))
  }

  notifyOnVideoUnblacklist (video: MVideoAccountLight): void {
    const models = this.notificationModels.unblacklist

    logger.debug('Notify on video unblacklist', { video: video.url })

    this.sendNotifications(models, video)
      .catch(err => logger.error('Cannot notify video owner of unblacklist of %s.', video.url, { err }))
  }

  notifyOnFinishedVideoImport (payload: ImportFinishedForOwnerPayload): void {
    const models = this.notificationModels.importFinished

    logger.debug('Notify on finished video import', { import: payload.videoImport.getTargetIdentifier() })

    this.sendNotifications(models, payload)
      .catch(err => {
        logger.error('Cannot notify owner that its video import %s is finished.', payload.videoImport.getTargetIdentifier(), { err })
      })
  }

  notifyOnNewDirectRegistration (user: MUserDefault): void {
    const models = this.notificationModels.directRegistration

    logger.debug('Notify on new direct registration', { user: user.username })

    this.sendNotifications(models, user)
      .catch(err => logger.error('Cannot notify moderators of new user registration (%s).', user.username, { err }))
  }

  notifyOnNewRegistrationRequest (registration: MRegistration): void {
    const models = this.notificationModels.registrationRequest

    logger.debug('Notify on new registration request', { registration: registration.username })

    this.sendNotifications(models, registration)
      .catch(err => logger.error('Cannot notify moderators of new registration request (%s).', registration.username, { err }))
  }

  notifyOfNewUserFollow (actorFollow: MActorFollowFull): void {
    const models = this.notificationModels.userFollow

    const following = actorFollow?.ActorFollowing?.VideoChannel?.getDisplayName()
    const follower = actorFollow?.ActorFollower?.Account?.getDisplayName()

    logger.debug('Notify on new user follow', { following, follower })

    this.sendNotifications(models, actorFollow)
      .catch(err => {
        logger.error('Cannot notify owner of channel %s of a new follow by %s.', following, follower, { err })
      })
  }

  notifyOfNewInstanceFollow (actorFollow: MActorFollowFull): void {
    const models = this.notificationModels.instanceFollow

    logger.debug('Notify on new instance follow', { follower: actorFollow.ActorFollower.url })

    this.sendNotifications(models, actorFollow)
      .catch(err => logger.error('Cannot notify administrators of new follower %s.', actorFollow.ActorFollower.url, { err }))
  }

  notifyOfAutoInstanceFollowing (actorFollow: MActorFollowFull): void {
    const models = this.notificationModels.autoInstanceFollow

    logger.debug('Notify on new instance auto following', { following: actorFollow.ActorFollowing.url })

    this.sendNotifications(models, actorFollow)
      .catch(err => logger.error('Cannot notify administrators of auto instance following %s.', actorFollow.ActorFollowing.url, { err }))
  }

  notifyOnAbuseStateChange (abuse: MAbuseSummary): void {
    const models = this.notificationModels.abuseStateChange

    logger.debug('Notify on abuse state change', { abuse: abuse.id })

    this.sendNotifications(models, abuse)
      .catch(err => logger.error('Cannot notify of abuse %d state change.', abuse.id, { err }))
  }

  notifyOnAbuseMessage (abuse: MAbuseSummary, message: MAbuseMessage): void {
    const models = this.notificationModels.newAbuseMessage

    logger.debug('Notify on abuse message', { abuse: abuse.id, message })

    this.sendNotifications(models, { abuse, message })
      .catch(err => logger.error('Cannot notify on new abuse %d message.', abuse.id, { err }))
  }

  notifyOfNewPeerTubeVersion (application: MApplication, latestVersion: string) {
    const models = this.notificationModels.newPeertubeVersion

    logger.debug('Notify on new peertube version', { currentVersion: application.version, latestVersion })

    this.sendNotifications(models, { application, latestVersion })
      .catch(err => logger.error('Cannot notify on new PeerTube version %s.', latestVersion, { err }))
  }

  notifyOfNewPluginVersion (plugin: MPlugin) {
    const models = this.notificationModels.newPluginVersion

    logger.debug('Notify on new plugin version', { plugin: plugin.name })

    this.sendNotifications(models, plugin)
      .catch(err => logger.error('Cannot notify on new plugin version %s.', plugin.name, { err }))
  }

  notifyOfAutomaticBlocklist (options: {
    blockedAccountsCount: number
    blockedHostsCount: number
    unblockedAccountsCount: number
    unblockedHostsCount: number
  }) {
    const models = this.notificationModels.automaticBlocklist

    logger.debug(`Notify on automatic blocklist subscription update`, { ...options })

    this.sendNotifications(models, options)
      .catch(err => logger.error(`Cannot notify on automatic blocklist update.`, { err, ...options }))
  }

  notifyOfFinishedVideoStudioEdition (video: MVideoFull) {
    const models = this.notificationModels.videoStudioEditionFinished

    logger.debug('Notify on finished video studio edition', { video: video.url })

    this.sendNotifications(models, { video, success: true })
      .catch(err => logger.error('Cannot notify on finished studio edition %s.', video.url, { err }))
  }

  notifyOfFailedVideoStudioEdition (video: MVideoFull) {
    const models = this.notificationModels.videoStudioEditionFinished

    logger.debug('Notify on failed video studio edition', { video: video.url })

    this.sendNotifications(models, { video, success: false })
      .catch(err => logger.error('Cannot notify on failed studio edition %s.', video.url, { err }))
  }

  notifyOfFailedVideoDuplication (video: MVideoFull) {
    const models = this.notificationModels.videoDuplicationFailed

    logger.debug('Notify on failed video duplication', { video: video.url })

    this.sendNotifications(models, video)
      .catch(err => logger.error('Cannot notify on failed duplication %s.', video.url, { err }))
  }

  notifyOfGeneratedVideoTranscription (caption: MVideoCaptionVideo) {
    const models = this.notificationModels.videoTranscriptionGenerated
    const video = caption.Video

    logger.debug('Notify on generated video transcription', { language: caption.language, video: video.url })

    this.sendNotifications(models, caption)
      .catch(err => logger.error('Cannot notify on generated video transcription %s of video %s.', caption.language, video.url, { err }))
  }

  notifyOfChannelCollaboratorInvitation (collaborator: MChannelCollaboratorAccount, channel: MChannelAccountDefault) {
    const models = this.notificationModels.channelCollaboratorInvitation

    const channelName = channel.Actor.preferredUsername
    const collaboratorName = collaborator.Account.Actor.preferredUsername

    logger.debug('Notify on channel collaborator invitation', { channelName, collaboratorName })

    this.sendNotifications(models, { channel, collaborator })
      .catch(err => logger.error(`Cannot notify ${collaboratorName} of invitation to collaborate to channel ${channelName}`, { err }))
  }

  notifyOfAcceptedChannelCollaborator (collaborator: MChannelCollaboratorAccount, channel: MChannelDefault) {
    const models = this.notificationModels.channelCollaborationAccepted

    const channelName = channel.Actor.preferredUsername
    const channelOwner = collaborator.Account.Actor.preferredUsername

    logger.debug('Notify of accepted channel collaboration invitation', { channelName, channelOwner })

    this.sendNotifications(models, { channel, collaborator })
      .catch(err => logger.error(`Cannot notify ${channelOwner} of accepted invitation to collaborate to channel ${channelName}`, { err }))
  }

  notifyOfRefusedChannelCollaborator (collaborator: MChannelCollaboratorAccount, channel: MChannelDefault) {
    const models = this.notificationModels.channelCollaborationRefused

    const channelName = channel.Actor.preferredUsername
    const channelOwner = collaborator.Account.Actor.preferredUsername

    logger.debug('Notify of refused channel collaboration invitation', { channelName, channelOwner })

    this.sendNotifications(models, { channel, collaborator })
      .catch(err => logger.error(`Cannot notify ${channelOwner} of refused invitation to collaborate to channel ${channelName}`, { err }))
  }

  // ---------------------------------------------------------------------------
  // Video ownership change notifications
  // ---------------------------------------------------------------------------

  notifyOfRequestedVideoOwnershipChange (changeOwnership: MChangeOwnershipFull) {
    const models = this.notificationModels.changeVideoOwnershipRequest

    logger.debug('Notify on requested video ownership change', { id: changeOwnership.id, video: changeOwnership.Video.url })

    this.sendNotifications(models, changeOwnership)
      .catch(err => logger.error('Cannot notify requested video ownership change %d.', changeOwnership.id, { err }))
  }

  notifyOfAcceptedVideoOwnershipChange (changeOwnership: MChangeOwnershipFull) {
    const models = this.notificationModels.changeVideoOwnershipAccepted

    logger.debug('Notify on accepted video ownership change', { id: changeOwnership.id, video: changeOwnership.Video.url })

    this.sendNotifications(models, changeOwnership)
      .catch(err => logger.error('Cannot notify accepted video ownership change %d.', changeOwnership.id, { err }))
  }

  notifyOfRejectedVideoOwnershipChange (changeOwnership: MChangeOwnershipFull) {
    const models = this.notificationModels.changeVideoOwnershipRejected

    logger.debug('Notify on rejected video ownership change', { id: changeOwnership.id, video: changeOwnership.Video.url })

    this.sendNotifications(models, changeOwnership)
      .catch(err => logger.error('Cannot notify rejected video ownership change %d.', changeOwnership.id, { err }))
  }

  // ---------------------------------------------------------------------------
  // Channel ownership change notifications
  // ---------------------------------------------------------------------------

  notifyOfRequestedChannelOwnershipChange (changeOwnership: MChangeOwnershipFull) {
    const models = this.notificationModels.changeChannelOwnershipRequest

    const channelName = changeOwnership.VideoChannel.Actor.preferredUsername

    logger.debug(`Notify on requested channel ${channelName} ownership change`, { id: changeOwnership.id, channelName })

    this.sendNotifications(models, changeOwnership)
      .catch(err => logger.error('Cannot notify requested channel ownership change %d.', changeOwnership.id, { err }))
  }

  notifyOfAcceptedChannelOwnershipChange (changeOwnership: MChangeOwnershipFull) {
    const models = this.notificationModels.changeChannelOwnershipAccepted

    const channelName = changeOwnership.VideoChannel.Actor.preferredUsername

    logger.debug(`Notify on accepted channel ${channelName} ownership change`, { id: changeOwnership.id, channelName })

    this.sendNotifications(models, changeOwnership)
      .catch(err => logger.error('Cannot notify accepted channel ownership change %d.', changeOwnership.id, { err }))
  }

  notifyOfRejectedChannelOwnershipChange (changeOwnership: MChangeOwnershipFull) {
    const models = this.notificationModels.changeChannelOwnershipRejected

    const channelName = changeOwnership.VideoChannel.Actor.preferredUsername

    logger.debug(`Notify on rejected channel ${channelName} ownership change`, { id: changeOwnership.id, channelName })

    this.sendNotifications(models, changeOwnership)
      .catch(err => logger.error('Cannot notify rejected channel ownership change %d.', changeOwnership.id, { err }))
  }

  // ---------------------------------------------------------------------------

  private async notify<T> (object: AbstractNotification<T>) {
    await object.prepare()

    const users = object.getTargetUsers()

    if (users.length === 0) return
    if (await object.isDisabled()) return

    object.log()

    for (const usersChunk of chunk(users, NOTIFICATIONS_CHUNK_SIZE)) {
      try {
        await this.notifyUsers(object, usersChunk)
      } catch (err) {
        // Don't prevent the users of the next chunks from being notified
        logger.error(`Cannot notify a chunk of ${usersChunk.length} users`, { err })
      }
    }
  }

  private async notifyUsers<T> (object: AbstractNotification<T>, users: MUserWithNotificationSetting[]) {
    const toCreate: NotificationToCreate[] = []

    for (const user of users) {
      const setting = object.getSetting(user)

      const notification = object.createNotification(user)

      const { webNotificationEnabled, emailNotificationEnabled } = await Hooks.wrapObject(
        {
          webNotificationEnabled: this.isWebNotificationEnabled(setting),
          emailNotificationEnabled: this.isEmailEnabled(user, setting)
        },
        'filter:notifier.notification.enabled.result',
        { user, notification }
      )

      toCreate.push({ webNotificationEnabled, emailNotificationEnabled, user, notification })
    }

    const allCreated = await this.saveWebNotifications(toCreate)

    for (const created of allCreated) {
      if (created.webNotificationEnabled) {
        PeerTubeSocket.Instance.sendNotification(created.user.id, created.notification)
      }

      Hooks.runAction('action:notifier.notification.created', created)
    }

    for (const { user, emailNotificationEnabled } of allCreated) {
      if (!emailNotificationEnabled) continue

      const payload = await object.createEmail(user)
      JobQueue.Instance.createJobAsync({ type: 'email', payload })
    }
  }

  // Returns `toCreate` without the notifications we could not save
  private async saveWebNotifications (toCreate: NotificationToCreate[]) {
    try {
      await bulkSaveInstances({
        model: UserNotificationModel,
        instances: toCreate.filter(c => c.webNotificationEnabled).map(c => c.notification)
      })

      return toCreate
    } catch (err) {
      logger.warn('Cannot save notifications in bulk, saving them one by one', { err })
    }

    const saved: NotificationToCreate[] = []

    for (const created of toCreate) {
      try {
        if (created.webNotificationEnabled) await created.notification.save()

        saved.push(created)
      } catch (err) {
        logger.warn(`Cannot save notification of user ${created.user.username}, skipping it`, { err })
      }
    }

    return saved
  }

  private isEmailEnabled (user: MUser, value: UserNotificationSettingValueType) {
    if (hasUnverifiedEmail(user)) return false

    return (value & UserNotificationSettingValue.EMAIL) === UserNotificationSettingValue.EMAIL
  }

  private isWebNotificationEnabled (value: UserNotificationSettingValueType) {
    return (value & UserNotificationSettingValue.WEB) === UserNotificationSettingValue.WEB
  }

  private async sendNotifications<T> (models: (new(payload: T) => AbstractNotification<T>)[], payload: T) {
    for (const model of models) {
      // oxlint-disable-next-line new-cap
      await this.notify(new model(payload))
    }
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}

// ---------------------------------------------------------------------------

export {
  Notifier
}
