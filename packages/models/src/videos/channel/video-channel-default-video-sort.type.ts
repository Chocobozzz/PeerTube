// Sorts a channel can choose to display its videos by default
// They are always available in the sort select of the channel page, whatever the instance trending configuration
export const VIDEO_CHANNEL_DEFAULT_VIDEO_SORTS = [
  '-publishedAt',
  '-originallyPublishedAt',
  'name',
  '-views'
] as const

export type VideoChannelDefaultVideoSort = typeof VIDEO_CHANNEL_DEFAULT_VIDEO_SORTS[number]

export const VIDEO_CHANNEL_DEFAULT_VIDEO_SORT_DEFAULT: VideoChannelDefaultVideoSort = '-publishedAt'
