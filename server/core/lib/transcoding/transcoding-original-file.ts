import { CONFIG } from '@server/initializers/config.js'
import { VideoSourceModel } from '@server/models/video/video-source.js'
import { MVideoWithFile } from '@server/types/models/index.js'
import { MVideoSource } from '@server/types/models/video/video-source.js'
import { isKeptOriginalSourceUsableForVideo } from './shared/original-file-helpers.js'

export {
  isKeptOriginalSourceUsableForVideo,
  videoSourceGetStreamTypes,
  videoSourceHasAudio,
  videoSourceHasVideo
} from './shared/original-file-helpers.js'

/**
 * Returns the latest kept original VideoSource if the setting is enabled and the kept file
 * can be used as a VOD transcoding source for this video, otherwise returns null to fall back
 * to existing playable files.
 */
export async function getUsableKeptOriginalSource (video: MVideoWithFile): Promise<MVideoSource | null> {
  if (CONFIG.TRANSCODING.ORIGINAL_FILE.USE_AS_TRANSCODING_SOURCE !== true) return null

  const videoSource = await VideoSourceModel.loadLatest(video.id)
  if (!isKeptOriginalSourceUsableForVideo(videoSource, video)) return null

  return videoSource
}
