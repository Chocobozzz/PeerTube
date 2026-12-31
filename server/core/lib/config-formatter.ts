import { CONFIG } from '@server/initializers/config.js'
import { CONSTRAINTS_FIELDS } from '@server/initializers/constants.js'

export function buildCommonConfig () {
  return {
    instanceSocial: {
      blueskyLink: CONFIG.INSTANCE.SOCIAL.BLUESKY,
      mastodonLink: CONFIG.INSTANCE.SOCIAL.MASTODON_LINK,
      xLink: CONFIG.INSTANCE.SOCIAL.X_LINK,
      externalLink: CONFIG.INSTANCE.SOCIAL.EXTERNAL_LINK
    },

    instanceCustomizations: {
      javascript: CONFIG.INSTANCE.CUSTOMIZATIONS.JAVASCRIPT,
      css: CONFIG.INSTANCE.CUSTOMIZATIONS.CSS
    },

    themeCustomization: {
      primaryColor: CONFIG.THEME.CUSTOMIZATION.PRIMARY_COLOR,
      onPrimaryColor: CONFIG.THEME.CUSTOMIZATION.ON_PRIMARY_COLOR,
      foregroundColor: CONFIG.THEME.CUSTOMIZATION.FOREGROUND_COLOR,
      backgroundColor: CONFIG.THEME.CUSTOMIZATION.BACKGROUND_COLOR,
      backgroundSecondaryColor: CONFIG.THEME.CUSTOMIZATION.BACKGROUND_SECONDARY_COLOR,
      menuForegroundColor: CONFIG.THEME.CUSTOMIZATION.MENU_FOREGROUND_COLOR,
      menuBackgroundColor: CONFIG.THEME.CUSTOMIZATION.MENU_BACKGROUND_COLOR,
      menuBorderRadius: CONFIG.THEME.CUSTOMIZATION.MENU_BORDER_RADIUS,
      headerForegroundColor: CONFIG.THEME.CUSTOMIZATION.HEADER_FOREGROUND_COLOR,
      headerBackgroundColor: CONFIG.THEME.CUSTOMIZATION.HEADER_BACKGROUND_COLOR,
      inputBorderRadius: CONFIG.THEME.CUSTOMIZATION.INPUT_BORDER_RADIUS
    },

    clientHeader: {
      hideInstanceName: CONFIG.CLIENT.HEADER.HIDE_INSTANCE_NAME
    },

    clientBrowseVideos: {
      defaultSort: CONFIG.CLIENT.BROWSE_VIDEOS.DEFAULT_SORT,
      defaultScope: CONFIG.CLIENT.BROWSE_VIDEOS.DEFAULT_SCOPE,
      includeScheduledLive: CONFIG.CLIENT.BROWSE_VIDEOS.INCLUDE_SCHEDULED_LIVE
    },

    clientMenu: {
      login: {
        redirectOnSingleExternalAuth: CONFIG.CLIENT.MENU.LOGIN.REDIRECT_ON_SINGLE_EXTERNAL_AUTH
      }
    },

    broadcastMessage: {
      enabled: CONFIG.BROADCAST_MESSAGE.ENABLED,
      message: CONFIG.BROADCAST_MESSAGE.MESSAGE,
      level: CONFIG.BROADCAST_MESSAGE.LEVEL,
      dismissable: CONFIG.BROADCAST_MESSAGE.DISMISSABLE
    },

    search: {
      remoteUri: {
        users: CONFIG.SEARCH.REMOTE_URI.USERS,
        anonymous: CONFIG.SEARCH.REMOTE_URI.ANONYMOUS
      },
      searchIndex: {
        enabled: CONFIG.SEARCH.SEARCH_INDEX.ENABLED,
        url: CONFIG.SEARCH.SEARCH_INDEX.URL,
        disableLocalSearch: CONFIG.SEARCH.SEARCH_INDEX.DISABLE_LOCAL_SEARCH,
        isDefaultSearch: CONFIG.SEARCH.SEARCH_INDEX.IS_DEFAULT_SEARCH
      }
    },

    storyboards: {
      enabled: CONFIG.STORYBOARDS.ENABLED,
      remoteRunners: {
        enabled: CONFIG.STORYBOARDS.REMOTE_RUNNERS.ENABLED
      }
    },

    defaults: {
      publish: {
        downloadEnabled: CONFIG.DEFAULTS.PUBLISH.DOWNLOAD_ENABLED,
        commentsPolicy: CONFIG.DEFAULTS.PUBLISH.COMMENTS_POLICY,
        recommendationScope: CONFIG.DEFAULTS.PUBLISH.RECOMMENDATION_SCOPE,
        privacy: CONFIG.DEFAULTS.PUBLISH.PRIVACY,
        licence: CONFIG.DEFAULTS.PUBLISH.LICENCE
      },
      live: {
        saveReplay: CONFIG.DEFAULTS.LIVE.SAVE_REPLAY
      },
      p2p: {
        webapp: {
          enabled: CONFIG.DEFAULTS.P2P.WEBAPP.ENABLED
        },
        embed: {
          enabled: CONFIG.DEFAULTS.P2P.EMBED.ENABLED
        }
      },
      player: {
        theme: CONFIG.DEFAULTS.PLAYER.THEME,
        autoPlay: CONFIG.DEFAULTS.PLAYER.AUTO_PLAY
      }
    }
  }
}

export function buildUploadConstraints () {
  return {
    avatar: buildFileConstraints(CONSTRAINTS_FIELDS.ACTORS.IMAGE),
    banner: buildFileConstraints(CONSTRAINTS_FIELDS.ACTORS.IMAGE),
    logo: buildFileConstraints(CONSTRAINTS_FIELDS.LOGO.IMAGE),
    video: {
      image: buildFileConstraints(CONSTRAINTS_FIELDS.VIDEOS.IMAGE).file,
      file: {
        extensions: CONSTRAINTS_FIELDS.VIDEOS.EXTNAME
      }
    },
    videoCaption: buildFileConstraints(CONSTRAINTS_FIELDS.VIDEO_CAPTIONS.CAPTION_FILE),
    videoAudioTrack: {
      file: {
        extensions: CONSTRAINTS_FIELDS.VIDEO_AUDIO_TRACKS.EXTNAME
      }
    }
  }
}

function buildFileConstraints (constraints: { FILE_SIZE: { max: number }, EXTNAME: string[] }) {
  return {
    file: {
      size: {
        max: constraints.FILE_SIZE.max
      },
      extensions: constraints.EXTNAME
    }
  }
}
