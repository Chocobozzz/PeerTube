# Plugins & Themes

[[toc]]

## Concepts

Themes are exactly the same as plugins, except that:
 * Their name starts with `peertube-theme-` instead of `peertube-plugin-`
 * They cannot declare server code (so they cannot register server hooks or settings)
 * CSS files are loaded by client only if the theme is chosen by the administrator or the user

### Hooks

A plugin registers functions in JavaScript to execute when PeerTube (server and client) fires events. There are 3 types of hooks:
 * `filter`: used to filter functions parameters or return values.
 For example to replace words in video comments, or change the videos list behaviour
 * `action`: used to do something after a certain trigger. For example to send a hook every time a video is published
 * `static`: same than `action` but PeerTube waits their execution

On server side, these hooks are registered by the `library` file defined in `package.json`.

```json
{
  ...,
  "library": "./main.js",
  ...,
}
```

And `main.js` defines a `register` function:

Example:

```js
async function register ({
  doAction,
  registerHook,

  registerSetting,
  settingsManager,

  storageManager,

  videoCategoryManager,
  videoLicenceManager,
  videoLanguageManager,

  peertubeHelpers,

  getRouter,

  registerExternalAuth,
  unregisterExternalAuth,
  registerIdAndPassAuth,
  unregisterIdAndPassAuth
}) {
  registerHook({
    target: 'action:application.listening',
    handler: () => displayHelloWorld()
  })
}
```

Hooks prefixed by `action:api` also give access the original **express** [Request](http://expressjs.com/en/api.html#req) and [Response](http://expressjs.com/en/api.html#res):

```js
async function register ({
  registerHook,
  peertubeHelpers: { logger }
}) {
  registerHook({
    target: 'action:api.video.updated',
    handler: ({ req, res }) => logger.debug('original request parameters', { params: req.params })
  })
}
```


On client side, these hooks are registered by the `clientScripts` files defined in `package.json`.
All client scripts have scopes so PeerTube client only loads scripts it needs:

```json
{
  ...,
  "clientScripts": [
    {
      "script": "client/common-client-plugin.js",
      "scopes": [ "common" ]
    },
    {
      "script": "client/video-watch-client-plugin.js",
      "scopes": [ "video-watch" ]
    }
  ],
  ...
}
```

And these scripts also define a `register` function:

```js
function register ({ registerHook, peertubeHelpers }) {
  registerHook({
    target: 'action:application.init',
    handler: () => onApplicationInit(peertubeHelpers)
  })
}
```

See the [plugin API reference](https://docs.joinpeertube.org/api/plugins) to see the complete hooks list.

### Static files

Plugins can declare static directories that PeerTube will serve (images for example)
from `/plugins/{plugin-name}/{plugin-version}/static/`
or `/themes/{theme-name}/{theme-version}/static/` routes.

### CSS

Plugins can declare CSS files that PeerTube will automatically inject in the client.
If you need to override existing style, you can use the `#custom-css` selector:

```css
body#custom-css {
  color: red;
}

#custom-css .header {
  background-color: red;
}
```

See the [CSS variables section](#css-variables) to also have details on how to easily theme PeerTube.

### Server API (only for plugins)

#### Settings

Plugins can register settings, that PeerTube will inject in the administration interface.
The following fields will be automatically translated using the plugin translation files: `label`, `html`, `descriptionHTML`, `options.label`.
**These fields are injected in the plugin settings page as HTML, so pay attention to your translation files.**

Example:

```js
function register (...) {
  registerSetting({
    name: 'admin-name',
    label: 'Admin name',

    type: 'input',
    // type: 'input' | 'input-checkbox' | 'input-password' | 'input-textarea' | 'input-radio' | 'markdown-text' | 'markdown-enhanced' | 'select' | 'html'

    // If type: 'select' or 'input-radio', give the available options
    // /!\ With 'input-radio', the user cannot unselect an option: add an explicit option (like "None") if the field is optional
    options: [
      { label: 'Label 1', value: 'value1' },
      { label: 'Label 2', value: 'value2' }
    ],

    // If type: 'html', set the HTML that will be injected in the page
    html: '<strong class="...">Hello</strong><br /><br />'

    // Optional
    descriptionHTML: 'The purpose of this field is...',

    default: 'my super name',

    // If the setting is not private, anyone can view its value (client code included)
    // If the setting is private, only server-side hooks can access it
    private: false
  })

  const adminName = await settingsManager.getSetting('admin-name')

  const result = await settingsManager.getSettings([ 'admin-name', 'admin-password' ])
  result['admin-name]

  settingsManager.onSettingsChange(settings => {
    settings['admin-name']
  })
}
```

#### Storage

Plugins can store/load JSON data, that PeerTube will store in its database (so don't put files in there).

Example:

```js
function register ({
  storageManager
}) {
  const value = await storageManager.getData('mykey')
  await storageManager.storeData('mykey', { subkey: 'value' })
  await storageManager.deleteData('mykey')
}
```

You can also store files in the plugin data directory (`/{plugins-directory}/data/{npm-plugin-name}`).
This directory and its content won't be deleted when your plugin is uninstalled/upgraded.

```js
function register ({
  storageManager,
  peertubeHelpers
}) {
  const basePath = peertubeHelpers.plugin.getDataDirectoryPath()

  fs.writeFile(path.join(basePath, 'filename.txt'), 'content of my file', function (err) {
    ...
  })
}
```

#### Update video constants

You can add/delete video categories, licences or languages using the appropriate constant managers:

```js
function register ({
  videoLanguageManager,
  videoCategoryManager,
  videoLicenceManager,
  videoPrivacyManager,
  playlistPrivacyManager
}) {
  videoLanguageManager.addConstant('al_bhed', 'Al Bhed')
  videoLanguageManager.deleteConstant('fr')

  videoCategoryManager.addConstant(42, 'Best category')
  videoCategoryManager.deleteConstant(1) // Music
  videoCategoryManager.resetConstants() // Reset to initial categories
  videoCategoryManager.getConstants() // Retrieve all category constants

  videoLicenceManager.addConstant(42, 'Best licence')
  videoLicenceManager.deleteConstant(7) // Public domain

  videoPrivacyManager.deleteConstant(2) // Remove Unlisted video privacy
  playlistPrivacyManager.deleteConstant(3) // Remove Private video playlist privacy
}
```

#### Add custom routes

You can create custom routes using an [express Router](https://expressjs.com/en/5x/api.html#router) for your plugin:

```js
function register ({
  getRouter
}) {
  const router = getRouter()
  router.get('/ping', (req, res) => res.json({ message: 'pong' }))

  // Users are automatically authenticated
  router.get('/auth', async (req, res) => {
    const user = await peertubeHelpers.user.getAuthUser(res)

    const isAdmin = user.role === 0
    const isModerator = user.role === 1
    const isUser = user.role === 2

    res.json({
      username: user.username,
      isAdmin,
      isModerator,
      isUser
    })
  })

  router.post('/webhook', async (req, res) => {
    const rawBody = req.rawBody // Buffer containing the raw body

    handleRawBody(rawBody)

    res.status(204)
  })

}
```

The `ping` route can be accessed using:
 * `/plugins/:pluginName/:pluginVersion/router/ping`
 * Or `/plugins/:pluginName/router/ping`

**PeerTube >= 9.1**

PeerTube uses [express 5](https://expressjs.com/en/guide/migrating-5.html) instead of express 4. Your plugin **cannot be loaded** if it registers a string path that uses a syntax removed by express 5:

| Express 4 | Express 5 | Compatible with both versions |
|---|---|---|
| `/files/*` | `/files/*path` (`req.params.path` is an array of path segments) | `/^\/files\/(.*)$/` (`req.params[0]` is a string) |
| `/:type?/connect` | `{/:type}/connect` | `[ '/connect', '/:type/connect' ]` |
| `/videos/:id(\\d+)` | `/videos/:id` and check `id` in your handler | Same as express 5 |

Some methods of `req` and `res` objects, that are also provided by hooks and external auth, have been removed or changed:

 * Use `res.sendStatus(404)` instead of `res.send(404)`
 * Use `res.status(400).json(obj)` instead of `res.json(obj, 400)`, and `res.redirect(301, url)` instead of `res.redirect(url, 301)`
 * `res.redirect('back')` and `req.param('name')` have been removed
 * `res.status()` throws if the status is not a valid integer
 * `res.sendFile()` answers a 404 if the path contains a directory or a file starting with a dot. Use the `root` or the `dotfiles` option to change this behaviour

Files of your `staticDirs` are not served anymore if they are in a subdirectory starting with a dot. `clientScripts` and `css` files are not affected.

**PeerTube >= 9.0**

To add your public pages to the instance sitemap (`/sitemaps/pages.xml`), use the `filter:sitemap.pages.list.result` server hook.
Each entry has a `url` (absolute, or relative to the instance URL) and optional `lastmod`, `changefreq` and `priority` fields:

```js
function register ({ registerHook }) {
  registerHook({
    target: 'filter:sitemap.pages.list.result',
    handler: entries => entries.concat([ { url: '/plugins/my-plugin/router/my-page' } ])
  })
}
```

The sitemap is cached, so changes may take up to one day to appear.


#### Add custom WebSocket handlers

**PeerTube >= 5.0**

You can create custom WebSocket servers (like [ws](https://github.com/websockets/ws) for example) using `registerWebSocketRoute`:

```js
function register ({
  registerWebSocketRoute,
  peertubeHelpers
}) {
  const wss = new WebSocketServer({ noServer: true })

  wss.on('connection', function connection(ws) {
    peertubeHelpers.logger.info('WebSocket connected!')

    setInterval(() => {
      ws.send('WebSocket message sent by server');
    }, 1000)
  })

  registerWebSocketRoute({
    route: '/my-websocket-route',

    handler: (request, socket, head) => {
      wss.handleUpgrade(request, socket, head, ws => {
        wss.emit('connection', ws, request)
      })
    }
  })
}
```

The `my-websocket-route` route can be accessed using:
 * `/plugins/:pluginName/:pluginVersion/ws/my-websocket-route`
 * Or `/plugins/:pluginName/ws/my-websocket-route`

With horizontal scalability, WebSocket routes are only served by the primary process (secondary processes answer `421 Misdirected Request`).

#### Run code on the primary process

**PeerTube >= 9.0**

With horizontal scalability, PeerTube runs a primary process and secondary processes. Your plugin is registered in every process, but some work must be done by the primary process.
Routes created using `getRouter` and WebSocket routes are only served by the primary process, but hooks run in the process that handles the request.

Use `registerPrimaryHandler` to register a handler, and `peertubeHelpers.server.callPrimary` to run it on the primary process.
Called on the primary process, `callPrimary` runs the handler directly, so you don't need to check the process role:

```js
async function register ({
  registerHook,
  registerPrimaryHandler,
  peertubeHelpers
}) {
  // Register it in every process: only the primary process runs it
  registerPrimaryHandler({
    name: 'video-updated',
    handler: async ({ videoId }) => {
      // Write something in the data directory of the primary process...

      return { done: true }
    }
  })

  registerHook({
    target: 'action:api.video.updated',
    handler: ({ video }) => {
      peertubeHelpers.server.callPrimary({ name: 'video-updated', payload: { videoId: video.id } })
        .catch(err => peertubeHelpers.logger.error('Cannot update the video on the primary process', { err }))
    }
  })
}
```

 * The payload and the result must be serializable in JSON
 * `callPrimary` rejects if the handler throws an error, if the primary process is not running, or if it does not answer before `timeout` (30 seconds by default)
 * A plugin can only call its own handlers

#### Add external auth methods

If you want to add a classic username/email and password auth method (like [LDAP](https://framagit.org/framasoft/peertube/official-plugins/-/tree/master/peertube-plugin-auth-ldap) for example):

```js
function register (...) {

  registerIdAndPassAuth({
    authName: 'my-auth-method',

    // PeerTube will try all id and pass plugins in the weight DESC order
    // Exposing this value in the plugin settings could be interesting
    getWeight: () => 60,

    // Optional function called by PeerTube when the user clicked on the logout button
    // The logout request is also provided, so you can read its headers or its cookies (PeerTube >= 8.3)
    onLogout: (user, req) => {
      console.log('User %s logged out.', user.username')
    },

    // Optional function called by PeerTube when the access token or refresh token are generated/refreshed
    hookTokenValidity: ({ token, type, user }) => {
      if (type === 'access') return { valid: true }
      if (type === 'refresh') return { valid: false }
    },

    // Used by PeerTube when the user tries to authenticate
    login: ({ id, password }) => {
      if (id === 'user' && password === 'super password') {
        return {
          username: 'user'
          email: 'user@example.com'
          role: 2
          displayName: 'User display name',

          // Stable identifier of this user in your own system (e.g. LDAP `uid`/`entryUUID`)
          // When provided, PeerTube links the local account using this id instead of relying only on the
          // email address, which is more robust if the email changes on your side later on
          // PeerTube >= 8.3
          externalId: 'user-1234',

          // Interface/email language of the user, must be one of PeerTube's available locales
          // PeerTube >= 8.3
          language: 'fr'
        }
      }

      // Auth failed
      return null
    }
  })

  // Unregister this auth method
  unregisterIdAndPassAuth('my-auth-method')
}
```

You can also add an external auth method (like [OpenID](https://framagit.org/framasoft/peertube/official-plugins/-/tree/master/peertube-plugin-auth-openid-connect), [SAML2](https://framagit.org/framasoft/peertube/official-plugins/-/tree/master/peertube-plugin-auth-saml2) etc):

```js
function register (...) {

  // result contains the userAuthenticated auth method you can call to authenticate a user
  const result = registerExternalAuth({
    authName: 'my-auth-method',

    // Will be displayed in a button next to the login form
    authDisplayName: () => 'Auth method'

    // If the user click on the auth button, PeerTube will forward the request to this function
    onAuthRequest: (req, res) => {
      res.redirect('https://external-auth.example.com/auth')
    },

    // Same than registerIdAndPassAuth option
    // onLogout: ...

    // Same than registerIdAndPassAuth option
    // hookTokenValidity: ...
  })

  router.use('/external-auth-callback', (req, res) => {
    // Forward the request to PeerTube
    result.userAuthenticated({
      req,
      res,
      username: 'user'
      email: 'user@example.com'
      role: 2
      displayName: 'User display name',

      // Stable identifier of this user at the identity provider (OIDC `sub` claim, SAML `NameID`...)
      // When provided, PeerTube links/looks up the local account using this id instead of relying only on the
      // email address, which is more robust across identity provider email changes and avoids account
      // confusion from email collisions
      // PeerTube >= 8.3
      externalId: 'a1b2c3d4-external-provider-subject-id',

      // Custom admin flags (bypass video auto moderation etc.)
      // https://github.com/Chocobozzz/PeerTube/blob/develop/packages/models/src/users/user-flag.model.ts
      // PeerTube >= 5.1
      adminFlags: 0,
      // Quota in bytes
      // PeerTube >= 5.1
      videoQuota: 1024 * 1024 * 1024, // 1GB
      // PeerTube >= 5.1
      videoQuotaDaily: -1, // Unlimited

      // Interface/email language of the user, must be one of PeerTube's available locales
      // PeerTube >= 8.3
      language: 'fr',

      // Update the user profile if it already exists
      // Default behaviour is no update
      // Introduced in PeerTube >= 5.1
      userUpdater: ({ fieldName, currentValue, newValue }) => {
        // Always use new value except for videoQuotaDaily field
        if (fieldName === 'videoQuotaDaily') return currentValue

        return newValue
      },

      // Ask PeerTube to redirect on this URL instead of classic `/login` page
      // The URL will contain an `externalAuthToken` param that can be reused to authenticate to the PeerTube REST API
      // Introduced in PeerTube >= 7.3
      externalRedirectUri: 'https://mywebsite.example.com/peertube-login-cb'
    })
  })

  // Unregister this external auth method
  unregisterExternalAuth('my-auth-method)
}
```

#### Add new transcoding profiles

Adding transcoding profiles allow admins to change ffmpeg encoding parameters and/or encoders.
A transcoding profile has to be chosen by the admin of the instance using the admin configuration.

```js
async function register ({
  transcodingManager
}) {

  // Adapt bitrate when using libx264 encoder
  {
    const builder = (options) => {
      const { input, resolution, fps, streamNum } = options

      const streamString = streamNum ? ':' + streamNum : ''

      // You can also return a promise
      // All these options are optional
      return {
        scaleFilter: {
          // Used to define an alternative scale filter, needed by some encoders
          // Default to 'scale'
          name: 'scale_vaapi'
        },
        // Default to []
        inputOptions: [],
        // Default to []
        outputOptions: [
        // Use a custom bitrate
          '-b' + streamString + ' 10K'
        ]
      }
    }

    const encoder = 'libx264'
    const profileName = 'low-quality'

    // Support this profile for VOD transcoding
    transcodingManager.addVODProfile(encoder, profileName, builder)

    // And/Or support this profile for live transcoding
    transcodingManager.addLiveProfile(encoder, profileName, builder)
  }

  {
    const builder = (options) => {
      const { streamNum } = options

      const streamString = streamNum ? ':' + streamNum : ''

      // Always copy stream when PeerTube use libfdk_aac or aac encoders
      return {
        copy: true
      }
    }

    const profileName = 'copy-audio'

    for (const encoder of [ 'libfdk_aac', 'aac' ]) {
      transcodingManager.addVODProfile(encoder, profileName, builder)
    }
  }
```

PeerTube will try different encoders depending on their priority.
If the encoder is not available in the current transcoding profile or in ffmpeg, it tries the next one.
Plugins can change the order of these encoders and add their custom encoders:

```js
async function register ({
  transcodingManager
}) {

  // Adapt bitrate when using libx264 encoder
  {
    const builder = () => {
      return {
        inputOptions: [],
        outputOptions: []
      }
    }

    // Support libopus and libvpx-vp9 encoders (these codecs could be incompatible with the player)
    transcodingManager.addVODProfile('libopus', 'test-vod-profile', builder)

    // Default priorities are ~100
    // Lowest priority = 1
    transcodingManager.addVODEncoderPriority('audio', 'libopus', 1000)

    transcodingManager.addVODProfile('libvpx-vp9', 'test-vod-profile', builder)
    transcodingManager.addVODEncoderPriority('video', 'libvpx-vp9', 1000)

    transcodingManager.addLiveProfile('libopus', 'test-live-profile', builder)
    transcodingManager.addLiveEncoderPriority('audio', 'libopus', 1000)
  }
```

During live transcode input options are applied once for each target resolution.
Plugins are responsible for detecting such situation and applying input options only once if necessary.

#### Add automatic tags to videos and comments

**PeerTube >= 8.3**

PeerTube can automatically tags videos and comments (using watched words lists, or the core `external-link` tag).
Admins and video owners are able to use these tags to automatically block videos or to hold comments for review.

Your plugin can add its own automatic tags using `registerVideoAutoTagger` and `registerCommentAutoTagger`:

```js
async function register ({
  registerVideoAutoTagger,
  registerCommentAutoTagger,
  peertubeHelpers
}) {
  registerCommentAutoTagger({
    // Tags this auto tagger can assign
    autoTagNames: [ 'spam' ],

    // Only comment.text is provided
    // `trigger` and `currentTags`: PeerTube >= 9.0
    handler: async ({ comment, trigger, currentTags }) => {
      // The comment did not change (only the watched words): don't call the spam service again
      if (trigger === 'rebuild') return { tags: currentTags }

      if (await isSpam(comment.text)) return { tags: [ 'spam' ] }

      return { tags: [] }
    }
  })

  registerVideoAutoTagger({
    autoTagNames: [ 'short-video' ],

    // Only video.id, video.name and video.description are provided
    // `trigger` and `currentTags`: PeerTube >= 9.0
    handler: async ({ video, trigger, currentTags }) => {
      // The video files did not change (only its name/description, or the instance watched words): keep the current tags
      if (trigger === 'metadata' || trigger === 'rebuild') return { tags: currentTags }

      const files = await peertubeHelpers.videos.getFiles(video.id)
      const file = [ ...(files?.webVideo?.videoFiles || []), ...(files?.hls?.videoFiles || []) ][0]

      // A live video has no file yet
      if (!file) return { tags: [] }

      // Download the file if it is stored in object storage
      const duration = await peertubeHelpers.videos.withFile({ videoId: video.id, videoFileId: file.id }, async path => {
        const probe = await peertubeHelpers.videos.ffprobe(path)

        return probe.format.duration
      })

      return { tags: duration < 10 ? [ 'short-video' ] : [] }
    }
  })
}
```

How auto taggers work:
 * Names declared in `autoTagNames` are shown in the automatic tag policy settings, so admins (videos and comments) and video owners (comments) can select them
 * The handler can only assign tags declared in `autoTagNames`. PeerTube ignores any other tag the handler returns
 * Video tags are assigned to the instance. Comment tags are assigned to both the instance and the video owner
 * Auto taggers run in a job, outside of any database transaction, so they can take time to return (for example to analyze video files or call an external service)
 * Video auto taggers run when a local or remote video is created, imported, when its name or description is updated, when its file is replaced (source file replacement or studio edition), when a live replay is saved, or when the instance watched words change. A live video has no file yet when its auto taggers run: they run again when its replay is saved
 * **PeerTube >= 9.0**: the video handler receives a `trigger` explaining why it runs:
   * `new-video`: the video has just been created (upload, import, duplication, new remote video, live, replay of a permanent live)
   * `new-file`: the file of the video has been replaced (source file replacement, studio edition, live replaced by its replay), locally or on the remote instance. Studio editions of remote videos are not detected
   * `metadata`: the name or the description of the video changed, but not its files
   * `rebuild`: the instance watched words changed, so PeerTube rebuilds the tags of all its videos
 * **PeerTube >= 9.0**: `currentTags` contains the tags of your `autoTagNames` the video currently has. The tags returned by the handler replace them, so return `currentTags` if you skip the analysis of the video files. `currentTags` is empty both for a video your auto tagger has never analyzed (for example a video created before the installation of your plugin) and for a video it analyzed without assigning a tag: use the storage manager if you need to know which videos you already analyzed
 * Comment auto taggers run when a local or remote comment is created, or when the watched words of the instance or of the video owner change
 * **PeerTube >= 9.0**: the comment handler receives a `trigger` (`new-comment` or `rebuild` when the watched words changed) and `currentTags`, the tags of your `autoTagNames` the comment currently has

To remove an auto tagger, pass the same options object (the `handler` reference is used for comparison) to `unregisterVideoAutoTagger` or `unregisterCommentAutoTagger`.

You can read the automatic tags of an object using `peertubeHelpers.automaticTags.getServerVideoAutomaticTags({ videoId })`, `peertubeHelpers.automaticTags.getServerCommentAutomaticTags({ commentId })` or `peertubeHelpers.automaticTags.getAccountCommentAutomaticTags({ commentId, accountId })`.

#### Provide a transcriber

**PeerTube >= 9.0**

Your plugin can generate video subtitles with its own ASR service or tool instead of the whisper engine shipped with PeerTube, using the `filter:transcription.transcriber.result` hook:

```js
async function register ({ registerHook }) {
  registerHook({
    target: 'filter:transcription.transcriber.result',

    // Return `result` to let PeerTube (or another plugin) handle this video
    // Only video.id, video.uuid, video.name, video.language, video.duration, video.privacy, video.channel and video.account are provided
    handler: (result, { video }) => {
      return {
        name: 'my-asr',

        // workingDirectory is an empty directory removed by PeerTube after the transcription
        transcribe: async ({ mediaFilePath, language, workingDirectory, signal }) => {
          const { vtt, detectedLanguage } = await callMyASRService(mediaFilePath, { language, signal })

          // Return undefined to let PeerTube generate the subtitles with its whisper engine
          if (!vtt) return undefined

          return { language: detectedLanguage, content: vtt }
        }
      }
    }
  })
}
```

How plugin transcribers work:
 * The returned `language` must be a language code supported by PeerTube (`en`, `de`...). The transcription job fails otherwise
 * The returned `content` must be WebVTT
 * PeerTube only installs its whisper engine when a video is not transcribed by a plugin
 * The hook is not used when transcription is processed by remote runners

#### Server helpers

PeerTube provides your plugin some helpers. For example:

```js
async function register ({
  peertubeHelpers
}) {
  // Block a server
  {
    const serverActor = await peertubeHelpers.server.getServerActor()

    await peertubeHelpers.moderation.blockServer({ byAccountId: serverActor.Account.id, hostToBlock: '...' })
  }

  // Get the role of the current PeerTube process: 'primary' or 'secondary' (PeerTube >= 9.0)
  // With horizontal scalability, the plugin is registered in every process
  // So use it to run singleton tasks (schedulers, migrations...) on the primary process only
  {
    if (peertubeHelpers.server.getProcessRole() === 'primary') {
      // ...
    }
  }

  // Load a video
  {
    const video = await peertubeHelpers.videos.loadByUrl('...')
  }

  // Update video metadata (thumbnail/preview files and the video channel are not supported)
  {
    await peertubeHelpers.videos.updateVideo({
      videoId: '...',
      attributes: {
        name: 'New video name',
        support: 'New support text'
      }
    })
  }

  // Remove a user, with their account, channels and videos
  {
    await peertubeHelpers.user.removeUser(userId)
  }

  // Send an email
  {
    await peertubeHelpers.email.createJob({
      to: { email: 'admin@example.com', language: 'en' },
      subject: 'Hello from my plugin',
      text: 'Plugin body text'
    })
  }
}
```

See the [plugin API reference](https://docs.joinpeertube.org/api/plugins) to see the complete helpers list.

#### Federation

You can use some server hooks to federate plugin data to other PeerTube instances that may have installed your plugin.

For example to federate additional video metadata:

```js
async function register ({ registerHook }) {

  // Send plugin metadata to remote instances
  // We also update the JSON LD context because we added a new field
  {
    registerHook({
      target: 'filter:activity-pub.video.json-ld.build.result',
      handler: async (jsonld, { video }) => {
        return Object.assign(jsonld, { recordedAt: 'https://example.com/event' })
      }
    })

    registerHook({
      target: 'filter:activity-pub.activity.context.build.result',
      handler: jsonld => {
        return jsonld.concat([ { recordedAt: 'https://schema.org/recordedAt' } ])
      }
    })
  }

  // Save remote video metadata
  {
    for (const h of [ 'action:activity-pub.remote-video.created', 'action:activity-pub.remote-video.updated' ]) {
      registerHook({
        target: h,
        handler: ({ video, videoAPObject }) => {
          if (videoAPObject.recordedAt) {
            // Save information about the video
          }
        }
      })
    }
  }
```


### Client API (themes & plugins)

#### Get plugin static and router routes

To get your plugin static route:

```js
function register (...) {
  const baseStaticUrl = peertubeHelpers.getBaseStaticRoute()
  const imageUrl = baseStaticUrl + '/images/chocobo.png'
}
```

And to get your plugin router route, use `peertubeHelpers.getBaseRouterRoute()`:

```js
function register (...) {
  registerHook({
    target: 'action:video-watch.video.loaded',
    handler: ({ video }) => {
      fetch(peertubeHelpers.getBaseRouterRoute() + '/my/plugin/api', {
        method: 'GET',
        headers: peertubeHelpers.getAuthHeader()
      }).then(res => res.json())
        .then(data => console.log('Hi %s.', data))
    }
  })
}
```


#### Notifier

To notify the user with the PeerTube ToastModule:

```js
function register (...) {
  const { notifier } = peertubeHelpers
  notifier.success('Success message content.')
  notifier.error('Error message content.')
}
```

#### Markdown Renderer

To render a formatted markdown text to HTML:

```js
function register (...) {
  const { markdownRenderer } = peertubeHelpers

  await markdownRenderer.textMarkdownToHTML('**My Bold Text**')
  // return <strong>My Bold Text</strong>

  await markdownRenderer.enhancedMarkdownToHTML('![alt-img](http://.../my-image.jpg)')
  // return <img alt=alt-img src=http://.../my-image.jpg />
}
```

#### Auth header

**PeerTube >= 3.2**

To make your own HTTP requests using the current authenticated user, use a helper to automatically set appropriate headers:

```js
function register (...) {
  registerHook({
    target: 'action:auth-user.information-loaded',
    handler: ({ user }) => {

      // Useless because we have the same info in the ({ user }) parameter
      // It's just an example
      fetch('/api/v1/users/me', {
        method: 'GET',
        headers: peertubeHelpers.getAuthHeader()
      }).then(res => res.json())
        .then(data => console.log('Hi %s.', data.username))
    }
  })
}
```

#### Custom Modal

To show a custom modal:

```js
function register (...) {
  peertubeHelpers.showModal({
    title: 'My custom modal title',
    content: '<p>My custom modal content</p>',
    // Optionals parameters :
    // show close icon
    close: true,
    // show cancel button and call action() after hiding modal
    cancel: { value: 'cancel', action: () => {} },
    // show confirm button and call action() after hiding modal
    confirm: { value: 'confirm', action: () => {} },
  })
}
```

#### Translate

You can translate some strings of your plugin (PeerTube will use your `translations` object of your `package.json` file):

```js
function register (...) {
  peertubeHelpers.translate('User name')
    .then(translation => console.log('Translated User name by ' + translation))
}
```

#### Get public settings

To get your public plugin settings:

```js
function register (...) {
  peertubeHelpers.getSettings()
    .then(s => {
      if (!s || !s['site-id'] || !s['url']) {
        console.error('Matomo settings are not set.')
        return
      }

      // ...
    })
}
```

#### Get server config

```js
function register (...) {
  peertubeHelpers.getServerConfig()
    .then(config => {
      console.log('Fetched server config.', config)
    })
}
```

#### Add custom fields to video form

To add custom fields in the video form (in *Plugin settings* tab):

```js
async function register ({ registerVideoField, peertubeHelpers }) {
  const descriptionHTML = await peertubeHelpers.translate(descriptionSource)
  const commonOptions = {
    name: 'my-field-name,
    label: 'My added field',
    descriptionHTML: 'Optional description',

    // type: 'input' | 'input-checkbox' | 'input-password' | 'input-textarea' | 'input-radio' | 'markdown-text' | 'markdown-enhanced' | 'select' | 'html'
    // /!\ 'input-checkbox' could send "false" and "true" strings instead of boolean
    type: 'input-textarea',

    default: '',

    // Optional, to hide a field depending on the current form state
    // liveVideo is in the options object when the user is creating/updating a live
    // videoToUpdate is in the options object when the user is updating a video
    hidden: ({ formValues, videoToUpdate, liveVideo }) => {
      return formValues.pluginData['other-field'] === 'toto'
    },

    // Optional, to display an error depending on the form state
    error: ({ formValues, value }) => {
      if (formValues['privacy'] !== 1 && formValues['privacy'] !== 2) return { error: false }
      if (value === true) return { error: false }

      return { error: true, text: 'Should be enabled' }
    }
  }

  const videoFormOptions = {
    // Optional, to choose to put your setting in a specific tab in video form
    // type: 'main' | 'plugin-settings'
    tab: 'main'
  }

  for (const type of [ 'upload', 'import-url', 'import-torrent', 'update', 'go-live' ]) {
    registerVideoField(commonOptions, { type, ...videoFormOptions  })
  }
}
```

PeerTube will send this field value in `body.pluginData['my-field-name']` and fetch it from `video.pluginData['my-field-name']`.

So for example, if you want to store an additional metadata for videos, register the following hooks in **server**:

```js
async function register ({
  registerHook,
  storageManager
}) {
  const fieldName = 'my-field-name'

  // Store data associated to this video
  registerHook({
    target: 'action:api.video.updated',
    handler: ({ video, req }) => {
      if (!req.body.pluginData) return

      const value = req.body.pluginData[fieldName]
      if (!value) return

      storageManager.storeData(fieldName + '-' + video.id, value)
    }
  })

  // Add your custom value to the video, so the client autofill your field using the previously stored value
  registerHook({
    target: 'filter:api.video.get.result',
    handler: async (video) => {
      if (!video) return video
      if (!video.pluginData) video.pluginData = {}

      const result = await storageManager.getData(fieldName + '-' + video.id)
      video.pluginData[fieldName] = result

      return video
    }
  })
}
```

#### Register settings script

To hide some fields in your settings plugin page depending on the form state:

```js
async function register ({ registerSettingsScript }) {
  registerSettingsScript({
    isSettingHidden: options => {
      if (options.setting.name === 'my-setting' && options.formValues['field45'] === '2') {
        return true
      }

      return false
    }
  })
}
```
#### Plugin selector on HTML elements

PeerTube provides some selectors (using `id` HTML attribute) on important blocks so plugins can easily change their style.

For example `#plugin-selector-login-form` could be used to hide the login form.

See the complete list on https://docs.joinpeertube.org/api/plugins

#### HTML placeholder elements

PeerTube provides some HTML id so plugins can easily insert their own element:

```js
async function register (...) {
  const elem = document.createElement('div')
  elem.className = 'hello-world-h4'
  elem.innerHTML = '<h4>Hello everybody! This is an element next to the player</h4>'

  document.getElementById('plugin-placeholder-player-next').appendChild(elem)
}
```

See the complete list on https://docs.joinpeertube.org/api/plugins

#### CSS variables

PeerTube can be easily themed using built-in CSS variables. The full list is available in [client/src/sass/include/_variables.scss](https://github.com/Chocobozzz/PeerTube/blob/develop/client/src/sass/include/_variables.scss).

PeerTube creates gradients of some CSS variables so you don't have to specify all variables yourself. For example, just specify `--bg-secondary` and PeerTube will generate `--bg-secondary-450`, `--bg-secondary-400` and so on.

You can take inspiration from core PeerTube themes in [client/src/sass/application.scss](https://github.com/Chocobozzz/PeerTube/blob/develop/client/src/sass/application.scss) file:

::: info
`--is-dark` CSS variable must be provided when you define a new theme
:::

```css
:root {
  --is-dark: 0; /* Or --is-dark: 1 if it's a dark theme */

  --primary: #FD9C50;
  --on-primary: #111;
  --border-primary: #F2690D;

  --input-bg: var(--bg-secondary-450);
  --input-bg-in-secondary: var(--bg-secondary-500);

  --fg: hsl(0 10% 96%);

  --bg: hsl(0 14% 7%);
  --bg-secondary: hsl(0 14% 22%);

  --alert-primary-fg: var(--on-primary);
  --alert-primary-bg: #cd9e7a;
  --alert-primary-border-color: var(--primary-600);

  --active-icon-color: var(--fg-450);
  --active-icon-bg: var(--bg-secondary-600);
}
```

#### Add/remove left menu links

Left menu links can be filtered (add/remove a section or add/remove links) using the `filter:left-menu.links.create.result` client hook.

#### Generate the homepage dynamically

The instance homepage is a markdown/custom markup content configured by the administrator.
A plugin can modify it before it is rendered using the `filter:home.homepage-markup.build.result` client hook, and can use `peertubeHelpers.getChannelPlaylists` to load all the playlists of a channel.

For example, to append all the playlists of a channel (sorted by their position in the channel) to the homepage:

```js
async function register ({ registerHook, peertubeHelpers }) {
  registerHook({
    target: 'filter:home.homepage-markup.build.result',
    handler: async markup => {
      const playlists = await peertubeHelpers.getChannelPlaylists({ channelHandle: 'my_channel@example.com' })

      const playlistsMarkup = playlists
        .map(p => `<peertube-playlist-miniature data-uuid="${p.uuid}"></peertube-playlist-miniature>`)
        .join('\n')

      return markup + '\n' + playlistsMarkup
    }
  })
}
```

#### Create client page

To create a client page, register a new client route:

```js
function register ({ registerClientRoute }) {
  registerClientRoute({
    route: 'my-super/route',
    title: 'Page title for this route',
    parentRoute: '/my-account', // Optional. The full path will be /my-account/p/my-super/route.
    menuItem: { // Optional. This will add a menu item to this route. Only supported when parentRoute is '/my-account'.
      label: 'Sub route',
    },
    onMount: ({ rootEl }) => {
      rootEl.innerHTML = 'hello'
    }
  })
}
```

You can then access the page on `/p/my-super/route` (please note the additional `/p/` in the path).

#### Run actions

**PeerTube >= 7.1**

Plugin can trigger actions in the client by calling `doAction` with a specific action.
This can be used in combination with a hook to add custom admin actions, for instance:

```js
function register ({ registerHook, doAction }) {
  registerHook({
    target: 'filter:admin-video-comments-list.bulk-actions.create.result',
    handler: async menuItems => {
      return menuItems.concat(
      [
        {
          label: 'Mark as spam',
          description: 'Report as spam and delete user.',
          handler: async (comments) => {
            // Show the loader
            doAction('application:increment-loader')
            // Run custom function
            await deleteCommentsAndMarkAsSpam(comments)
            // Reload the list in order for the admin to see the updated list
            await doAction('admin-video-comments-list:load-data')
          },
          isDisplayed: (users) => true,
        }
      ])
    }
  })
}
```

See the [plugin API reference](https://docs.joinpeertube.org/api/plugins) to see the complete `doAction` list.

### Publishing

PeerTube plugins and themes should be published on [NPM](https://www.npmjs.com/) so that PeerTube indexes take into account your plugin (after ~ 1 day). An official plugin index is available on [packages.joinpeertube.org](https://packages.joinpeertube.org/api/v1/plugins), with no interface to present packages.

> The official plugin index source code is available at https://framagit.org/framasoft/peertube/plugin-index

## Write a plugin/theme

Steps:
 * Find a name for your plugin or your theme (must not have spaces, it can only contain lowercase letters and `-`)
 * Add the appropriate prefix:
   * If you develop a plugin, add `peertube-plugin-` prefix to your plugin name (for example: `peertube-plugin-mysupername`)
   * If you develop a theme, add `peertube-theme-` prefix to your theme name (for example: `peertube-theme-mysupertheme`)
 * Clone the quickstart repository
 * Configure your repository
 * Update `README.md`
 * Update `package.json`
 * Register hooks, add CSS and static files
 * Test your plugin/theme with a local PeerTube installation
 * Publish your plugin/theme on NPM

### Clone the quickstart repository

If you develop a plugin, clone the `peertube-plugin-quickstart` repository:

```sh
git clone https://framagit.org/framasoft/peertube/peertube-plugin-quickstart.git peertube-plugin-mysupername
```

If you develop a theme, clone the `peertube-theme-quickstart` repository:

```sh
git clone https://framagit.org/framasoft/peertube/peertube-theme-quickstart.git peertube-theme-mysupername
```

### Configure your repository

Set your repository URL:

```sh
cd peertube-plugin-mysupername # or cd peertube-theme-mysupername
git remote set-url origin https://your-git-repo
```

### Update README

Update `README.md` file:

```sh
$EDITOR README.md
```

### Update package.json

Update the `package.json` fields:
   * `name` (should start with `peertube-plugin-` or `peertube-theme-`)
   * `description`
   * `homepage`
   * `author`
   * `bugs`
   * `engine.peertube` (the PeerTube version compatibility, must be `>=x.y.z` and nothing else)

**Caution:** Don't update or remove other keys, or PeerTube will not be able to index/install your plugin.
If you don't need static directories, use an empty `object`:

```json
{
  ...,
  "staticDirs": {},
  ...
}
```

And if you don't need CSS or client script files, use an empty `array`:

```json
{
  ...,
  "css": [],
  "clientScripts": [],
  ...
}
```

### Write code

Now you can register hooks or settings, write CSS and add static directories to your plugin or your theme :)
It's up to you to check the code you write will be compatible with the PeerTube NodeJS version, and will be supported by web browsers.

**JavaScript**

If you want to write modern JavaScript, please use a transpiler like [Babel](https://babeljs.io/).

**Typescript**

The easiest way to use __Typescript__ for both front-end and backend code is to clone [peertube-plugin-quickstart-typescript](https://github.com/JohnXLivingston/peertube-plugin-quickstart-typescript/) (also available on [framagit](https://framagit.org/Livingston/peertube-plugin-quickstart-typescript/)) instead of `peertube-plugin-quickstart`.
Please read carefully the [README file](https://github.com/JohnXLivingston/peertube-plugin-quickstart-typescript/blob/main/README.md), as there are some other differences with `peertube-plugin-quickstart` (using SCSS instead of CSS, linting rules, ...).

If you don't want to use `peertube-plugin-quickstart-typescript`, you can also manually add a dev dependency to __Peertube__ types:

```
npm install --save-dev @peertube/peertube-types
```

This package exposes *server* definition files by default:
```ts
import { RegisterServerOptions } from '@peertube/peertube-types.js'

export async function register ({ registerHook }: RegisterServerOptions) {
  registerHook({
    target: 'action:application.listening',
    handler: () => displayHelloWorld()
  })
}
```

But it also exposes client types and various models used in __PeerTube__:
```ts
import { Video } from '@peertube/peertube-types.js';
import { RegisterClientOptions } from '@peertube/peertube-types/client.js';

function register({ registerHook, peertubeHelpers }: RegisterClientOptions) {
  registerHook({
    target: 'action:admin-plugin-settings.init',
    handler: ({ npmName }: { npmName: string }) => {
      if ('peertube-plugin-transcription' !== npmName) {
        return;
      }
    },
  });

  registerHook({
    target: 'action:video-watch.video.loaded',
    handler: ({ video }: { video: Video }) => {
      fetch(`${peertubeHelpers.getBaseRouterRoute()}/videos/${video.uuid}/captions`, {
        method: 'PUT',
        headers: peertubeHelpers.getAuthHeader(),
      }).then((res) => res.json())
        .then((data) => console.log('Hi %s.', data));
    },
  });
}

export { register };
```

### Add translations

If you want to translate strings of your plugin (like labels of your registered settings), create a file and add it to `package.json`:

```json
{
  ...,
  "translations": {
    "fr": "./languages/fr.json",
    "pt-BR": "./languages/pt-BR.json"
  },
  ...
}
```

The key should be one of the locales defined in [i18n.ts](https://github.com/Chocobozzz/PeerTube/blob/develop/packages/core-utils/src/i18n/i18n.ts).

Translation files are just objects, with the english sentence as the key and the translation as the value.
`fr.json` could contain for example:

```json
{
  "Hello world": "Hello le monde"
}
```

### Build your plugin

If you added client scripts, you'll need to build them using webpack.

Install webpack:

```sh
npm install
```

Add/update your files in the `clientFiles` array of `webpack.config.js`:

```sh
$EDITOR ./webpack.config.js
```

Build your client files:

```sh
npm run build
```

You built files are in the `dist/` directory. Check `package.json` to correctly point to them.


### Test your plugin/theme

You need to have a local PeerTube instance with an administrator account.
If you're using dev server on your local computer, test your plugin on `localhost:9000` using `npm run dev` because plugin CSS is not injected in Angular webserver (`localhost:3000`).

Install [PeerTube CLI](https://docs.joinpeertube.org/maintain/tools) (can be installed on another computer/server than the PeerTube instance):

```bash
npm install -g @peertube/peertube-cli
```

Register the PeerTube instance via the CLI:

```sh
peertube-cli auth add -u 'https://peertube.example.com' -U 'root' --password 'test'
```

Then, you can install your local plugin/theme.
The `--path` option is the local path on the PeerTube instance.
If the PeerTube instance is running on another server/computer, you must copy your plugin directory there.

```sh
peertube-cli plugins install --path /your/absolute/plugin-or-theme/path
```

`plugins install` copies the directory into the instance plugin storage instead of linking to it,
so rebuilding your plugin/theme afterwards does not change what the instance runs.
To load a new build, update the plugin/theme:

```bash
peertube-cli plugins update --path /your/absolute/plugin-or-theme/path
```

Static files and client scripts are cached by web browsers using the `version` of your `package.json`.
If you changed them, also bump this `version` or disable the cache of your web browser.

### Publish

Go in your plugin/theme directory, and run:

```sh
npm publish
```

Every time you want to publish another version of your plugin/theme, just update the `version` key from the `package.json`
and republish it on NPM. Remember that the PeerTube index will take into account your new plugin/theme version after ~24 hours.

> If you need to force your plugin update on a specific __PeerTube__ instance, you may update the latest available version manually:
> ```sql
> UPDATE "plugin" SET "latestVersion" = 'X.X.X' WHERE "plugin"."name" = 'plugin-shortname';
> ```
> You'll then be able to click the __Update plugin__ button on the plugin list.

### Unpublish

If for a particular reason you don't want to maintain your plugin/theme anymore
you can deprecate it. The plugin index will automatically remove it preventing users to find/install it from the PeerTube admin interface:

```bash
npm deprecate peertube-plugin-xxx@"> 0.0.0" "explain here why you deprecate your plugin/theme"
```

## Plugin & Theme hooks/actions/helpers API

See the dedicated documentation: https://docs.joinpeertube.org/api/plugins


## Tips

### Compatibility with PeerTube

Unfortunately, we don't have enough resources to provide hook compatibility between minor releases of PeerTube (for example between `1.2.x` and `1.3.x`).
So please:
  * Don't make assumptions and check every parameter you want to use. For example:

```js
registerHook({
  target: 'filter:api.video.get.result',
  handler: video => {
    // We check the parameter exists and the name field exists too, to avoid exceptions
    if (video && video.name) video.name += ' <3'

    return video
  }
})
```
  * Don't try to require parent PeerTube modules, only use `peertubeHelpers`. If you need another helper or a specific hook, please [create an issue](https://github.com/Chocobozzz/PeerTube/issues/new/choose)
  * Don't use PeerTube dependencies. Use your own :)

If your plugin is broken with a new PeerTube release, update your code and the `peertubeEngine` field of your `package.json` field.
This way, older PeerTube versions will still use your old plugin, and new PeerTube versions will use your updated plugin.

### Spam/moderation plugin

If you want to create an antispam/moderation plugin, you could use the following hooks:
 * `filter:api.video.upload.accept.result`: to accept or not local uploads. See [Read the uploaded video file](#read-the-uploaded-video-file) if you need the file content
 * `filter:api.video-thread.create.accept.result`: to accept or not local thread
 * `filter:api.video-comment-reply.create.accept.result`: to accept or not local replies
 * `filter:api.video-threads.list.result`: to change/hide the text of threads
 * `filter:api.video-thread-comments.list.result`: to change/hide the text of replies. Since PeerTube 8.3 this hook only receives a truncated view of the thread, and its `total` is the number of direct replies of the root comment
 * `filter:api.video-comment-replies.list.result`: to change/hide the text of the replies loaded after the thread (PeerTube >= 8.3)
 * `filter:video.auto-blacklist.result`: to automatically blacklist local or remote videos
 * `filter:video.ownership-change.release-auto-blacklist.result`: to keep or release a video blocked by the instance auto blacklist policy when its ownership (or the ownership of its channel) changes (PeerTube >= 9.0). The result is `true` by default if the next owner bypasses the auto blacklist, `false` otherwise. Params are `{ video, videoBlacklist, nextOwner }`, `nextOwner` being the next owner user (use `nextOwner.hasRight()` or `nextOwner.hasAdminFlag()` to check its permissions). Manual blocks and blocks of auto tag policies are never released
 * `filter:admin-users-list.bulk-actions.create.result`: to add bulk actions in the admin users list
 * `filter:admin-video-comments-list.actions.create.result`: to add actions in the admin video comments list
 * `filter:admin-video-comments-list.bulk-actions.create.result`: to add bulk actions in the admin video comments list
 * `filter:user-moderation.actions.create.result`: to add actions in the user moderation dropdown (available in multiple views)
 * `filter:admin-abuse-list.actions.create.result`: to add actions in the admin abuse list

### Read the uploaded video file

`filter:api.video.upload.accept.result` and `filter:api.video.update-file.accept.result` receive the uploaded file in the `videoFile` parameter.

When object storage is enabled, resumable uploads are staged in object storage and the file is not on the local disk of the PeerTube process. Since PeerTube 9.0, `videoFile.url` is then set to a temporary URL (valid one hour) of the staged file: read it using HTTP (range requests are supported) or give it to `ffprobe`/`ffmpeg`.

For compatibility, PeerTube still downloads the staged file to `videoFile.path` if a plugin uses one of these hooks. This download happens in the upload request and may time out for big files: it will be removed in PeerTube 10.0, so don't rely on `videoFile.path` when `videoFile.url` is set.

```js
registerHook({
  target: 'filter:api.video.upload.accept.result',
  handler: async ({ accepted }, { videoFile }) => {
    if (!accepted) return { accepted: false }

    // videoFile.url is set if the upload is staged in object storage, videoFile.path otherwise
    const input = videoFile.url ?? videoFile.path

    // ... check the file content (using ffprobe for example)

    return { accepted: true }
  }
})
```

### Other plugin examples

You can take a look to "official" PeerTube plugins if you want to take inspiration from them: https://framagit.org/framasoft/peertube/official-plugins
