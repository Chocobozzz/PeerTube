const path = require('path')

async function register ({ registerHook, registerSetting, settingsManager, storageManager, peertubeHelpers, getRouter }) {
  {
    registerSetting({
      name: 'test-setting',
      label: 'Test setting',
      type: 'input',
      default: 'default-value'
    })

    const router = getRouter()
    router.get('/get-setting', async (req, res) => {
      res.json({ val: await settingsManager.getSetting('test-setting') })
    })
    registerSetting({
      name: 'unique-setting',
      label: 'Unique setting',
      type: 'select',
      options: []
    })

    registerSetting({
      name: 'unique-setting',
      label: 'Unique setting',
      type: 'select',
      options: [
        {
          value: 1,
          label: 'One'
        }
      ]
    })

    registerSetting({
      name: 'radio-setting',
      label: 'Radio setting',
      type: 'input-radio',
      options: [
        { value: 'first', label: 'First' },
        { value: 'second', label: 'Second' }
      ],
      default: 'second'
    })

    registerSetting({
      label: 'Unnamed 1',
      type: 'input'
    })

    registerSetting({
      label: 'Unnamed 2',
      type: 'input'
    })

    const actionHooks = [
      'action:application.listening',
      'action:notifier.notification.created',

      'action:api.video.updated',
      'action:api.video.deleted',
      'action:api.video.uploaded',
      'action:api.video.duplicated',
      'action:api.video.viewed',

      'action:api.video.file-updated',

      'action:api.video-channel.created',
      'action:api.video-channel.updated',
      'action:api.video-channel.deleted',

      'action:api.live-video.created',
      'action:live.video.state.updated',
      'action:live.video.segment.created',

      'action:api.video-thread.created',
      'action:api.video-comment-reply.created',
      'action:api.video-comment.deleted',

      'action:api.video-caption.created',
      'action:api.video-caption.deleted',

      'action:api.video-audio-track.created',
      'action:api.video-audio-track.deleted',

      'action:api.user.blocked',
      'action:api.user.unblocked',
      'action:api.user.registered',
      'action:api.user.created',
      'action:api.user.deleted',
      'action:api.user.updated',
      'action:api.user.oauth2-got-token',

      'action:api.account.updated',

      'action:api.video-playlist-element.created'
    ]

    for (const h of actionHooks) {
      registerHook({
        target: h,
        handler: () => peertubeHelpers.logger.debug('Run hook %s.', h)
      })
    }

    for (const h of [ 'action:activity-pub.remote-video.created', 'action:activity-pub.remote-video.updated' ]) {
      registerHook({
        target: h,
        handler: ({ video, videoAPObject }) => {
          peertubeHelpers.logger.debug('Run hook %s - AP %s - video %s.', h, video.name, videoAPObject.name )
        }
      })
    }

    for (const h of [ 'action:activity-pub.remote-account.created', 'action:activity-pub.remote-account.updated' ]) {
      registerHook({
        target: h,
        handler: ({ account, actorAPObject }) => {
          peertubeHelpers.logger.debug(
            'Run hook %s - AP %s - account %s - avatars %d.',
            h,
            actorAPObject.name,
            account.Actor.getFullIdentifier(),
            account.Actor.Avatars.length
          )
        }
      })
    }

    for (const h of [ 'action:activity-pub.remote-video-channel.created', 'action:activity-pub.remote-video-channel.updated' ]) {
      registerHook({
        target: h,
        handler: ({ videoChannel, actorAPObject }) => {
          peertubeHelpers.logger.debug(
            'Run hook %s - AP %s - channel %s of %s - banners %d.',
            h,
            actorAPObject.name,
            videoChannel.Actor.getFullIdentifier(),
            videoChannel.Account.Actor.getFullIdentifier(),
            videoChannel.Actor.Banners.length
          )
        }
      })
    }
  }

  registerHook({
    target: 'filter:api.videos.list.params',
    handler: obj => addToCount(obj)
  })

  registerHook({
    target: 'filter:api.videos.list.result',
    handler: obj => addToTotal(obj)
  })

  registerHook({
    target: 'filter:api.video-playlist.videos.list.params',
    handler: obj => addToCount(obj)
  })

  registerHook({
    target: 'filter:api.video-playlist.videos.list.result',
    handler: obj => addToTotal(obj)
  })

  registerHook({
    target: 'filter:api.recommendations.videos.list.params',
    handler: obj => addToCount(obj)
  })

  registerHook({
    target: 'filter:api.recommendations.videos.list.result',
    handler: obj => addToTotal(obj)
  })

  registerHook({
    target: 'filter:feed.videos.list.result',
    handler: (result) => {
      result.data[0].name = 'Custom name by hook'

      return result
    }
  })

  registerHook({
    target: 'filter:api.account.get.result',
    handler: result => {
      return {
        ...result,
        name: 'toor'
      }
    }
  })

  registerHook({
    target: 'filter:api.accounts.videos.list.params',
    handler: obj => addToCount(obj)
  })

  registerHook({
    target: 'filter:api.accounts.videos.list.result',
    handler: obj => addToTotal(obj, 2)
  })

  registerHook({
    target: 'filter:api.video-channels.videos.list.params',
    handler: obj => addToCount(obj, 3)
  })

  registerHook({
    target: 'filter:api.video-channels.videos.list.result',
    handler: obj => addToTotal(obj, 3)
  })

  registerHook({
    target: 'filter:api.user.me.videos.list.params',
    handler: obj => addToCount(obj, 4)
  })

  registerHook({
    target: 'filter:api.user.me.videos.list.result',
    handler: obj => addToTotal(obj, 4)
  })

  registerHook({
    target: 'filter:api.user.me.get.result',
    handler: (result) => {
      result.customParam = 'Customized'

      return result
    }
  })

  registerHook({
    target: 'filter:api.user.me.subscription-videos.list.params',
    handler: obj => addToCount(obj)
  })

  registerHook({
    target: 'filter:api.user.me.subscription-videos.list.result',
    handler: obj => addToTotal(obj, 4)
  })

  registerHook({
    target: 'filter:api.video.get.result',
    handler: video => {
      video.name += ' <3'

      return video
    }
  })

  // ---------------------------------------------------------------------------

  registerHook({
    target: 'filter:api.video-channels.list.params',
    handler: obj => addToCount(obj, 1)
  })

  registerHook({
    target: 'filter:api.video-channels.list.result',
    handler: obj => addToTotal(obj, 1)
  })

  registerHook({
    target: 'filter:api.video-channel.get.result',
    handler: channel => {
      channel.name += ' <3'

      return channel
    }
  })

  // ---------------------------------------------------------------------------

  for (const hook of [ 'filter:api.video.upload.accept.result', 'filter:api.live-video.create.accept.result' ]) {
    registerHook({
      target: hook,
      handler: ({ accepted }, { videoBody, liveVideoBody }) => {
        if (!accepted) return { accepted: false }

        const name = videoBody
          ? videoBody.name
          : liveVideoBody.name

        if (name.indexOf('bad word') !== -1) return { accepted: false, errorMessage: 'bad word' }

        return { accepted: true }
      }
    })
  }

  registerHook({
    target: 'filter:api.video.update-file.accept.result',
    handler: ({ accepted }, { videoFile }) => {
      if (!accepted) return { accepted: false }
      if (videoFile.filename.includes('webm')) return { accepted: false, errorMessage: 'no webm' }

      return { accepted: true }
    }
  })

  registerHook({
    target: 'filter:api.video-audio-track.upload.accept.result',
    handler: ({ accepted }, { audioTrackBody, audioFile }) => {
      if (!accepted) return { accepted: false }
      if (audioTrackBody.language === 'fr' && audioFile.filename.endsWith('.ogg')) return { accepted: false, errorMessage: 'no french ogg' }

      return { accepted: true }
    }
  })

  registerHook({
    target: 'filter:api.video.pre-import-url.accept.result',
    handler: ({ accepted }, { videoImportBody }) => {
      if (!accepted) return { accepted: false }
      if (videoImportBody.targetUrl.includes('bad')) return { accepted: false, errorMessage: 'bad target url' }

      return { accepted: true }
    }
  })

  registerHook({
    target: 'filter:api.video.pre-import-torrent.accept.result',
    handler: ({ accepted }, { videoImportBody }) => {
      if (!accepted) return { accepted: false }
      if (videoImportBody.name.includes('bad torrent')) return { accepted: false, errorMessage: 'bad torrent' }

      return { accepted: true }
    }
  })

  registerHook({
    target: 'filter:api.video.post-import-url.accept.result',
    handler: ({ accepted }, { video }) => {
      if (!accepted) return { accepted: false }
      if (video.name.includes('bad word')) return { accepted: false, errorMessage: 'bad word' }

      return { accepted: true }
    }
  })

  registerHook({
    target: 'filter:api.video.post-import-torrent.accept.result',
    handler: ({ accepted }, { video }) => {
      if (!accepted) return { accepted: false }
      if (video.name.includes('bad word')) return { accepted: false, errorMessage: 'bad word' }

      return { accepted: true }
    }
  })

  registerHook({
    target: 'filter:api.video.user-import.accept.result',
    handler: ({ accepted }, { videoBody }) => {
      if (!accepted) return { accepted: false }
      if (videoBody.name === 'video 1') return { accepted: false, errorMessage: 'bad word' }

      return { accepted: true }
    }
  })

  // ---------------------------------------------------------------------------

  registerHook({
    target: 'filter:api.video-thread.create.accept.result',
    handler: ({ accepted }, { commentBody }) => checkCommentBadWord(accepted, commentBody)
  })

  registerHook({
    target: 'filter:api.video-comment-reply.create.accept.result',
    handler: ({ accepted }, { commentBody }) => checkCommentBadWord(accepted, commentBody)
  })

  registerHook({
    target: 'filter:activity-pub.remote-video-comment.create.accept.result',
    handler: ({ accepted }, { comment }) => checkCommentBadWord(accepted, comment)
  })

  // ---------------------------------------------------------------------------

  registerHook({
    target: 'filter:activity-pub.activity.context.build.result',
    handler: context => context.concat([ { recordedAt: 'https://schema.org/recordedAt', videoName: 'https://schema.org/name' } ])
  })

  registerHook({
    target: 'filter:activity-pub.video.json-ld.build.result',
    handler: (jsonld, { video }) => ({ ...jsonld, videoName: video.name })
  })

  // ---------------------------------------------------------------------------

  registerHook({
    target: 'filter:api.video-threads.list.params',
    handler: obj => addToCount(obj)
  })

  registerHook({
    target: 'filter:api.video-threads.list.result',
    handler: obj => addToTotal(obj)
  })

  registerHook({
    target: 'filter:api.video-thread-comments.list.params',
    handler: obj => {
      // Do not change the replies of other tests
      if (obj.repliesPerLevel === 29) return { ...obj, repliesPerLevel: 1 }

      return obj
    }
  })

  registerHook({
    target: 'filter:api.video-thread-comments.list.result',
    handler: obj => {
      obj.data.forEach(c => c.text += ' <3')

      return obj
    }
  })

  registerHook({
    target: 'filter:video.auto-blacklist.result',
    handler: (blacklisted, { video }) => {
      if (blacklisted) return true
      if (video.name.includes('please blacklist me')) return true

      return false
    }
  })

  registerHook({
    target: 'filter:video.ownership-change.release-auto-blacklist.result',
    handler: (release, { video }) => {
      if (video.name.includes('please keep me blocked')) return false

      return release
    }
  })

  registerHook({
    target: 'filter:api.user.signup.requires-approval.result',
    handler: ({ requiresApproval, registrationReason }, { body, headers, ip }) => {
      if (ip !== undefined && body.username === 'waiting_john') {
        return { requiresApproval: true, registrationReason: 'Marked as spam' }
      }

      if (body.username?.startsWith('waiting_jane')) {
        return { requiresApproval: true, registrationReason }
      }

      return { requiresApproval: false, registrationReason }
    }
  })

  {
    registerHook({
      target: 'filter:api.user.signup.allowed.result',
      handler: (result, params) => {
        if (params && params.body && params.body.email && params.body.email.includes('jma 1')) {
          return { allowed: false, errorMessage: 'No jma 1' }
        }

        if (params && params.headers && params.headers['user-agent'] === 'bad agent 1') {
          return { allowed: false, errorMessage: 'No bad agent 1' }
        }

        return result
      }
    })

    registerHook({
      target: 'filter:api.user.request-signup.allowed.result',
      handler: (result, params) => {
        if (params && params.body && params.body.email && params.body.email.includes('jma 2')) {
          return { allowed: false, errorMessage: 'No jma 2' }
        }

        if (params && params.headers && params.headers['user-agent'] === 'bad agent 2') {
          return { allowed: false, errorMessage: 'No bad agent 2' }
        }

        return result
      }
    })
  }

  registerHook({
    target: 'filter:api.download.torrent.allowed.result',
    handler: (result, params) => {
      if (params && params.downloadName.includes('bad torrent')) {
        return { allowed: false, errorMessage: 'Liu Bei' }
      }

      return result
    }
  })

  registerHook({
    target: 'filter:api.download.video.allowed.result',
    handler: async (result, params) => {
      const loggedInUser = await peertubeHelpers.user.getAuthUser(params.res)
      if (loggedInUser) return { allowed: true }

      if (params && !params.streamingPlaylist && params.video.name.includes('bad file')) {
        return { allowed: false, errorMessage: 'Cao Cao' }
      }

      if (params && params.streamingPlaylist && params.video.name.includes('bad playlist file')) {
        return { allowed: false, errorMessage: 'Sun Jian' }
      }

      return result
    }
  })

  // ---------------------------------------------------------------------------

  registerHook({
    target: 'filter:html.embed.video.allowed.result',
    handler: (result, params) => {
      return {
        allowed: false,
        html: 'Lu Bu ' + params.req.params.id
      }
    }
  })

  registerHook({
    target: 'filter:html.embed.video-playlist.allowed.result',
    handler: (result, params) => {
      return {
        allowed: false,
        html: 'Diao Chan ' + params.req.params.id
      }
    }
  })

  // ---------------------------------------------------------------------------

  registerHook({
    target: 'filter:html.client.json-ld.result',
    handler: (jsonld, context) => {
      if (!context || !context.video) return jsonld

      return Object.assign(jsonld, { recordedAt: 'http://example.com/recordedAt' })
    }
  })

  // ---------------------------------------------------------------------------

  registerHook({
    target: 'filter:sitemap.pages.list.result',
    handler: entries => {
      return entries
        .filter(entry => !entry.url.endsWith('/videos/browse'))
        .concat({ url: '/plugins/test/router/sitemap-page', lastmod: '2026-01-01' })
    }
  })

  // ---------------------------------------------------------------------------

  registerHook({
    target: 'filter:pwa.manifest.result',
    handler: manifest => {
      return {
        ...manifest,
        theme_color: '#2f5fd0',
        icons: manifest.icons.concat({ src: '/plugins/test/static/maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' })
      }
    }
  })

  // ---------------------------------------------------------------------------

  registerHook({
    target: 'filter:api.server.stats.get.result',
    handler: (result) => {
      return { ...result, customStats: 14 }
    }
  })

  registerHook({
    target: 'filter:api.config.about.get.result',
    handler: (result, { language }) => {
      return { ...result, instance: { ...result.instance, terms: 'Terms in ' + language } }
    }
  })

  registerHook({
    target: 'filter:job-queue.process.params',
    handler: (object, context) => {
      if (context.type !== 'video-studio-edition') return object

      object.data.tasks = [
        {
          name: 'cut',
          options: {
            start: 0,
            end: 1
          }
        }
      ]

      return object
    }
  })

  registerHook({
    target: 'filter:transcoding.auto.resolutions-to-transcode.result',
    handler: (object, context) => {
      if (context.video.name.includes('transcode-filter')) {
        object = [ 100 ]
      }

      return object
    }
  })

  registerHook({
    target: 'filter:email.template-path.result',
    handler: (templatePath, { view }) => {
      if (view === 'password-reset/html') {
        return path.join(__dirname, 'emails', 'password-reset.pug')
      }

      return templatePath
    }
  })

  registerHook({
    target: 'filter:email.subject.result',
    handler: (subject, { template }) => {
      if (template === 'password-reset') {
        return 'Custom subject'
      }

      return subject
    }
  })

  registerHook({
    target: 'filter:email.message.result',
    handler: (message, { template, to }) => {
      if (template === 'password-reset') {
        return { ...message, headers: { ...message.headers, 'X-Custom-Header': 'custom value', 'X-Recipient': to.email } }
      }

      return message
    }
  })

  // Upload/import/live attributes
  for (const target of [
    'filter:api.video.upload.video-attribute.result',
    'filter:api.video.import-url.video-attribute.result',
    'filter:api.video.import-torrent.video-attribute.result',
    'filter:api.video.live.video-attribute.result',
    'filter:api.video.user-import.video-attribute.result',
    'filter:api.video.duplicate.video-attribute.result'
  ]) {
    registerHook({
      target,
      handler: (result) => {
        return { ...result, description: result.description + ' - ' + target }
      }
    })
  }

  {
    const filterHooks = [
      'filter:api.search.videos.local.list.params',
      'filter:api.search.videos.local.list.result',
      'filter:api.search.videos.index.list.params',
      'filter:api.search.videos.index.list.result',
      'filter:api.search.video-channels.local.list.params',
      'filter:api.search.video-channels.local.list.result',
      'filter:api.search.video-channels.index.list.params',
      'filter:api.search.video-channels.index.list.result',
      'filter:api.search.video-playlists.local.list.params',
      'filter:api.search.video-playlists.local.list.result',
      'filter:api.search.video-playlists.index.list.params',
      'filter:api.search.video-playlists.index.list.result',

      'filter:api.overviews.videos.list.params',
      'filter:api.overviews.videos.list.result',

      'filter:notifier.notification.enabled.result',

      'filter:job-queue.process.params',
      'filter:job-queue.process.result'
    ]

    for (const h of filterHooks) {
      registerHook({
        target: h,
        handler: (obj) => {
          peertubeHelpers.logger.debug('Run hook %s.', h)

          return obj
        }
      })
    }
  }
}

async function unregister () {
  return
}

module.exports = {
  register,
  unregister
}

// ############################################################################

function addToCount (obj, amount = 1) {
  return Object.assign({}, obj, { count: obj.count + amount })
}

function addToTotal (result, amount = 1) {
  return {
    data: result.data,
    total: result.total + amount
  }
}

function checkCommentBadWord (accepted, commentBody) {
  if (!accepted) return { accepted: false }
  if (commentBody.text.indexOf('bad word') !== -1) return { accepted: false, errorMessage: 'bad word '}

  return { accepted: true }
}
