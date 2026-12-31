import express from 'express'
import { forceNumber } from '@peertube/peertube-core-utils'
import { VideosExistInPlaylists } from '@peertube/peertube-models'
import { uuidToShort } from '@peertube/peertube-node-utils'
import { asyncMiddleware, authenticate } from '../../../middlewares/index.js'
import { doVideosInPlaylistExistValidator } from '../../../middlewares/validators/videos/video-playlists.js'
import { VideoPlaylistElementModel } from '../../../models/video/video-playlist-element.js'

const myVideoPlaylistsRouter = express.Router()

myVideoPlaylistsRouter.get(
  '/me/video-playlists/videos-exist',
  authenticate,
  doVideosInPlaylistExistValidator,
  asyncMiddleware(doVideosInPlaylistExist)
)

// ---------------------------------------------------------------------------

export {
  myVideoPlaylistsRouter
}

// ---------------------------------------------------------------------------

async function doVideosInPlaylistExist (req: express.Request, res: express.Response) {
  const videoIds = req.query.videoIds.map(i => forceNumber(i))
  const user = res.locals.oauth.token.User

  const elements = await VideoPlaylistElementModel.listElementsOfVideos({ accountId: user.Account.id, videoIds })

  const existObject: VideosExistInPlaylists = {}

  for (const videoId of videoIds) {
    existObject[videoId] = []
  }

  for (const element of elements) {
    existObject[element.videoId].push({
      playlistElementId: element.id,
      playlistId: element.playlistId,
      playlistDisplayName: element.playlistName,
      playlistShortUUID: uuidToShort(element.playlistUUID),
      startTimestamp: element.startTimestamp,
      stopTimestamp: element.stopTimestamp
    })
  }

  return res.json(existObject)
}
