import { canVideoFileBeEdited } from '@peertube/peertube-core-utils'
import { VideoState, VideoStateType } from '@peertube/peertube-models'

type StateUnavailability = 'transcoding' | 'editing' | 'duplicating' | 'creation-failed' | 'importing' | 'other'

function getStateUnavailability (state: VideoStateType): StateUnavailability {
  if (canVideoFileBeEdited(state)) return undefined

  switch (state) {
    case VideoState.TO_TRANSCODE:
      return 'transcoding'

    case VideoState.TO_EDIT:
      return 'editing'

    case VideoState.TO_DUPLICATE:
      return 'duplicating'

    case VideoState.TO_DUPLICATE_FAILED:
    case VideoState.TO_EDIT_FAILED:
      return 'creation-failed'

    case VideoState.TO_IMPORT:
    case VideoState.TO_IMPORT_FAILED:
      return 'importing'

    default:
      return 'other'
  }
}

export function getReplaceFileUnavailability (options: {
  isLive: boolean
  replaceFileEnabled: boolean
  state: VideoStateType
  instanceName: string
}) {
  const { isLive, replaceFileEnabled, state, instanceName } = options

  if (!replaceFileEnabled) return $localize`File replacement is not enabled on ${instanceName}.`

  const stateUnavailability = getStateUnavailability(state)
  if (!stateUnavailability) return ''

  if (isLive) return $localize`File replacement is not available on a live.`

  switch (stateUnavailability) {
    case 'transcoding':
      return $localize`File replacement is not available while the video is being transcoded.`
    case 'editing':
      return $localize`File replacement is not available while the video is being edited.`
    case 'duplicating':
      return $localize`File replacement is not available while the video is being duplicated.`
    case 'creation-failed':
      return $localize`File replacement is not available on a video whose creation failed.`
    case 'importing':
      return $localize`File replacement is not available while the video is being imported.`
    default:
      return $localize`File replacement is not available.`
  }
}

export function getStudioUnavailability (options: {
  isLive: boolean
  studioEnabled: boolean
  state: VideoStateType
  instanceName: string
}) {
  const { isLive, studioEnabled, state, instanceName } = options

  if (!studioEnabled) return $localize`Studio is not enabled on ${instanceName}.`

  const stateUnavailability = getStateUnavailability(state)
  if (!stateUnavailability) return ''

  if (isLive) return $localize`Studio is not available on a live.`

  switch (stateUnavailability) {
    case 'transcoding':
      return $localize`Studio is not available while the video is being transcoded.`
    case 'editing':
      return $localize`Studio is not available while the video is being edited.`
    case 'duplicating':
      return $localize`Studio is not available while the video is being duplicated.`
    case 'creation-failed':
      return $localize`Studio is not available on a video whose creation failed.`
    case 'importing':
      return $localize`Studio is not available while the video is being imported.`
    default:
      return $localize`Studio is not available.`
  }
}

export function getAudioTracksUnavailability (options: {
  isLive: boolean
  hlsTranscodingEnabled: boolean
  hasHLSVideoStream: boolean
  state: VideoStateType
  instanceName: string
}) {
  const { isLive, hlsTranscodingEnabled, hasHLSVideoStream, state, instanceName } = options

  if (isLive) return $localize`Audio tracks are not available on a live.`

  if (!hlsTranscodingEnabled) {
    return $localize`You cannot add audio tracks because HLS transcoding is not enabled on ${instanceName}.`
  }

  const stateUnavailability = getStateUnavailability(state)

  if (stateUnavailability) {
    switch (stateUnavailability) {
      case 'transcoding':
        return $localize`You cannot add audio tracks while the video is being transcoded.`
      case 'editing':
        return $localize`You cannot add audio tracks while the video is being edited.`
      case 'duplicating':
        return $localize`You cannot add audio tracks while the video is being duplicated.`
      case 'creation-failed':
        return $localize`You cannot add audio tracks to a video whose creation failed.`
      case 'importing':
        return $localize`You cannot add audio tracks while the video is being imported.`
      default:
        return $localize`You cannot add audio tracks to this video for now.`
    }
  }

  if (!hasHLSVideoStream) {
    return $localize`You cannot add audio tracks to this video because it does not have an HLS version with a video stream.`
  }

  return ''
}
