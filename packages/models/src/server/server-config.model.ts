import { ActorImage, LogoType, PlayerTheme, VideoCommentPolicyType } from '../index.js'
import { ClientScriptJSON } from '../plugins/plugin-package-json.model.js'
import { NSFWPolicyType } from '../videos/nsfw-policy.type.js'
import { VideoPrivacyType } from '../videos/video-privacy.enum.js'
import { VideoRecommendationScopeType } from '../videos/video-recommendation-scope.enum.js'
import { BroadcastMessageLevel } from './broadcast-message-level.type.js'

export interface ServerConfigPlugin {
  name: string
  npmName: string
  version: string
  description: string
  clientScripts: { [name: string]: ClientScriptJSON }
}

export interface ServerConfigTheme extends ServerConfigPlugin {
  css: string[]
}

export interface RegisteredExternalAuthConfig {
  npmName: string
  name: string
  version: string
  authName: string
  authDisplayName: string
}

export interface RegisteredIdAndPassAuthConfig {
  npmName: string
  name: string
  version: string
  authName: string
  weight: number
}

export interface FileConstraints {
  size: {
    max: number
  }
  extensions: string[]
}

export interface ServerConfig {
  serverVersion: string
  serverCommit?: string

  client: {
    newFeaturesInfo: boolean

    header: {
      hideInstanceName: boolean
    }

    videos: {
      miniature: {
        preferAuthorDisplayName: boolean
      }
      resumableUpload: {
        minChunkSize: number
        maxChunkSize: number
      }
    }

    browseVideos: {
      defaultSort: string
      defaultScope: string
      includeScheduledLive: boolean
    }

    menu: {
      login: {
        redirectOnSingleExternalAuth: boolean
      }
    }

    openInApp: {
      android: {
        intent: {
          enabled: boolean
          host: string
          scheme: string
          fallbackUrl: string
        }
      }

      ios: {
        enabled: boolean
        host: string
        scheme: string
        fallbackUrl: string
      }
    }
  }

  defaults: {
    publish: {
      downloadEnabled: boolean

      commentsPolicy: VideoCommentPolicyType

      recommendationScope: VideoRecommendationScopeType

      privacy: VideoPrivacyType
      licence: number
    }

    live: {
      saveReplay: boolean
    }

    p2p: {
      webapp: {
        enabled: boolean
      }

      embed: {
        enabled: boolean
      }
    }

    player: {
      theme: PlayerTheme
      autoPlay: boolean
    }
  }

  webadmin: {
    configuration: {
      edition: {
        allowed: boolean
      }
    }
  }

  security: {
    passwordConfirmation: {
      enabled: boolean
    }
  }

  instance: {
    name: string
    shortDescription: string
    isNSFW: boolean
    defaultNSFWPolicy: NSFWPolicyType

    serverCountry: string

    support: {
      text: string
    }

    social: {
      externalLink: string
      mastodonLink: string
      blueskyLink: string
      xLink: string
    }

    defaultClientRoute: string
    customizations: {
      javascript: string
      css: string
    }

    avatars: ActorImage[]
    banners: ActorImage[]

    defaultLanguage: string

    logo: {
      type: LogoType
      width: number
      height: number
      fileUrl: string
      isFallback: boolean
    }[]
  }

  search: {
    remoteUri: {
      users: boolean
      anonymous: boolean
    }

    searchIndex: {
      enabled: boolean
      url: string
      disableLocalSearch: boolean
      isDefaultSearch: boolean
    }
  }

  plugin: {
    registered: ServerConfigPlugin[]

    registeredExternalAuths: RegisteredExternalAuthConfig[]

    registeredIdAndPassAuths: RegisteredIdAndPassAuthConfig[]
  }

  theme: {
    registered: ServerConfigTheme[]

    builtIn: { name: 'peertube-core-light-beige' | 'peertube-core-dark-brown' }[]

    default: string

    customization: {
      primaryColor: string
      onPrimaryColor: string
      foregroundColor: string
      backgroundColor: string
      backgroundSecondaryColor: string
      menuForegroundColor: string
      menuBackgroundColor: string
      menuBorderRadius: string
      headerForegroundColor: string
      headerBackgroundColor: string
      inputBorderRadius: string
    }
  }

  email: {
    enabled: boolean
  }

  contactForm: {
    enabled: boolean
  }

  signup: {
    allowed: boolean
    allowedForCurrentIP: boolean
    requiresEmailVerification: boolean
    requiresApproval: boolean
    minimumAge: number
  }

  transcoding: {
    hls: {
      enabled: boolean
      splitAudioAndVideo: boolean
    }

    web_videos: {
      enabled: boolean
    }

    enabledResolutions: number[]

    profile: string
    availableProfiles: string[]

    remoteRunners: {
      enabled: boolean
    }

    alwaysTranscodeOriginalResolution: boolean
    alwaysTranscodePodcastOptimizedAudio: boolean
  }

  live: {
    enabled: boolean

    allowReplay: boolean

    dvr: {
      // Seconds
      maxWindow: number
    }

    latencySetting: {
      enabled: boolean
    }

    maxDuration: number
    maxInstanceLives: number
    maxUserLives: number

    transcoding: {
      enabled: boolean

      remoteRunners: {
        enabled: boolean
      }

      enabledResolutions: number[]

      profile: string
      availableProfiles: string[]
    }

    rtmp: {
      port: number
    }
  }

  videoStudio: {
    enabled: boolean

    remoteRunners: {
      enabled: boolean
    }
  }

  videoFile: {
    update: {
      enabled: boolean
    }
  }

  import: {
    videos: {
      http: {
        enabled: boolean
      }
      torrent: {
        enabled: boolean
      }
    }

    videoChannelSynchronization: {
      enabled: boolean
    }

    users: {
      enabled: boolean

      resumableUpload: {
        minChunkSize: number
      }
    }
  }

  export: {
    users: {
      enabled: boolean
      exportExpiration: number
      maxUserVideoQuota: number
    }
  }

  autoBlacklist: {
    videos: {
      ofUsers: {
        enabled: boolean
      }
    }
  }

  blocklist: {
    publicLog: {
      enabled: boolean
    }
  }

  avatar: {
    file: FileConstraints
  }

  banner: {
    file: FileConstraints
  }

  logo: {
    file: FileConstraints
  }

  video: {
    image: FileConstraints
    file: {
      extensions: string[]
    }
  }

  videoCaption: {
    file: FileConstraints
  }

  videoAudioTrack: {
    file: {
      extensions: string[]
    }
  }

  user: {
    videoQuota: number
    videoQuotaDaily: number
  }

  videoChannels: {
    maxPerUser: number
  }

  trending: {
    videos: {
      intervalDays: number
      algorithms: {
        enabled: string[]
        default: string
      }
    }
  }

  tracker: {
    enabled: boolean
  }

  followings: {
    instance: {
      autoFollowIndex: {
        indexUrl: string
      }
    }
  }

  federation: {
    enabled: boolean
  }

  broadcastMessage: {
    enabled: boolean
    message: string
    level: BroadcastMessageLevel
    dismissable: boolean
  }

  homepage: {
    enabled: boolean
  }

  openTelemetry: {
    metrics: {
      enabled: boolean

      // milliseconds
      playbackStatsInterval: number
    }
  }

  views: {
    videos: {
      // milliseconds
      countViewAfter: number

      remote: {
        // milliseconds
        maxAge: number
      }

      local: {
        // milliseconds
        maxAge: number
      }

      watchingInterval: {
        // milliseconds
        anonymous: number

        // milliseconds
        users: number
      }
    }
  }

  storyboards: {
    enabled: boolean
    remoteRunners: {
      enabled: boolean
    }
  }

  videoTranscription: {
    enabled: boolean

    remoteRunners: {
      enabled: boolean
    }
  }

  webrtc: {
    stunServers: string[]
  }

  nsfwFlagsSettings: {
    enabled: boolean
  }

  fieldsConstraints: {
    users: {
      password: {
        minLength: number
        maxLength: number
      }
    }
  }
}

export type HTMLServerConfig = Omit<ServerConfig, 'signup'>
