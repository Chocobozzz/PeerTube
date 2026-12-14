import { buildUUID } from '@peertube/peertube-node-utils'
import { createLogger } from '@server/helpers/logger.js'
import { LRU_CACHE, VIDEO_FILE_TOKEN_LIFETIME } from '@server/initializers/constants.js'
import {
  getVideoTokenTTL,
  hashVideoTokenAccessToken,
  isVideoTokenRevoked,
  isVideoTokenRevokedForVideo,
  Redis,
  RedisChannels
} from '@server/lib/redis/index.js'
import { UserModel } from '@server/models/user/user.js'
import { MUserAccountUrl } from '@server/types/models/index.js'
import { LRUCache } from 'lru-cache'
import { TokensCache } from './auth/tokens-cache.js'

const logger = createLogger()

type ResolvedToken = {
  videoUUID: string
  user?: MUserAccountUrl
}

// ---------------------------------------------------------------------------
// Create temporary tokens that can be used as URL query parameters to access video static files
// ---------------------------------------------------------------------------

class VideoTokensManager {
  private static instance: VideoTokensManager

  // A player requests many files with the same token, so resolve it once per process
  private readonly resolvedTokens = new LRUCache<string, ResolvedToken>({
    max: LRU_CACHE.VIDEO_TOKENS.MAX_SIZE,
    ttl: VIDEO_FILE_TOKEN_LIFETIME,
    onInsert: (resolved, token) => {
      addToIndex(this.tokensOfVideo, resolved.videoUUID, token)

      if (!resolved.user) return

      addToIndex(this.tokensOfUser, resolved.user.id, token)
    },
    dispose: (resolved, token) => {
      removeFromIndex(this.tokensOfVideo, resolved.videoUUID, token)

      if (!resolved.user) return

      removeFromIndex(this.tokensOfUser, resolved.user.id, token)
    }
  })

  private readonly tokensOfUser = new Map<number, Set<string>>()
  private readonly tokensOfVideo = new Map<string, Set<string>>()

  // Concurrent requests using a token that is not resolved yet share the same Redis and database queries
  private readonly pendingResolutions = new Map<string, Promise<ResolvedToken>>()

  // Prevent concurrency issues on user or video invalidation
  // Global on purpose: any invalidation during a load prevents caching its result (safe and rare)
  private invalidations = 0

  private constructor () {
    TokensCache.Instance.registerUserTokensDeletedHandler(userId => this.deleteUserTokensLocally(userId))
  }

  async create (options: {
    user: MUserAccountUrl
    // OAuth access token of the session generating this token, if any
    accessToken: string
    videoUUID: string
  }) {
    const { user, accessToken, videoUUID } = options
    const { token, expires, createdAt } = this.generateVideoToken()

    // The user may be invalidated while we write the token, prevent caching it if that happens
    const invalidationsBefore = this.invalidations

    await Redis.Instance.setVideoToken(token, {
      videoUUID,
      userId: user?.id,
      accessTokenHash: user ? hashVideoTokenAccessToken(accessToken) : undefined,
      expires: expires.getTime(),
      createdAt: createdAt.getTime()
    })

    const ttl = getVideoTokenTTL(expires.getTime())
    if (ttl > 0 && invalidationsBefore === this.invalidations) {
      this.resolvedTokens.set(token, { videoUUID, user }, { ttl })
    }

    return { token, expires }
  }

  async listenForInvalidations () {
    await RedisChannels.videoTokensInvalidation.subscribe(payload => {
      if (payload?.videoUUID) this.deleteVideoTokensLocally(payload.videoUUID)
    })
  }

  async revokeVideoTokens (videoUUID: string) {
    await Redis.Instance.setVideoTokensRevocation(videoUUID, Date.now())

    this.deleteVideoTokensLocally(videoUUID)
    RedisChannels.videoTokensInvalidation.broadcast({ videoUUID })
  }

  // Check the token exists for this video and resolve the user that generated it
  async resolveToken (options: {
    token: string
    videoUUID: string
  }): Promise<{ valid: boolean, user?: MUserAccountUrl }> {
    const resolved = this.resolvedTokens.get(options.token) ?? await this.loadTokenFromRedis(options.token)

    if (!resolved || resolved.videoUUID !== options.videoUUID) return { valid: false }

    return { valid: true, user: resolved.user }
  }

  static get Instance () {
    return this.instance || (this.instance = new this())
  }

  // ---------------------------------------------------------------------------
  // Private
  // ---------------------------------------------------------------------------

  private loadTokenFromRedis (token: string) {
    const pending = this.pendingResolutions.get(token)
    if (pending !== undefined) return pending

    const loading = this.loadToken(token)
      .finally(() => this.pendingResolutions.delete(token))

    this.pendingResolutions.set(token, loading)

    return loading
  }

  private async loadToken (token: string): Promise<ResolvedToken> {
    // Ensure we don't reload a token while a user is invalidated
    const invalidationsBefore = this.invalidations

    const payload = await Redis.Instance.getVideoToken(token)
    if (!payload) return undefined

    const ttl = getVideoTokenTTL(payload.expires)
    if (ttl <= 0) return undefined

    const videoRevokedAt = await Redis.Instance.getVideoTokensRevocation(payload.videoUUID)

    if (isVideoTokenRevokedForVideo(payload, videoRevokedAt)) {
      logger.debug('Video file token of video %s generated before the revocation of its tokens.', payload.videoUUID)

      return undefined
    }

    let user: MUserAccountUrl

    if (payload.userId) {
      const revocation = await Redis.Instance.getUserVideoTokensRevocation(payload.userId)

      if (isVideoTokenRevoked(payload, revocation)) {
        logger.debug('Video file token of user %d generated by a revoked session.', payload.userId)

        return undefined
      }

      // The user may have been deleted since the token was generated
      user = await UserModel.loadByIdWithAccountUrl(payload.userId)

      if (!user) {
        logger.debug('Video file token of user %d that does not exist anymore.', payload.userId)

        return undefined
      }

      if (user.blocked) {
        logger.debug('Video file token of blocked user %d.', payload.userId)

        return undefined
      }
    }

    const resolved: ResolvedToken = { videoUUID: payload.videoUUID, user }

    if (invalidationsBefore === this.invalidations) {
      this.resolvedTokens.set(token, resolved, { ttl })
    }

    return resolved
  }

  private deleteUserTokensLocally (userId: number) {
    this.invalidations++

    this.deleteTokensLocally(this.tokensOfUser.get(userId))
  }

  private deleteVideoTokensLocally (videoUUID: string) {
    this.invalidations++

    this.deleteTokensLocally(this.tokensOfVideo.get(videoUUID))
  }

  private deleteTokensLocally (tokens: Set<string>) {
    if (!tokens) return

    // Copy the set: deleting a token updates it
    for (const token of [ ...tokens ]) {
      this.resolvedTokens.delete(token)
    }
  }

  private generateVideoToken () {
    const token = buildUUID()
    const createdAt = new Date()
    const expires = new Date(createdAt.getTime() + VIDEO_FILE_TOKEN_LIFETIME)

    return { token, expires, createdAt }
  }
}

// ---------------------------------------------------------------------------

function addToIndex<K> (index: Map<K, Set<string>>, key: K, token: string) {
  if (index.has(key)) {
    index.get(key).add(token)
  } else {
    index.set(key, new Set([ token ]))
  }
}

function removeFromIndex<K> (index: Map<K, Set<string>>, key: K, token: string) {
  const tokens = index.get(key)
  if (!tokens) return

  tokens.delete(token)
  if (tokens.size === 0) index.delete(key)
}

// ---------------------------------------------------------------------------

export {
  VideoTokensManager
}
