const FIXTURE_INSTANCE_URL = 'https://peertube2.cpy.re'

const FIXTURE_URLS = {
  INTERNAL_WEB_VIDEO: `${FIXTURE_INSTANCE_URL}/w/pwfz7NizSdPD4mJcbbmNwa?mode=web-video&start=0`,
  INTERNAL_HLS_VIDEO: `${FIXTURE_INSTANCE_URL}/w/pwfz7NizSdPD4mJcbbmNwa?start=0`,

  INTERNAL_EMBED_WEB_VIDEO: `${FIXTURE_INSTANCE_URL}/videos/embed/pwfz7NizSdPD4mJcbbmNwa?mode=web-video&start=0`,
  INTERNAL_EMBED_HLS_VIDEO: `${FIXTURE_INSTANCE_URL}/videos/embed/pwfz7NizSdPD4mJcbbmNwa?start=0`,

  INTERNAL_HLS_ONLY_VIDEO: `${FIXTURE_INSTANCE_URL}/w/tKQmHcqdYZRdCszLUiWM3V?start=0`,
  INTERNAL_EMBED_HLS_ONLY_VIDEO: `${FIXTURE_INSTANCE_URL}/videos/embed/tKQmHcqdYZRdCszLUiWM3V?start=0`,

  WEB_VIDEO: `${FIXTURE_INSTANCE_URL}/w/122d093a-1ede-43bd-bd34-59d2931ffc5e`,

  HLS_EMBED: `${FIXTURE_INSTANCE_URL}/videos/embed/969bf103-7818-43b5-94a0-de159e13de50`,
  HLS_PLAYLIST_EMBED: `${FIXTURE_INSTANCE_URL}/video-playlists/embed/73804a40-da9a-40c2-b1eb-2c6d9eec8f0a`,

  LIVE_VIDEO: `${FIXTURE_INSTANCE_URL}/w/oBw6LwsMWWRkmXYfuYRpJd`,

  IMPORT_URL: 'https://download.cpy.re/peertube/good_video.mp4'
}

export {
  FIXTURE_INSTANCE_URL,
  FIXTURE_URLS
}
