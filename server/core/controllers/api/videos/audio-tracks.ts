import {
  HttpStatusCode,
  ResultList,
  ServerErrorCode,
  UserRight,
  VideoAudioTrack,
  VideoAudioTrackCreate,
  VideoChannelActivityAction
} from '@peertube/peertube-models'
import { retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { createReqFiles } from '@server/helpers/express-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { MIMETYPES } from '@server/initializers/constants.js'
import { scheduleVideoFederation } from '@server/lib/activitypub/videos/index.js'
import { auditLog, buildVideoAudioTrackAuditEntity, getAuditActorFromRes } from '@server/lib/audit-log/index.js'
import { Hooks } from '@server/lib/plugins/hooks.js'
import {
  AudioTrackBeingTranscodedError,
  createLocalAudioTrack,
  deleteLocalAudioTrack,
  VideoBeingTranscodedError
} from '@server/lib/video-audio-tracks.js'
import { checkCanManageVideo } from '@server/middlewares/validators/shared/videos.js'
import { VideoAudioTrackModel } from '@server/models/video/video-audio-track.js'
import { VideoChannelActivityModel } from '@server/models/video/video-channel-activity.js'
import { MVideoAudioTrack } from '@server/types/models/index.js'
import express from 'express'
import {
  addVideoAudioTrackValidator,
  asyncMiddleware,
  authenticate,
  deleteVideoAudioTrackValidator,
  listVideoAudioTracksValidator,
  optionalAuthenticate
} from '../../../middlewares/index.js'

const logger = createLogger('api', 'audio-track')

const reqVideoAudioTrackAdd = createReqFiles([ 'audiofile' ], MIMETYPES.VIDEO_AUDIO_TRACK.MIMETYPE_EXT)

const videoAudioTracksRouter = express.Router()

videoAudioTracksRouter.get(
  '/:videoId/audio-tracks',
  optionalAuthenticate,
  asyncMiddleware(listVideoAudioTracksValidator),
  asyncMiddleware(listVideoAudioTracks)
)

videoAudioTracksRouter.put(
  '/:videoId/audio-tracks/:audioTrackLanguage',
  authenticate,
  reqVideoAudioTrackAdd,
  asyncMiddleware(addVideoAudioTrackValidator),
  asyncMiddleware(addVideoAudioTrack)
)

videoAudioTracksRouter.delete(
  '/:videoId/audio-tracks/:audioTrackLanguage',
  authenticate,
  asyncMiddleware(deleteVideoAudioTrackValidator),
  asyncMiddleware(deleteVideoAudioTrack)
)

export {
  videoAudioTracksRouter
}

async function listVideoAudioTracks (req: express.Request, res: express.Response) {
  const video = res.locals.videoFull
  const playlist = video.getHLSPlaylist()

  if (!playlist) return res.json({ total: 0, data: [] } satisfies ResultList<VideoAudioTrack>)

  const canSeeUnpublishedTracks = await checkCanManageVideo({
    user: res.locals.oauth?.token.User,
    video,
    right: UserRight.UPDATE_ANY_VIDEO,
    req,
    res: null,
    checkIsLocal: true,
    checkIsOwner: false
  })

  const audioTracks = canSeeUnpublishedTracks
    ? await VideoAudioTrackModel.listByPlaylistId(playlist.id)
    : await VideoAudioTrackModel.listPublishedByPlaylistId(playlist.id)

  return res.json({
    total: audioTracks.length,
    data: audioTracks.map(a => a.toFormattedJSON(video, playlist))
  } satisfies ResultList<VideoAudioTrack>)
}

function addVideoAudioTrack (req: express.Request, res: express.Response) {
  const video = res.locals.videoFull

  return logger.withContext([ video.uuid ], async () => {
    const { label } = req.body as Pick<VideoAudioTrackCreate, 'label'>

    let audioTrack: MVideoAudioTrack

    try {
      audioTrack = await createLocalAudioTrack({
        video,
        user: res.locals.oauth.token.User,
        language: req.params.audioTrackLanguage,
        label,
        file: req.files['audiofile'][0]
      })
    } catch (err) {
      if (err instanceof VideoBeingTranscodedError) {
        return res.fail({
          status: HttpStatusCode.CONFLICT_409,
          type: ServerErrorCode.VIDEO_ALREADY_BEING_TRANSCODED,
          message: req.t('This video is already being transcoded')
        })
      }

      if (!(err instanceof AudioTrackBeingTranscodedError)) throw err

      return res.fail({
        status: HttpStatusCode.CONFLICT_409,
        message: req.t('This audio track is already being transcoded')
      })
    }

    await addAudioTrackActivity(res)

    auditLog.create(getAuditActorFromRes(res), () => buildVideoAudioTrackAuditEntity({ video, audioTrack }))

    Hooks.runAction('action:api.video-audio-track.created', { audioTrack, req, res })

    return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
  })
}

function deleteVideoAudioTrack (req: express.Request, res: express.Response) {
  const video = res.locals.videoFull
  const audioTrack = res.locals.videoAudioTrack

  return logger.withContext([ video.uuid ], async () => {
    await deleteLocalAudioTrack(audioTrack.id)

    await addAudioTrackActivity(res)
    scheduleVideoFederation({ video })

    logger.info('Audio track %s of video %s deleted.', audioTrack.language, video.uuid)

    auditLog.delete(getAuditActorFromRes(res), () => buildVideoAudioTrackAuditEntity({ video, audioTrack }))

    Hooks.runAction('action:api.video-audio-track.deleted', { audioTrack, req, res })

    return res.sendStatus(HttpStatusCode.NO_CONTENT_204)
  })
}

function addAudioTrackActivity (res: express.Response) {
  const video = res.locals.videoFull

  return retryTransactionWrapper(() => {
    return runTransaction(async t => {
      await VideoChannelActivityModel.addVideoActivity({
        action: VideoChannelActivityAction.UPDATE_AUDIO_TRACKS,
        user: res.locals.oauth.token.User,
        channel: video.VideoChannel,
        video,
        transaction: t
      })
    })
  })
}
