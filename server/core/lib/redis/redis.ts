import { ActivityType, UserSignupClientType } from '@peertube/peertube-models'
import { RedisOptions } from 'ioredis'
import * as actorFollowHealth from './actor-follow-health.js'
import { ActorFollowHealthKind } from './actor-follow-health.js'
import * as apUnavailability from './ap-unavailability.js'
import * as contactForm from './contact-form.js'
import * as dbRecentWrites from './db-recent-writes.js'
import * as emailVerification from './email-verification.js'
import * as externalAuthTokens from './external-auth-tokens.js'
import * as forgotPassword from './forgot-password.js'
import * as inboxStats from './inbox-stats.js'
import * as locks from './locks.js'
import * as localVideoStatCounters from './local-video-stat-counters.js'
import * as loginFailures from './login-failures.js'
import * as pluginSharedState from './plugin-shared-state.js'
import * as primaryRegisteredPlugins from './primary-registered-plugins.js'
import * as processHeartbeats from './process-heartbeats.js'
import { ProcessHeartbeat } from './process-heartbeats.js'
import * as rateLimit from './rate-limit.js'
import {
  buildLoggedRedisClientOptions,
  duplicateRedisClient,
  getRedisClient,
  getRedisPrefix,
  initRedisClient,
  isRedisConnected,
  isRedisInitialized,
  onRedisConnect,
  quitRedisClient,
  StatKind
} from './redis-client.js'
import * as remoteAbuses from './remote-abuses.js'
import * as remoteVideoStats from './remote-video-stats.js'
import * as sharedInstanceConfig from './shared-instance-config.js'
import * as signupClient from './signup-client.js'
import * as twoFactorRequest from './two-factor-request.js'
import * as uploadSession from './upload-session.js'
import * as videoDownload from './video-download.js'
import * as videoStatCounters from './video-stat-counters.js'
import * as videoTokens from './video-tokens.js'
import { VideoTokenPayload } from './video-tokens.js'
import * as videoView from './video-view.js'
import * as videoViewerCounters from './video-viewer-counters.js'
import { AddVideoViewerCounterOptions } from './video-viewer-counters.js'
import * as youtubeDLCookies from './youtube-dl-cookies.js'
import * as videoViewerStats from './video-viewer-stats.js'
import { LocalVideoViewer, MergeLocalVideoViewerOptions } from './video-viewer-stats.js'

// Facade over the per-theme Redis modules in this directory
export class Redis {
  private static instance: Redis

  private constructor () {
  }

  init () {
    return initRedisClient()
  }

  quit () {
    return quitRedisClient()
  }

  static getRedisClientOptions (name?: string, options: RedisOptions = {}, logOptions = false): RedisOptions {
    return buildLoggedRedisClientOptions(name, options, logOptions)
  }

  getClient () {
    return getRedisClient()
  }

  duplicateClient (name: string) {
    return duplicateRedisClient(name)
  }

  getPrefix () {
    return getRedisPrefix()
  }

  isConnected () {
    return isRedisConnected()
  }

  isInitialized () {
    return isRedisInitialized()
  }

  onConnect (listener: () => void) {
    onRedisConnect(listener)
  }

  /* ************ Forgot password ************ */

  setResetPasswordVerificationString (userId: number) {
    return forgotPassword.setResetPasswordVerificationString(userId)
  }

  setCreatePasswordVerificationString (userId: number) {
    return forgotPassword.setCreatePasswordVerificationString(userId)
  }

  removePasswordVerificationString (userId: number) {
    return forgotPassword.removePasswordVerificationString(userId)
  }

  getResetPasswordVerificationString (userId: number) {
    return forgotPassword.getResetPasswordVerificationString(userId)
  }

  /* ************ Two factor auth request ************ */

  setTwoFactorRequest (userId: number, otpSecret: string) {
    return twoFactorRequest.setTwoFactorRequest(userId, otpSecret)
  }

  getTwoFactorRequestToken (userId: number, requestToken: string) {
    return twoFactorRequest.getTwoFactorRequestToken(userId, requestToken)
  }

  /* ************ Login failures ************ */

  reserveLoginAttempt (userId: number, ip: string) {
    return loginFailures.reserveLoginAttempt(userId, ip)
  }

  releaseLoginAttempt (userId: number, ip: string) {
    return loginFailures.releaseLoginAttempt(userId, ip)
  }

  getLoginFailures (userId: number) {
    return loginFailures.getLoginFailures(userId)
  }

  deleteLoginFailures (userId: number) {
    return loginFailures.deleteLoginFailures(userId)
  }

  /* ************ Rate limit ************ */

  incrementRateLimit (options: { key: string, hits: number, windowMs: number }) {
    return rateLimit.incrementRateLimit(options)
  }

  getRateLimit (key: string) {
    return rateLimit.getRateLimit(key)
  }

  resetRateLimit (key: string) {
    return rateLimit.resetRateLimit(key)
  }

  /* ************ Email verification ************ */

  setUserVerifyEmailVerificationString (userId: number, isPendingEmail: boolean, email: string) {
    return emailVerification.setUserVerifyEmailVerificationString(userId, isPendingEmail, email)
  }

  getUserVerifyEmailLink (userId: number, isPendingEmail: boolean) {
    return emailVerification.getUserVerifyEmailLink(userId, isPendingEmail)
  }

  deleteUserVerifyEmailLink (userId: number, isPendingEmail: boolean) {
    return emailVerification.deleteUserVerifyEmailLink(userId, isPendingEmail)
  }

  setRegistrationVerifyEmailVerificationString (registrationId: number) {
    return emailVerification.setRegistrationVerifyEmailVerificationString(registrationId)
  }

  getRegistrationVerifyEmailLink (registrationId: number) {
    return emailVerification.getRegistrationVerifyEmailLink(registrationId)
  }

  deleteRegistrationVerifyEmailLink (registrationId: number) {
    return emailVerification.deleteRegistrationVerifyEmailLink(registrationId)
  }

  /* ************ Signup client ************ */

  setUserSignupClient (userId: number, client: UserSignupClientType) {
    return signupClient.setUserSignupClient(userId, client)
  }

  getUserSignupClient (userId: number) {
    return signupClient.getUserSignupClient(userId)
  }

  setRegistrationSignupClient (registrationId: number, client: UserSignupClientType) {
    return signupClient.setRegistrationSignupClient(registrationId, client)
  }

  getRegistrationSignupClient (registrationId: number) {
    return signupClient.getRegistrationSignupClient(registrationId)
  }

  /* ************ Contact form per IP ************ */

  setContactFormIp (ip: string) {
    return contactForm.setContactFormIp(ip)
  }

  doesContactFormIpExist (ip: string) {
    return contactForm.doesContactFormIpExist(ip)
  }

  /* ************ Views per IP ************ */

  setSessionIdVideoView (ip: string, videoUUID: string) {
    return videoView.setSessionIdVideoView(ip, videoUUID)
  }

  doesVideoSessionIdViewExist (sessionId: string, videoUUID: string) {
    return videoView.doesVideoSessionIdViewExist(sessionId, videoUUID)
  }

  /* ************ Downloads per IP ************ */

  markLocalVideoDownloadOfIp (ip: string, videoUUID: string) {
    return videoDownload.markLocalVideoDownloadOfIp(ip, videoUUID)
  }

  /* ************ Video stats ************ */

  incrementVideoStatCounter (kind: StatKind, videoId: number, by?: number) {
    return videoStatCounters.incrementVideoStatCounter(kind, videoId, by)
  }

  listVideosStatCounters (hour: number) {
    return videoStatCounters.listVideosStatCounters(hour)
  }

  getAndDeleteVideoStatCounters (videoId: number, hour: number) {
    return videoStatCounters.getAndDeleteVideoStatCounters(videoId, hour)
  }

  /* ************ Remote video stats de-duplication ************ */

  markRemoteViewAsProcessed (viewId: string) {
    return remoteVideoStats.markRemoteViewAsProcessed(viewId)
  }

  markRemoteDownloadAsProcessed (downloadId: string) {
    return remoteVideoStats.markRemoteDownloadAsProcessed(downloadId)
  }

  incrementRemoteDownloadsOfHost (options: { host: string, videoId: number, by?: number }) {
    return remoteVideoStats.incrementRemoteDownloadsOfHost(options)
  }

  incrementRemoteViewsOfHost (options: { host: string, videoId: number, by: number }) {
    return remoteVideoStats.incrementRemoteViewsOfHost(options)
  }

  markRemoteVideoCountersAsProcessed (activityId: string) {
    return remoteVideoStats.markRemoteVideoCountersAsProcessed(activityId)
  }

  markRemoteVideoCountersAsLast (options: { kind: 'totals' | 'viewers', videoId: number, updated: Date }) {
    return remoteVideoStats.markRemoteVideoCountersAsLast(options)
  }

  /* ************ Remote abuses ************ */

  incrementRemoteAbusesOfHost (host: string) {
    return remoteAbuses.incrementRemoteAbusesOfHost(host)
  }

  /* ************ Local video stats buffer ************ */

  incrementLocalVideoStatCounter (kind: StatKind, videoId: number, by?: number) {
    return localVideoStatCounters.incrementLocalVideoStatCounter(kind, videoId, by)
  }

  listLocalVideoIdsWithStatCounters () {
    return localVideoStatCounters.listLocalVideoIdsWithStatCounters()
  }

  getAndDeleteLocalVideoStatCounters (videoId: number) {
    return localVideoStatCounters.getAndDeleteLocalVideoStatCounters(videoId)
  }

  /* ************ Video viewers stats ************ */

  getLocalVideoViewer (options: { key: string }): Promise<LocalVideoViewer> {
    return videoViewerStats.getLocalVideoViewer(options)
  }

  mergeLocalVideoViewer (options: MergeLocalVideoViewerOptions) {
    return videoViewerStats.mergeLocalVideoViewer(options)
  }

  listLocalVideoViewerKeys () {
    return videoViewerStats.listLocalVideoViewerKeys()
  }

  deleteLocalVideoViewersKeys (key: string) {
    return videoViewerStats.deleteLocalVideoViewersKeys(key)
  }

  /* ************ Shared instance config ************ */

  getSharedConfig () {
    return sharedInstanceConfig.getSharedConfig()
  }

  setSharedConfig (value: string) {
    return sharedInstanceConfig.setSharedConfig(value)
  }

  /* ************ Plugins registered by the primary process ************ */

  setPrimaryRegisteredPlugins (npmNames: string[]) {
    return primaryRegisteredPlugins.setPrimaryRegisteredPlugins(npmNames)
  }

  getPrimaryRegisteredPlugins () {
    return primaryRegisteredPlugins.getPrimaryRegisteredPlugins()
  }

  deletePrimaryRegisteredPlugins () {
    return primaryRegisteredPlugins.deletePrimaryRegisteredPlugins()
  }

  /* ************ State shared by the processes of a plugin ************ */

  getPluginSharedValue (npmName: string, key: string) {
    return pluginSharedState.getPluginSharedValue(npmName, key)
  }

  setPluginSharedValue (npmName: string, key: string, value: string, ttlMs?: number) {
    return pluginSharedState.setPluginSharedValue(npmName, key, value, ttlMs)
  }

  deletePluginSharedValue (npmName: string, key: string) {
    return pluginSharedState.deletePluginSharedValue(npmName, key)
  }

  deletePluginSharedValues (npmName: string) {
    return pluginSharedState.deletePluginSharedValues(npmName)
  }

  buildPluginSharedLockKey (npmName: string, key: string) {
    return pluginSharedState.buildPluginSharedLockKey(npmName, key)
  }

  /* ************ yt-dlp cookies of the primary process ************ */

  setYoutubeDLCookies (encrypted: string) {
    return youtubeDLCookies.setYoutubeDLCookies(encrypted)
  }

  getYoutubeDLCookies () {
    return youtubeDLCookies.getYoutubeDLCookies()
  }

  deleteYoutubeDLCookies () {
    return youtubeDLCookies.deleteYoutubeDLCookies()
  }

  /* ************ Video viewer counters ************ */

  listVideoIdsWithViewers () {
    return videoViewerCounters.listVideoIdsWithViewers()
  }

  listVideoViewerCounters<T> (videoId: number) {
    return videoViewerCounters.listVideoViewerCounters<T>(videoId)
  }

  addVideoViewerCounter (options: AddVideoViewerCounterOptions) {
    return videoViewerCounters.addVideoViewerCounter(options)
  }

  deleteVideoViewerCounters (videoId: number, viewerIds: string[], newTotal: number) {
    return videoViewerCounters.deleteVideoViewerCounters(videoId, viewerIds, newTotal)
  }

  deleteAllVideoViewerCounters (videoId: number) {
    return videoViewerCounters.deleteAllVideoViewerCounters(videoId)
  }

  addLocalViewerOfRemoteVideo (options: { videoId: number, viewerId: string, expires: number }) {
    return videoViewerCounters.addLocalViewerOfRemoteVideo(options)
  }

  countLocalViewersOfRemoteVideo (videoId: number) {
    return videoViewerCounters.countLocalViewersOfRemoteVideo(videoId)
  }

  /* ************ Resumable uploads final responses ************ */

  startUploadSession (uploadId: string) {
    return uploadSession.startUploadSession(uploadId)
  }

  isUploadSessionStarted (uploadId: string) {
    return uploadSession.isUploadSessionStarted(uploadId)
  }

  deleteUploadSession (uploadId: string) {
    return uploadSession.deleteUploadSession(uploadId)
  }

  /* ************ External auth tokens ************ */

  setExternalAuthToken (token: string, payload: object) {
    return externalAuthTokens.setExternalAuthToken(token, payload)
  }

  consumeExternalAuthToken<T> (token: string) {
    return externalAuthTokens.consumeExternalAuthToken<T>(token)
  }

  /* ************ Video file tokens ************ */

  setVideoToken (token: string, payload: VideoTokenPayload) {
    return videoTokens.setVideoToken(token, payload)
  }

  getVideoToken (token: string) {
    return videoTokens.getVideoToken(token)
  }

  setUserVideoTokensRevocation (userId: number, revocation: videoTokens.UserVideoTokensRevocation) {
    return videoTokens.setUserVideoTokensRevocation(userId, revocation)
  }

  getUserVideoTokensRevocation (userId: number) {
    return videoTokens.getUserVideoTokensRevocation(userId)
  }

  setVideoTokensRevocation (videoUUID: string, revokedAt: number) {
    return videoTokens.setVideoTokensRevocation(videoUUID, revokedAt)
  }

  getVideoTokensRevocation (videoUUID: string) {
    return videoTokens.getVideoTokensRevocation(videoUUID)
  }

  /* ************ Locks shared by the processes ************ */

  tryAcquireLock (lockKey: string, token: string, ttlMs: number) {
    return locks.tryAcquireLock(lockKey, token, ttlMs)
  }

  extendLock (lockKey: string, token: string, ttlMs: number) {
    return locks.extendLock(lockKey, token, ttlMs)
  }

  releaseLock (lockKey: string, token: string) {
    return locks.releaseLock(lockKey, token)
  }

  /* ************ Database recent writes ************ */

  setUserRecentDbWrite (userId: number, ttlMs: number) {
    return dbRecentWrites.setUserRecentDbWrite(userId, ttlMs)
  }

  hasUserRecentDbWrite (userId: number) {
    return dbRecentWrites.hasUserRecentDbWrite(userId)
  }

  /* ************ Actor follow health ************ */

  addActorFollowHealth (kind: ActorFollowHealthKind, values: string[]) {
    return actorFollowHealth.addActorFollowHealth(kind, values)
  }

  popActorFollowHealth (kind: ActorFollowHealthKind) {
    return actorFollowHealth.popActorFollowHealth(kind)
  }

  updateLastBadInboxes (options: { reachableInboxes: string[], badInboxes: string[] }) {
    return actorFollowHealth.updateLastBadInboxes(options)
  }

  areLastBadInboxes (inboxes: string[]) {
    return actorFollowHealth.areLastBadInboxes(inboxes)
  }

  /* ************ AP resource unavailability ************ */

  addAPUnavailability (url: string) {
    return apUnavailability.addAPUnavailability(url)
  }

  /* ************ ActivityPub inbox stats ************ */

  resetInboxStats (startedAt: number) {
    return inboxStats.resetInboxStats(startedAt)
  }

  addInboxProcessed (type: ActivityType, success: boolean) {
    return inboxStats.addInboxProcessed(type, success)
  }

  getInboxStats () {
    return inboxStats.getInboxStats()
  }

  setInboxWaiting (processId: string, waiting: number) {
    return inboxStats.setInboxWaiting(processId, waiting)
  }

  removeInboxWaiting (processId: string) {
    return inboxStats.removeInboxWaiting(processId)
  }

  getInboxWaiting (staleAfterMs: number) {
    return inboxStats.getInboxWaiting(staleAfterMs)
  }

  /* ************ Process heartbeats ************ */

  setProcessHeartbeat (processId: string, heartbeat: ProcessHeartbeat) {
    return processHeartbeats.setProcessHeartbeat(processId, heartbeat)
  }

  removeProcessHeartbeat (processId: string) {
    return processHeartbeats.removeProcessHeartbeat(processId)
  }

  getProcessHeartbeats (staleAfterMs: number) {
    return processHeartbeats.getProcessHeartbeats(staleAfterMs)
  }

  /* ************ Keys generation ************ */

  generateSessionIdViewKey (sessionId: string, videoUUID: string) {
    return videoView.generateSessionIdViewKey(sessionId, videoUUID)
  }

  generateIpDownloadKey (ip: string, videoUUID: string) {
    return videoDownload.generateIpDownloadKey(ip, videoUUID)
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }
}
