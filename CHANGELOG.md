# Changelog

## v9.0.1

### SECURITY

  * Don't leak proxy credentials in video import log when it fails. Admins must rotate their proxy credentials after the upgrade if instance users are not trusted
  * Check actor image file extension when importing an account
  * Only accept UUID for watch video endpoint to prevent video enumeration
  * Security hardening

### Bug fixes

  * Fix upload speed with HTTP2 in [nginx template](https://github.com/Chocobozzz/PeerTube/commit/3d65169f47f7d59bad4c57cc6c43ef876aa665ba)
  * Fix broken search index when auto block based on auto tags is enabled
  * Fix bad channel sync UX when rate limit is reached
  * Fix player crash after multiple seeks
  * Fix broken CSP when object storage is enabled
  * Correctly auto-block a live using automatic tags
  * Prevent crash on invalid RTMP stream
  * Fix broken live on fast restream when object storage and runners are enabled
  * Fix plugin logs not written in log file


## v9.0.0

### IMPORTANT NOTES

  * PeerTube REST API and the web admin require admin password confirmation for sensitive admin actions (plugin installation, user role change, etc.). This can be disabled in YAML config: `security.password_confirmation.enabled`
  * Supported NodeJS versions are `>= 22.22 and < 23` or `>= 24 and < 25`
  * PeerTube now uses `pnpm` 12. Your `pnpm` version should automatically download the latest version when `pnpm install` is run, but if you see an error please upgrade `pnpm`
  * Many new object storage sections were added to support more object types: `object_storage.avatars`, `object_storage.thumbnails`, `object_storage.storyboards`, `object_storage.torrents`, `object_storage.uploads`, `object_storage.staging`, `object_storage.cache` and `object_storage.redundancy`.
    If you use object storage, you must configure them (bucket name, prefix, base URL) before running v9.0.
    Existing local files can then be moved to object storage using `npm run create-move-file-storage-job -- --to-object-storage --all`
  * The upgrade script changed (effective when upgrading **from v9.0** to a later version):
    * It now checks the GPG signature of the release, using a new key dedicated to PeerTube releases (fingerprint `0336 DF98 1C56 F778 51CC  4FB7 3BEF 14A3 B157 4BA7`)
    * For now, it only displays a warning if the check fails. Set `PEERTUBE_UPGRADE_SIGNATURE_CHECK=require` to refuse unsigned releases (future default) or `PEERTUBE_UPGRADE_SIGNATURE_CHECK=skip` to skip the check
  * Breaking changes for REST API client developers: `POST /api/v1/abuses` now checks that the user can see the reported comment and its video
    * To report a comment of an unlisted video, send the video UUID in `comment.videoUUID`
    * To report a comment of a password protected video, send the video password in the `x-peertube-video-password` header
    * Held for review comments can only be reported by their author, the video owner and moderators

### SECURITY

  * **high** Don't allow an instance serve a crafted remote file (caption, torrent or redundancy HLS file) to impersonate actors of this instance and modify its videos federated on other instances [GHSA-jfc8-r6m8-6283](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-jfc8-r6m8-6283). Thanks to [Tibic4](https://github.com/Tibic4) for the report
  * **moderate** Prevent ActivityPub DDOS using the icons of remote videos, playlists or watch sections [GHSA-mxgh-c732-wwcr](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-mxgh-c732-wwcr). Thanks to EZO Labs Security for the report
  * **moderate** Prevent enumeration of the viewer stats (location, watch sections) federated to the origin server of remote videos [GHSA-6xh3-p6f3-pmf3](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-6xh3-p6f3-pmf3). Thanks to Wei Wang (王威) from China Academy of Information and Communications Technology (CAICT) for the report
  * **moderate** Limit the number of remote redundancies accepted per video, so a remote actor can no longer flood a public video with dead redundancy URLs that delay its playback for every viewer [GHSA-jxc3-r396-8h8v](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-jxc3-r396-8h8v). Thanks to [Lubin Leclanche (Leclanche Web)](https://leclancheweb.fr/) for reporting it
  * **moderate** Revoke password reset links on email/password change [GHSA-v25j-2v5j-j8rw](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-v25j-2v5j-j8rw). Thanks to EZO Labs Security for the report
  * **moderate** Prevent moderators from transferring the videos of administrators or other moderators to themselves [GHSA-6gxv-q652-9pj9](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-6gxv-q652-9pj9). Thanks to P Kruthi Kiran for the report
  * **moderate** Don't let moderators bypass SSRF protection using blocklist subscriptions [GHSA-mp8r-5r54-353f](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-mp8r-5r54-353f). Thanks to P Kruthi Kiran for the report
  * **low** Fix ActivityPub response cache replaying a video fetched by its owner to anonymous users, which could leak the UUID of an unlisted video from its numeric ID [GHSA-4r63-7f5h-5ccm](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-4r63-7f5h-5ccm). Thanks to Fabian Hardel for reporting it
  * Security hardening



### NGINX

 * NGINX template has been updated to support horizontal scalability. Update your configuration as [stated in the upgrade documentation](https://docs.joinpeertube.org/install/any-os#update-nginx-configuration)

### Configuration

*This section is not exhaustive*

  * `open_telemetry.tracing.jaeger_exporter` has been changed to `open_telemetry.tracing.otlp_exporter`
  * `database.read_replicas` to configure PostgreSQL read replicas (see *Features*)
  * New `object_storage` sections (see *IMPORTANT NOTES*)
  * `video_file.lifecycle` to automatically prune video files
  * `tracker.urls` to configure an external remote tracker to handle large amount of viewers using P2P
  * `redundancy.videos.timeout` to configure max redundancy timeout https://github.com/Chocobozzz/PeerTube/pull/7778
  * `log.audit.enabled` to disable audit log https://github.com/Chocobozzz/PeerTube/pull/7777 and `log.audit.max_age` to configure audit log retention
  * `security.password_confirmation.enabled` and `rates_limit.password_confirmation` to configure admin password confirmation
  * `live.ping` and `live.ping_timeout` to configure ping and ping timeout of RTMP streams https://github.com/Chocobozzz/PeerTube/pull/7846
  * `transcoding.fps.max` now also applies to the max resolution file


### Plugins/Themes/Embed API

  * **Important** With the introduction of horizontal scalability in PeerTube, your plugin can be instantiated on multiple independent processes.
  You must take this into account when you develop your plugin. For example, don't store things in process memory between HTTP requests, since a request can be handled by another process.
  * **Important** When object storage is enabled, uploaded video files are staged in object storage. If a plugin uses `filter:api.video.upload.accept.result` or `filter:api.video.update-file.accept.result`, PeerTube downloads the staged file on the local disk (`videoFile.path`) during the upload request so the plugin can read it, which may time out for big files.
  This behavior is deprecated: in PeerTube v10, `videoFile.path` will not be available anymore for staged files. Plugins that need the file content must read it from `videoFile.url`, a temporary URL of the staged file set when the upload is staged in object storage
  * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:api.account.get.result`
    * `filter:api.config.about.get.result`
    * `filter:api.recommendations.videos.list.params` & `filter:api.recommendations.videos.list.result` https://github.com/Chocobozzz/PeerTube/pull/7633
    * `filter:api.video.duplicate.video-attribute.result` & `action:api.video.duplicated` https://github.com/Chocobozzz/PeerTube/pull/7813
    * `filter:video.ownership-change.release-auto-blacklist.result`
    * `filter:transcription.transcriber.result` to provide a custom transcriber https://github.com/Chocobozzz/PeerTube/pull/7808
    * `filter:sitemap.pages.list.result` https://github.com/Chocobozzz/PeerTube/pull/7848
    * `action:live.video.segment.created`
  * Add request headers to `filter:api.user.signup.allowed.result` and `filter:api.user.request-signup.allowed.result` hook params
  * Add server plugin helpers:
    * `peertubeHelpers.user.removeUser` to delete a user
    * `peertubeHelpers.server.getProcessRole()` to get the role (`primary` or `secondary`) of the current PeerTube process
    * `peertubeHelpers.server.callPrimary()`, with `registerPrimaryHandler()`, to run code on the primary process
  * Add `trigger` and `currentTags` to auto tagger handler params, so plugins can skip analyzing content that did not change
  * Add new client plugin id selectors:
    * `#plugin-selector-profile-form-username-field-group` & `#plugin-selector-profile-form-description-field-group` https://github.com/Chocobozzz/PeerTube/pull/7769
  * Add `input-radio` type to plugin form fields https://github.com/Chocobozzz/PeerTube/pull/7849

### Custom markup API

*Documentation: https://docs.joinpeertube.org/api/custom-client-markup*

  * Add `<peertube-hero>` element to inject a large banner with a title and a description
  * Add `<peertube-card>` element to inject a block with a title and a description
  * Add support for `data-playlist-id` filter for `<peertube-videos-list>` element https://github.com/Chocobozzz/PeerTube/pull/7822
  * Add `data-more-href`, `data-more-path`, `data-more-label` to `<peertube-videos-list>` to display a "More" button below the list
  * Add `data-path` to `<peertube-button>` to reference a local link

### Features

  * :tada: Introduce horizontal scalability :tada:
    * Secondary nodes can be run on the same server or on a remote server to take most of the HTTP traffic off the main process
    * PostgreSQL replicas can be configured so PeerTube uses them for routes that consume PostgreSQL CPU (video listing, search, etc.)
    * See the dedicated documentation for more information: https://docs.joinpeertube.org/maintain/horizontal-scalability
  * :tada: Object storage support for actor images (avatars/banners), thumbnails, storyboards, torrents and uploads :tada:
  * :tada: Add video files lifecycle management so PeerTube can automatically prune video files depending on criteria ("no views for 6 months", for example) :tada:
  * :tada: Allow video makers to save the result of the Studio into a new video :tada: https://github.com/Chocobozzz/PeerTube/pull/7813
  * :tada: PeerTube logo reshaping :tada:
  * Audit log system re-architecture:
    * Log entries are now written in the database to support horizontal scalability
    * Audit system now logs almost all available actions users can make on a PeerTube platform
    * Admins can easily filter audit logs in the UI, using the dedicated *Audit logs* page
  * Allow video makers to decide what videos are recommended when viewers watch their video: (any/same instance/same channel) https://github.com/Chocobozzz/PeerTube/pull/7633
  * Add *AI usage* information that video makers can fill to specify if the video was generated using AI
    * Multiple nuances: *Generated by AI* / *Containing AI-generated content* / *No AI-generated content*
    * A badge is displayed in video miniatures and video watch page if the video has been generated by AI
    * Users can automatically filter videos that declare AI usage
  * Add *Commercial content* metadata to videos that video makers can fill
    * Multiple nuances: *Paid partnership* / *Promotional content* / *None*
    * A text is displayed in the video player for a few seconds if the video declares a paid partnership or a promotional content
  * Require admin password confirmation for sensitive admin actions
  * Add default user filters for categories and video types (VOD/lives) so they are applied in all pages that list videos (like we already do with video languages)
  * Admins can choose to display scheduled lives in *Browse videos* page https://github.com/Chocobozzz/PeerTube/pull/7825
  * Add ability for admins to translate their instance metadata (terms, description, code of conduct, etc.)
  * Add a captions badge on video miniatures if the video contains a subtitle in the user's language
  * Add *Captions* column when listing *My videos* (hidden by default)
  * Improve SEO
    * Improve content seen by crawlers by rendering important content in server
    * Split sitemap to reference all available URLs on big instances
    * Do not lazy load the video poster for crawlers
  * Support Internationalized Domain Name for instance hosts https://github.com/Chocobozzz/PeerTube/pull/7834
  * Add Podcasting 2.0 chapters support to podcast feeds https://github.com/Chocobozzz/PeerTube/pull/7850
  * Support 2FA for authentication plugins that use username/password (LDAP for example) https://github.com/Chocobozzz/PeerTube/pull/7773
  * Allow filtering comments feed on local videos and local comments https://github.com/Chocobozzz/PeerTube/pull/7827
  * Allow admins to filter videos by privacy in *Admin Videos Overview*
  * Display minimum duration before counting a view configured by the instance https://github.com/Chocobozzz/PeerTube/pull/7821
  * SQL and index optimizations
  * Improve federation compatibility with other ActivityPub software (follows, undo, flags...)

### Bug fixes

  * Fix broken HLS playlist FLAC and unknown audio codecs https://github.com/Chocobozzz/PeerTube/pull/7852
  * Keep the 3D packing of videos that declare it in their container https://github.com/Chocobozzz/PeerTube/pull/7816
  * Keep the order of imported videos with channel synchronization
  * Fix crash when handling broken RTMP stream
  * Fix RTMP crash with stream id = 0
  * Fix peers metric
  * Fix desync audio for some live replays
  * Fix studio edition with latest ffmpeg versions
  * Fix zombie live streams
  * Skip the too long password check of auth plugins that support username/password https://github.com/Chocobozzz/PeerTube/pull/7828
  * Fix keyboard shortcut with non latin keys
  * Don't notify on empty generated subtitle
  * Format dates using the appropriate locale region
  * Fix retrying video import by admin
  * Don't run youtube-dl auto update if HTTP video import is disabled https://github.com/Chocobozzz/PeerTube/pull/7838
  * Fix audio bitrate of transcoded files: keep the input bitrate, capped to 128kbps for resolutions below 480p
  * Don't lock emails/usernames of rejected registrations
  * Fix registration when a plugin requires approval and no registration reason is provided
  * Fix default value of registration email delivery checkbox https://github.com/Chocobozzz/PeerTube/pull/7891
  * Fix redundancy of videos with split audio/video https://github.com/Chocobozzz/PeerTube/pull/7869
  * Fix display name sort of channel and playlist search https://github.com/Chocobozzz/PeerTube/pull/7866
  * Fix plugin cache invalidation when updating/reinstalling a plugin
  * Fix disabled admin config fields that prevent form validation
  * Stay on page when closing the leave page modal https://github.com/Chocobozzz/PeerTube/pull/7883
  * Fix hidden chapters tooltip on some web browsers
  * More robust timecode detection in descriptions/comments


## v8.3.2

### SECURITY

 * **critical** Upgrade vulnerable `sharp` (image processing dependency) that can lead to a RCE with a special crafted SVG file [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w). Thanks to [unoptimizedthoughts](https://github.com/unoptimizedthoughts) for reporting it
 * **high** Fix federation vulnerability where a remote attacker could exploit the redirection of cached remote objects to impersonate actors of another instance and modify its videos federated on an instance [GHSA-5j4v-77rx-h5qg](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-5j4v-77rx-h5qg)

### Bug Fixes

 * Update whisper-ctranslate2 package to fix installation on Python 3.12+
 * Fix channel deletion cancel showing success message [#7837](https://github.com/Chocobozzz/PeerTube/pull/7837)
 * Fix podcast feed `podcast:medium` value with `audio` enclosure preference
 * Fix audio download with a webp thumbnail [#7833](https://github.com/Chocobozzz/PeerTube/pull/7833)
 * Fix crash when remote video has no likes/dislikes collections [#7836](https://github.com/Chocobozzz/PeerTube/pull/7836)
 * Limit resource usage when generating thumbnails


## v8.3.1

### SECURITY

 * **critical** Fix potential XSS with remote storyboard in SVG format [GHSA-jwcf-xj6w-xqm5](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-jwcf-xj6w-xqm5)
 * **high** Do not allow moderators to act on 2FA/token sessions of other moderators/admins [GHSA-xpw4-mxj2-rj8x](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-xpw4-mxj2-rj8x)
 * **moderate** Prevent private video metadata leak [GHSA-4hwq-4jr6-w3gg](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-4hwq-4jr6-w3gg)
 * **moderate** Prevent ActivityPub DDOS [GHSA-r8wm-f869-fpw3](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-r8wm-f869-fpw3)
 * **moderate** Fix SSRF for webfinger, HTTP video import and JSON-LD context resolver [GHSA-xgcr-r7cv-7xhv](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-xgcr-r7cv-7xhv)
 * Security hardening

### Bug fixes

 * Force video encoding if there are rotation info
 * Fix broken studio on only intro/outro/cut task
 * Fix broken sorts/invalid sort checkers for channel syncs and ownership changes
 * Fix downloading a download-protected video for admins
 * Fix broken email title in some emails
 * Fix broken notification window if the list contains a broken change ownership notification
 * Fix table pagination after a search
 * Include muted muted videos when admins/moderators display all videos of an account/channel


## v8.3.0

### IMPORTANT NOTES

  * If your instance has many videos (local or federated) in the database, automatic migrations at next startup can take several minutes to finish. Plan for a short period of downtime during this upgrade
  * You need to manually execute a migration script **after upgrading**, while PeerTube is running and the database migration is complete (`Migrations finished. New migration version schema: 1125` in PeerTube startup logs):
    * Classic installation: `cd /var/www/peertube/peertube-latest && sudo -u peertube NODE_CONFIG_DIR=/var/www/peertube/config NODE_ENV=production node dist/scripts/migrations/peertube-8.3.js`
    * Docker installation: `cd /var/www/peertube-docker && docker compose exec -u peertube peertube node dist/scripts/migrations/peertube-8.3.js`
 * PeerTube requires PostgreSQL >= 14
 * Comment API change: `GET /api/v1/videos/{id}/comment-threads/{threadId}` no longer returns the full comment tree
    * It now returns at most 10 direct replies per comment, down to 5 levels of nesting, by default
    * Each node in the returned tree now has a `totalChildren` field: compare it against `children.length` to know if replies were cut off
    * To fetch the rest, call the new endpoint: `GET /api/v1/videos/{id}/comments/{commentId}/replies`
    * If you're a plugin author: `filter:api.video-thread-comments.list.result` now sees only the truncated tree. Two new hooks, `filter:api.video-comment-replies.list.params` / `.result`, cover the new replies endpoint
  * v8.3.0-rc.1 introduced a bug in the upgrade script: the database backup step fails, which stops the upgrade. To upgrade from v8.3.0-rc.1 (classic installation):
    * Replace the upgrade script with the fixed one: `cd /var/www/peertube/peertube-latest && sudo -H -u peertube curl -fsSL -o dist/scripts/upgrade.sh https://raw.githubusercontent.com/Chocobozzz/PeerTube/13c16ec0e80a16f3d98b6d0e2c2942c1c22513dc/server/scripts/upgrade.sh` and then run the upgrade script as usual
    * Or upgrade manually: https://github.com/Chocobozzz/PeerTube/blob/develop/support/doc/production.md#upgrade

### SECURITY

 * Prevent a moderator to change user role. Thanks to Infinit3i for reporting it
 * Security hardening:
    * Time safe comparison when checking email verification strings
    * Prevent replaying an email check request
    * Don't leak account existence in the login endpoint
    * Introduce per-account rate limiting for abuse creation and comment creation
    * Add specific rate limit for "Confirm token" endpoints (reset password, verify email, confirm 2FA)
    * Introduce account login lockout, disabled by default, when there are too many failed attempts for a specific account across multiple IPs. An email is sent to the account owner when the account login is locked
    * Migrate OTP encryption to GCM
    * Add `nosniff` `X-Content-Type-Options` HTTP response header
    * Sanitize uploaded SVG files (SVG uploads are only allowed via admin endpoints for now)
    * Force downloading SVG files using the `Content-Disposition` header to prevent XSS injections

### Sysadmin

 * A JSON Schema is available for the YAML configuration in `config/config-schema.json`

### Configuration

*This section is not exhaustive*

 * Add explicit Redis socket configuration in `redis.socket` to provide the redis socket path
 * Add `user.allow_cross_provider_auth` configuration to support multiple auth plugins for the same PeerTube user [#7655](https://github.com/Chocobozzz/PeerTube/pull/7655)
 * Add opt-in configuration to automatically add the username and HTTP request id as tags in the log file: `log.tag_requests`
 * Add `enabled` configuration to every `rates_limit` section, so a specific rate limiter can be disabled [#6089](https://github.com/Chocobozzz/PeerTube/issues/6089)

### Plugins/Themes/Embed API

 * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:api.video-comment-replies.list.params` and `filter:api.video-comment-replies.list.result` for the new `/api/v1/videos/{id}/comments/{commentId}/replies` comment endpoint
 * Add client plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:api.video-watch.video-comment-replies.list.params` and `filter:api.video-watch.video-comment-replies.list.result` when loading more replies of a comment
 * Add server plugin helpers:
    * `peertubeHelpers.email.createJob({ ... })` to send an email
    * `peertubeHelpers.videos.updateVideo({ ... })` to update video metadata
    * `peertubeHelpers.videos.withFile({ ... })` to fetch a video file
 * Add server registration features to add automatic tags to videos or comments:
    * `registerCommentAutoTagger: (options: RegisterCommentAutoTaggerOptions) => void`
    * `registerVideoAutoTagger: (options: RegisterVideoAutoTaggerOptions) => void`
    * `unregisterCommentAutoTagger: (options: RegisterCommentAutoTaggerOptions) => void`
    * `unregisterVideoAutoTagger: (options: RegisterVideoAutoTaggerOptions) => void`
 * Add support for `externalId` when returning the user from an auth plugin, so it no longer needs to rely on the user's email to map the auth provider user to a PeerTube user
 * Add support for `language` when returning the user from an auth plugin
 * Expose `req.cookies` in the `onLogout` hook of the `registerExternalAuth` plugin helper

### Features

 * :tada: Add ability to subscribe to a remote blocklist to automatically mute/unmute accounts and servers :tada:
    * New *Moderation → Blocklist → Subscriptions* admin page to add/remove blocklist subscriptions and see their sync state
    * Subscriptions are periodically refreshed, automatically muting/unmuting accounts and servers to match the remote list
    * Add a notification when a subscription sync mutes or unmutes accounts/servers
    * Expose your own instance's blocklist as a public log (`blocklist.public_log.enabled` configuration) so other admins can subscribe to it
 * :tada: Add ability to subscribe to a remote watched words list, at both the platform and account level :tada:
    * New *Moderation → Watched words → Subscriptions* admin page (instance-wide lists) and a matching subscriptions page in *My library* (per-account lists) to add/remove subscriptions and see their sync state and imported word count
    * Subscribed lists are periodically fetched and synchronized, automatically adding/removing words
    * Existing videos and comments are automatically re-tagged in the background when a subscribed list changes
 * :tada: Admins can configure automatic tag policies to automatically block videos with a specific label :tada:
 * Add ability for moderators to set an internal note on blocked videos
 * Send an email notification on account login from a new device [#7737](https://github.com/Chocobozzz/PeerTube/pull/7737)
 * Add bulk actions to add/remove videos in a playlist in *My Videos*
 * Add ability to bulk update some video metadata in *My Videos* and *Admin Videos Overview*
 * Add ability for users to retry video imports and filter them by *State*
 * Users can specify the default privacy for imported videos of a channel synchronization
 * Admins/moderators have a special channel picker when updating a video, so they can easily move any local video to another user's channel
 * Admins can cancel a local transcoding job
 * Allow users to choose the stats interval when listing their channels [#7750](https://github.com/Chocobozzz/PeerTube/pull/7750)
 * Add "Nobody can embed this video" setting to videos [#7716](https://github.com/Chocobozzz/PeerTube/pull/7716)
 * Improve local video search by allowing search through the first 1000 characters of descriptions [#7612](https://github.com/Chocobozzz/PeerTube/pull/7612)
 * Various SEO improvements, including a `lastmod` field in sitemap entries [#7738](https://github.com/Chocobozzz/PeerTube/pull/7738)
 * Support the `host-meta` well-known endpoint for remote subscriptions
 * Transcription widget:
    * Make the transcription widget header sticky to ensure the search function remains easily accessible
    * Don't auto-scroll transcription to the current segment after a manual user scroll
    * Add a "Sync with video" button after a manual user scroll to restore auto scroll
    * Restore transcription widget when refreshing the page
 * Improve podcast UX for channels:
    * Add a new "Podcast" page when managing a channel to display podcast URLs and information
    * The channel now accepts a "Public email" configuration so that the user's email address is not used
 * UI & accessibility:
    * Improve video stats styling and add quick date filters
    * Fade player when video is paused and user becomes inactive [#7725](https://github.com/Chocobozzz/PeerTube/pull/7725)
    * Underline badges that are filters or links
    * Improve video miniature accessibility when listing videos
    * Add `...` suffix to actions that lead to another step
    * Improve notifier error message when server returns a `502` HTTP status
    * Hide non-existing metadata in the video watch page
 * Performance:
    * Faster comment rendering in the web browser
    * Limit the number of replies when fetching replies of a thread
    * Reduce number of rows returned by the user SQL query
    * Reduce server CPU usage when handling multiple lives with a large DVR window


### Bug fixes

 * Stick live to 1x playback rate
 * Correctly cleanup lives on error
 * Prevent memory leak in the live segment sha store
 * Use correct CSS variable for big play button color [#7733](https://github.com/Chocobozzz/PeerTube/pull/7733)
 * Fix juddery video with variable fps input
 * Abort ffmpeg and HTTP requests on job timeout
 * Fix broken byte range request support for video download endpoints when throttling is enabled
 * Owner/admin can bypass the download enabled setting
 * Fix S3 base url with forced path style
 * Prevent duplicated thumbnails
 * Support federation to other fediverse platforms that do not support the shared inbox
 * More robust channel sync: don't miss videos on the next sync when the previous one was aborted because of a sync error
 * Fix videos feed sort for playlists and respect `originallyPublishedAt` for videos
 * Fix broken views on an instance if the GeoIP request is stuck
 * Don't notify again when a video is re-published
 * Allow admin to update the default "Prevent email from being sent to the user" behaviour when processing a registration request
 * Add all user attributes to audit logs on create/update [#7695](https://github.com/Chocobozzz/PeerTube/pull/7695)
 * Correctly hide the mobile message if disabled by the admin
 * Fix missing sourcemap asset requests [#7696](https://github.com/Chocobozzz/PeerTube/pull/7696)
 * Improve Redis connection resilience for BullMQ job queue [#7775](https://github.com/Chocobozzz/PeerTube/pull/7775)


## v8.2.4

### SECURITY

This release addresses vulnerabilities ranging from medium to high severity affecting PeerTube **<= 8.2.3**. Security hardening is also included.

 * **high** Unauthenticated ActivityPub Actor URL/key rebinding enables local playlist takeover in PeerTube [GHSA-37jf-59fg-9hpr](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-37jf-59fg-9hpr). Thanks to [D0HY30N](https://github.com/D0HY30N) for the report
 * **medium** Email-verification bypass via client-controlled isPendingEmail parameter [GHSA-wp9f-cmff-p8r2](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-wp9f-cmff-p8r2). Thanks to Felipe Faria from BluckerTV for the report
 * Add more security checks and receiving remote views/downloads
 * Refuse to display channel stats using `withStats` query parameter to other users/anonymous


## v8.2.3

### SECURITY

 * Fix P2P segment validator to correctly reject invalid chunks
 * Forbid embed for videos with embed restrictions if the referer header is not set
 * Redact OAuth tokens in debug logs
 * Add max depth when fixing ActivityPub object

### Bug fixes

 * Fix iOS mobile link for channels
 * Fix input placeholder font size
 * Correctly remove a private video linked to an abuse
 * Do not validate search filters on "Enter" press in tag inputs
 * Improve client notification if the backend returns a 502 HTTP error
 * Fix various UI bugs/inconsistencies on RTL layout
 * Fix watching password protected live
 * Fix password submit button theme in embed
 * Fix "Invalid width to find appropriate image" error in embed
 * Fix responsive embed in custom markup (used to build the instance homepage)
 * Prevent serving invalid segment JSON file for lives
 * Fix broken control bar when hovering the progress bar on small players
 * Correctly detect unlisted privacy from remote objects
 * Abort request on invalid HTTP digest
 * Correctly take into account `count: 0` in SQL requests
 * Hide live scheduled date for past dates
 * Fix infinite loop with S3 pagination
 * Correctly dedupe refresh remote objects jobs
 * Do not run scheduled jobs more than needed
 * Consume all job attempts before throwing an error for move to object storage/file system job
 * More robust live ending handler
 * Fix TOCTOU race when starting a live session
 * More precise live quota exceeded checker
 * Fix live cleanup race issue
 * Correctly cleanup tmp directory when handling runner job files
 * Fix stalled request when rejecting auth for socket endpoints
 * Fix non-settled promise in video download endpoint when the user closes the stream
 * Correctly match plugin websocket routes
 * Don't crash video import if youtube-dl doesn't return a date
 * Correctly extract mentions followed by a punctuation/newline


## v8.2.2

We strongly recommend all administrators upgrade immediately.

### SECURITY

This release addresses vulnerabilities ranging from medium to high severity affecting PeerTube **<= 8.2.1**. Security hardening is also included.

 * **critical** Ensure actor that signs the activity and the video are on the same host when receiving an `Update` activity [GHSA-g9p4-f7h8-hc86](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-g9p4-f7h8-hc86)
 * **high** Check HLS filename when proxifying HLS files from object storage [GHSA-93rr-g3x2-ffv4](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-93rr-g3x2-ffv4)
 * **medium** Ensure element belongs to the playlist on update/remove
 * **medium** Do not leak video UUID on invalid video view
 * **medium** Ensure user has rights to see private live specific metadata
 * **hardening** Ensure ZIP entry filename is valid when extracting a ZIP export
 * **hardening** Escape admin configuration when injecting it in HTML
 * **hardening** Ensure version from plugin index is valid before injecting it in the CLI
 * **hardening** Check caption VTT validity when adding a caption to a video
 * **hardening** Invalidate all user tokens on password reset or password change

### Bug fixes

 * Accept short UUIDs for `loadByIdOrUUID` and `loadByIdOrUUIDWithFiles` plugin helpers
 * Allow restricted embed to be displayed on the origin instance
 * Fix invalid state error on failed move job
 * Fix missing mutex lock when managing video captions
 * Fix broken embed when the tab is loaded in the background on Firefox
 * Fix menu collapse/extend icon on RTL layout


## v8.2.1

### SECURITY

 * Fix XSS in JSON-LD object injected by the server in video watch page [GHSA-jxwq-h9xv-hr28](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-jxwq-h9xv-hr28)

### Features

 * Add `toot:discoverable` support for actors

### Bug fixes

 * Handle PNPM store directory change, fixing `ERR_PNPM_UNEXPECTED_STORE` crash
 * Better conversion to square thumbnail of landscape thumbnails
 * Fix running again object storage move job on videos that are already in object storage when using `npm run create-move-video-storage-job`
 * Fix uploading HLS caption after transcoding
 * Fix broken schema.org tag with special chars


## v8.2.0

### SECURITY

  **Please read the [v8.1.8 IMPORTANT NOTES](https://github.com/Chocobozzz/PeerTube/releases/tag/v8.1.8)**, which explain that the vulnerability fixed in v8.1.6 has been actively exploited

### IMPORTANT NOTES

  * Remove NodeJS 20 support. Please upgrade to NodeJS 22 (>= 22.12) before upgrading PeerTube
  * The public access of `/api/v1/accounts` API endpoint is deprecated for privacy reasons and will be behind an admin/moderator auth access in PeerTube v9, planned for the end of 2027
  * iOS versions < 15.4 are not supported anymore

### NGINX

 * Fix an important NGINX I/O issue when users download a video: https://github.com/Chocobozzz/PeerTube/commit/5fa456e6e76af682d9f03be779d98b0779c4fbd3
 Please upgrade your NGINX configuration

### Sysadmin

  * [prune-storage script](https://docs.joinpeertube.org/maintain/tools#prune-filesystem-object-storage) can now be run without stopping PeerTube
  * Add video `privacy` tag for `peertube_videos_total` OTEL metric

### Configuration

*This section is not exhaustive*

 * Add `download.max_total_bytes_per_second` and `download.max_bytes_per_ip_per_second` configuration keys to throttle video downloads.
 These new keys help prevent instability when botnets download the entire PeerTube catalog
 * Add ability to provide cookies to `yt-dlp` [#7510](https://github.com/Chocobozzz/PeerTube/pull/7510).
 See the documentation for more information: https://docs.joinpeertube.org/maintain/configuration#use-cookies-for-youtube-imports-when-needed
 * Increase the default refresh token lifetime `oauth2.token_lifetime.refresh_token` to `4 weeks` (instead of `2 weeks`)
 * Allow admins to configure the default state of the *Automatically publish a replay when your live ends* option [#7414](https://github.com/Chocobozzz/PeerTube/pull/7414)

### Docker

  * The entire PeerTube configuration can be set using environment variables.
  Keep in mind that environment variable configuration keys override web admin configuration

### Plugins/Themes/Embed API

  * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:api.user.signup.requires-approval.result`
    * `filter:notifier.notification.enabled.result`
  * Add a server plugin helper:
    * `storageManager.deleteData(key: string)`

### Features

  * :tada: Add ability to transfer a video channel to another user of the same instance :tada:
  * :tada: Add live DVR allowing users to seek within and pause the live [#7396](https://github.com/Chocobozzz/PeerTube/pull/7396) :tada:
  * :tada: Add ability to remove segments of a video in Studio :tada:
  * Support Romanian and Korean languages in web client
  * Improve video ownership change UX:
    * Better table UI in *My Videos* -> *More* -> *Ownership changes*. It also lists ownership change requests for users' videos
    * The video management page now includes a section to transfer ownership of a video and cancel a pending request
    * Add notifications when video ownership is requested/accepted/rejected
    * Add bulk actions to accept/reject an ownership change request
  * Player:
    * Restore playback rates and manual video resolution choice between sessions in the same web browser
    * Add ability to flip the video horizontally [#7478](https://github.com/Chocobozzz/PeerTube/pull/7478)
	* Redesign loading spinner
  * Support podcast feed for playlists
  * Add video download stats for video makers [#7437](https://github.com/Chocobozzz/PeerTube/pull/7437)
  * Improve global UX:
    * Introduce a new table filter component that is simpler to use
    * Default runner job route is the page that lists runner jobs
    * Clicking on a type/state tag automatically filters data for local/runner job states and types, follow states, registration states, and user roles
    * Add video tag information and filter when listing my videos
    * Add ability to bulk accept/reject registration requests
    * Add ability to filter users by role in users overview
	* Improve comments UI on mobile
	* Display subscribe button when subscription state is loaded
	* Add `g p` hotkeys to go to *My playlists* page
  * Improve videos overview for admins:
    * Add ability to filter videos by state
    * Add a mute badge if the video owner is muted by the instance
    * Add ability to filter out videos from muted accounts
  * Improve video blocks overview for admins:
    * Add video privacy column
    * Add bulk actions to unblock, switch to manual block or delete the selected videos
    * Add a mute badge if the video owner is muted by the instance
  * Improve abuses overview for admins:
    * Add bulk action to update internal note, mark as accepted/rejected, delete report, mute reporter/reportee, block/unblock the video, delete the video/comment
    * Add a mute badge if the reporter/reportee is muted by the instance
  * Improve comments overview for admins and users:
    * Clicking on account name filters comments
    * Add a mute badge if the account that commented the video is muted by the instance
    * Add ability to filter out comments from muted accounts
  * Performance:
    * Reduce SQL joins when loading a video from the database
    * Faster video SQL query to retrieve my videos
    * Faster video comments SQL queries for users that list comments on their videos
    * Faster video redundancies SQL queries
    * Reduce number of rows returned by video SQL queries
    * Reduce number of rows returned by comments SQL queries
    * Faster loading of *My channels* page
    * Add `/about` endpoint caching in the client to reduce unnecessary API calls
    * Process ActivityPub `View` and `Download` activities in parallel
    * Forward ActivityPub `View` using parallel broadcast
  * Support ActivityPub `indexable` field for actors
  * Expose runner and runner job queue OpenTelemetry metrics [#7469](https://github.com/Chocobozzz/PeerTube/pull/7469)
  * Prevent stale follows by periodically re-sending `Follow` ActivityPub requests to remote instances
  * Improve follows reliability algorithm to reject followers that have been consistently down for ~7 days
  * Add `.m4b` audio file support

### Bug fixes

  * Fix plugin settings to display default values when not configured in the DB [#7484](https://github.com/Chocobozzz/PeerTube/pull/7484)
  * Fix actor host link in miniature instance dropdown if search index is disabled
  * Fix missing stream error handling in web video object storage proxy [#7535](https://github.com/Chocobozzz/PeerTube/pull/7535)
  * Fix caption filename overflow
  * Fix setting a thumbnail from a video that is stored in object storage
  * Fix instance redundancies pagination
  * Filter out non-text languages for captions
  * Increase lazy static files cache time (thumbnails, captions, actor avatars/banners, etc.) to 1 year
  * Correctly log uncaught exceptions or unhandled promise rejections in file logger
  * Prevent page scrolling when applying filters while browsing instance/account/channel videos
  * Fix infinite scroll when listing my followers
  * Handle errors when updating a video playlist
  * Fix download filename if the video contains non-Latin characters
  * Fix font colors in emails by only injecting custom admin colors when the default theme is `light-beige` or `dark-brown`, to prevent accessibility issues
  * Fix broken audio stream P2P for lives
  * Fix broke HLS transcoding on concurrent video privacy change
  * Don't unpause the player when clicking on a transcription segment
  * Fix table page navigation on registration action
 * More robust playlist thumbnails updater
 * Fix concurrency issue when writing live sha segments
 * Fix concurrency issue when uploading the same torrent filename
 * Fix column varchar lengths


## v8.1.8

### IMPORTANT NOTES

We have learned that the SQL injection vulnerability fixed in v8.1.6 has been exploited at scale since at least May 18, 2026 and so before the v8.1.6 release.
According to our investigation, the attacker exploited this SQL injection to generate a token for the `root` user and install the `peertube-plugin-google-analytics-js` plugin. This plugin imports a client script from `hxxps://www.googie-anaiytics.com/jquery.ui.js` that currently only logs a line in the web browser.

Actions taken by this release:
 * Automatically remove `peertube-plugin-google-analytics-js` in v8.1.8
 * Invalidate OAuth tokens in v8.1.8 (all users must log in again)
 * Add a new `user.disable_root_auth` config key to disable `root` token usage
 * Remove the plugin from the plugin registry

Actions taken by Framasoft:
 * Report `googie-anaiytics.com` to the registrar
 * Send a contact-form message to public PeerTube instances
 * Release additional versions if we observe other attack vectors
 * A CVE is being requested for the SQL injection

Actions admins must take:
 * Upgrade to v8.1.8 **as soon as possible**
 * Review newly created users and videos
 * Review your instance configuration, especially *Configuration* -> *Customization* -> *JavaScript*/*CSS*
 * Review installed plugins
 * Generate new tokens for your runners

If you cannot upgrade to v8.1.8:
 1. Remove actor follows that contain the `20.240.202.159` URL:
   * Find them: `SELECT * FROM "actorFollow" WHERE "url" LIKE '%20.240.202.159%'`
   * Delete them: `DELETE FROM "actorFollow" WHERE "id" = ...`
 2. Remove actors that contain a `'` character in `inboxUrl`:
   * Find them: `SELECT * FROM "actor" WHERE "inboxUrl" LIKE '%''%'`
   * Delete them: `DELETE FROM "actor" WHERE "id" = ...`
 3. Invalidate OAuth tokens: `UPDATE "oAuthToken" SET "accessTokenExpiresAt" = NOW(), "refreshTokenExpiresAt" = NOW() WHERE "accessTokenExpiresAt" > NOW() OR "refreshTokenExpiresAt" > NOW()`
 4. Remove `peertube-plugin-google-analytics-js` from instance plugins
 5. Disable federation in `production.yaml` by setting `federation.enabled` to `false`
 6. Restart PeerTube


## v8.1.7

## Bug fixes

  * Fix broken URL import
  * Fix user quota check for imports
  * Fix removing notifications from muted accounts


## v8.1.6

### IMPORTANT NOTES

 * Follow v8.1.0 IMPORTANT NOTES if you upgrade from PeerTube <= v8.0.2 [GHSA-pqr4-34h8-g39x](https://github.com/Chocobozzz/PeerTube/security/advisories/GHSA-pqr4-34h8-g39x)

### SECURITY

 * Fix SQL injection coming from actor inbox URL when updating actor follow scores. Thanks to **Nagarajan Selvaraj Paulmony** for reporting this vulnerability :pray:
 * Reject JSON-LD objects with special properties. Thanks to **Mastodon security team** for reporting this vulnerability :pray:
 * Restricts role assignment to administrators only
 * Prevent external auth token replay
 * Prevent SSRF on import and channel sync
 * Stricter rate limit to ask password reset


## v8.1.5

### IMPORTANT NOTES

 * Follow v8.1.0 IMPORTANT NOTES if you upgrade from PeerTube <= v8.0.2

### Bug fixes

 * Fix infinite loop when processing some GIF images
 * Correctly inject custom admin colors in dark theme
 * Fix broken player when loading the page in background


## v8.1.4

### IMPORTANT NOTES

 * Follow v8.1.0 IMPORTANT NOTES if you upgrade from PeerTube <= v8.0.2

### Bug fixes

 * Don't fetch too big image sizes for thumbnails
 * Prevent the player from crashing when the user quits the watch page
 * Prevent invalid start/end timecode when cutting the video in studio
 * Fix blocklist error when listing many users
 * Fix broken transcoding when remote runners is enabled


## v8.1.3

### IMPORTANT NOTES

 * Follow v8.1.0 IMPORTANT NOTES if you upgrade from PeerTube <= v8.0.2

### SECURITY

 * Updates vulnerable dependencies

### Bug fixes

 * Fix error 500 in home page if there are many channels
 * Prevent 500 error for podcast feed
 * Re-fetch remote videos if the thumbnail if not found
 * Handle non jpg remote thumbnails


## v8.1.2

### IMPORTANT NOTES

 * Follow v8.1.0 IMPORTANT NOTES if you upgrade from PeerTube <= v8.0.2

### Bug fixes

 * Fix broken thumbnails on account page
 * Fix broken initial channel import
 * Fix broken root password generation


## v8.1.1

### IMPORTANT NOTES

 * Follow v8.1.0 IMPORTANT NOTES if you upgrade from PeerTube <= v8.0.2

### Bug fixes

 * Fix bad URL for objects stored in object storage
 * Fix broken actor avatar in "Discover" page


## v8.1.0

### IMPORTANT NOTES

  * You need to manually execute a migration script **after upgrading**, while PeerTube is running and the database migration is complete (`Migrations finished. New migration version schema: 1000` in PeerTube startup logs):
    * Classic installation: `cd /var/www/peertube/peertube-latest && sudo -u peertube NODE_CONFIG_DIR=/var/www/peertube/config NODE_ENV=production node dist/scripts/migrations/peertube-8.1.js`
    * Docker installation: `cd /var/www/peertube-docker && docker compose exec -u peertube peertube node dist/scripts/migrations/peertube-8.1.js`
  * Running [regenerate-thumbnails](https://docs.joinpeertube.org/maintain/tools#regenerate-video-thumbnails) and [prune-storage](https://docs.joinpeertube.org/maintain/tools#prune-filesystem-object-storage) scripts after the upgrade and migration script is highly recommended
  * If you run PostgreSQL or Redis with TLS connection and self signed certificates, you must explicitly set `reject_unauthorized` to `true` or fill `ca`, `cert` and `key` settings in your [production.yaml](https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L84)

### Maintenance

  * Migrate to the `sharp` NodeJS dependency to process images. This is a native dependency that provides prebuilt binaries for most system.
  FreeBSD systems, however, require an additional step after PeerTube dependencies installation:
    * Install `sharp` build dependencies: https://sharp.pixelplumbing.com/install/#building-from-source
    * Run `npm explore sharp -- npm run build` in `peertube-latest` directory
  * Merge the `previews` directory into the `thumbnails` directory. The migration script will automatically move files
    The `previews` directory and configuration are kept for compatibility reasons
  * The `cache` directory is no longer deleted at PeerTube startup, to keep files cached from the previous run

### Configuration

*This section is not exhaustive*

  * **Important** Generate more thumbnail sizes for videos in `thumbnails.sizes`. We recommend admins apply the same settings
  * Update default object storage configuration to use different `prefix` values with the same `bucket_name` for each object type (`web_videos`, `user_exports`, etc.), so it is easier to add more object types in the future
  * Use the `lucide` player theme by default
  * `import.videos.http.force_ipv4` is now `true` by default to reduce rate limiting on some platforms
  * Add *On Primary* color configuration (`theme.customization.on_primary_color`) to choose the foreground color when the background color is *Primary*

### Docker

 * Add `va-driver-all` to the PeerTube Docker image [#7346](https://github.com/Chocobozzz/PeerTube/pull/7346)

### Plugins/Themes/Embed/REST APIs

  * REST API:
    * Deprecate `previewfile` when publishing a video. Use `thumbnailfile` instead
    * Deprecate `thumbnailPath` and `previewPath` `Video` fields. Use the `thumbnails` array instead
    * Deprecate the `thumbnailPath` `VideoPlaylist` field. Use the `thumbnails` array instead
    * Remove unused `fileUrl` from `UserExport` and `VideoSource`
    * Deprecate `/lazy-static/previews/:filename`. Use `/lazy-static/thumbnails/:filename` instead
  * Server plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * Add `filter:feed.videos.list.result` [#7355](https://github.com/Chocobozzz/PeerTube/pull/7355)
    * Replace `torrentPath` with `torrentFilename` and `torrentStream` for remote torrents in `filter:api.download.torrent.allowed.result` context

### Features

  * :tada: Allow uploaders to restrict domains where their video can be embedded :tada:
  * Add an admin config to ensure an optimized podcast audio file is transcoded
  * Support 3.0x playback speed for non-premium users :grin:
  * Optimize transcoding job queue:
    * Do not wait for all transcoding tasks to publish the video
    * Do not wait for all transcoding tasks to move video files in object storage
    * Lower priority on low video resolutions to avoid blocking video publication during bursts of uploads
    * More transcoding job parallelization
  * More reliable channel sync:
    * Reduce youtube-dl calls to reduce rate limiting
    * Handle cases where the video is not available/doesn't exist
    * Handle lives that are still being post-processed
    * Stop sync on get video info failure to retry at the same point next time
  * UX:
    * Support raw hex colors in color picker input [#7337](https://github.com/Chocobozzz/PeerTube/pull/7337)
    * Group notifications by date
    * Display blocked video information on the video manage page
    * Add a loading icon when updating the video
    * Improve the error message when the user password is too long
    * Add `g l` hotkey to go to the login page
    * Add ability to display video language on the `My Videos` page (column is hidden by default)
  * Improve video SEO
  * Support `png` and `webp` video thumbnails
  * Support `svg` logos for admins
  * Better email notification when a subscribed channel published a video [#7395](https://github.com/Chocobozzz/PeerTube/pull/7395)
  * Add compatibility with ActivityPub FEP-1b12 (used by Lemmy, PieFed, Mbin...)
  * Introduce a new cache system for remote thumbnails, storyboards, captions, and actor avatars/banners
  * Support Redis TLS connections [#7404](https://github.com/Chocobozzz/PeerTube/pull/7404)
  * Support PostgreSQL TLS connections [#7366](https://github.com/Chocobozzz/PeerTube/pull/7366)
  * Support path style requests for object storage
  * Improve channel collaboration:
    * An editor can now move a video they can manage to a channel they can manage (owner/editor)
    * An editor can send a *change ownership request* for a video they can manage
    * Editors can add videos to playlists of collaborated channels
    * Add quick actions (*Manage*, *Remove*) to the video dropdown for editors too
  * Performance:
    * Create video file torrents in a worker thread
    * Optimize videos list SQL query with complex sort (trending, hot, etc.)
    * When possible, send raw files directly instead of muxing when downloading a video
  * Improve podcast feed images compatibility with Apple Podcast
  * Add ability to set the default "download enabled" policy in admin configuration

### Bug fixes

  * Fix videos list inconsistencies when going back to that page
  * Do not display an empty details block in embed on error
  * Prevent incomplete segment reads for live streams [#7333](https://github.com/Chocobozzz/PeerTube/pull/7333)
  * Fix video download filename on Safari
  * Fix broken P2P when updating object storage base URL
  * Fix Redis sentinel support [#7365](https://github.com/Chocobozzz/PeerTube/pull/7365)
  * Correctly use header colors defined by the admin
  * Fix broken transcoding on remote runner when split video/audio is enabled
  * Fix server config not refreshing after admin settings save [#7413](https://github.com/Chocobozzz/PeerTube/pull/7413)
  * Prevent exception when the account is not loaded yet in the user moderation dropdown
  * Prevent black borders when embedding a video
  * Fix default scope defined by the admin when browsing videos
  * Force transcoding even if the video state is not compatible
  * Fix broken video studio task when updating video privacy at the same time
  * Reset selected rows when loading data in tables
  * Take into account channel owner video quota when an editor publishes a video to a collaborated channel
  * Fix watching a password protected video as an editor
  * Fix video metadata in `filter:api.video.upload.accept.result` context
  * Correctly take into account the user language filter when browsing videos
  * Fix `.ts` video file upload [#7458](https://github.com/Chocobozzz/PeerTube/pull/7458)
  * Fix `.mkv` video file upload on latest Chrome
  * Fix deleting all instance logo when deleting a specific logo
  * Fix getting unsupported Node.js from PATH with yt-dlp [#7468](https://github.com/Chocobozzz/PeerTube/pull/7468)
  * Inherit border color from primary color
  * Fix PeerTube client that automatically updates interface language to English



## v8.0.2

### IMPORTANT NOTES

 * Follow v8.0.0 IMPORTANT NOTES if you upgrade from PeerTube <= v7.3.0

### Bug fixes

 * Fix PostgreSQL CPU usage and broken PeerTube instance on instances with a many subscriptions or big federation
 * Fix login URL in registration email
 * Remove the trailing comma in the plugins `package.json` files that broke the update/installation process
 * Fix broken channel sync if private privacy is removed by a plugin
 * Fix restoring *My Videos* sort after a search


## v8.0.1

### IMPORTANT NOTES

 * Follow v8.0.0 IMPORTANT NOTES if you upgrade from PeerTube <= v7.3.0

### NGINX

 * Fix HTTP3 compatibility issue in nginx template: https://github.com/Chocobozzz/PeerTube/commit/412df6cb2ca034b06356494719885d63297ebdbc

### Bug fixes

 * Prevent transcription error when the video has been deleted
 * Fix select button style for redundancy
 * Fix invalid form after admin configuration update
 * Fix alert styling in watch page
 * Fix left menu collapse when accessing admin configuration
 * Fix config wizard not applying config
 * Correctly do not open again welcome modal
 * Fix decaching node modules paths of plugins
 * Send 401 HTTP code instead of 404 when fetching the HTML page of a password protected video
 * More precise date interval (*x min ago*, *x months ago*, etc.)
 * Reorder account management dropdown entries
 * Fix youtube playlist detection for channel synchronization
 * Fix filtering on privacy when listing my videos


## v8.0.0

### IMPORTANT NOTES

  * Database migrations of this version can take a long time (up to 30 minutes on an instance with many users/federation actors and a slow database disk)
  * You need to manually execute a migration script **after your upgrade** while PeerTube is running and the database migration is complete (`Migrations finished. New migration version schema: 970` in PeerTube startup logs):
    * Classic installation: `cd /var/www/peertube/peertube-latest && sudo -u peertube NODE_CONFIG_DIR=/var/www/peertube/config NODE_ENV=production node dist/scripts/migrations/peertube-8.0.js`
    * Docker installation: `cd /var/www/peertube-docker && docker compose exec -u peertube peertube node dist/scripts/migrations/peertube-8.0.js`
  * `yarn` NodeJS packages manager has been removed in favor of `pnpm`. Follow the [dependencies guide](https://docs.joinpeertube.org/support/doc/dependencies) to install `pnpm` on your system **before the upgrade**
  * Ensure `storage.uploads` directory is set in your [production.yaml](https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L139)
  * Supported NodeJS versions are `>= 20.19 and < 21` or `>= 22.12 and <23`
  * For Docker users, please read the Docker section below

### Configuration

  * Remove `http_server` unused section from `.yaml` configuration files
  * Introduce `views.videos.local.max_age` configuration to cleanup old views from local videos
  * Add more STUN Servers to `webrtc.stun_servers` to improve P2P robustness
  * Add ability to increase video transcription timeout in `video_transcription.timeout`
  * Add `client.new_features_info` configuration to disable popups explaining new features to users
  * Add `user.password_constraints.min_length` config to specify user password minimum length [#6945](https://github.com/Chocobozzz/PeerTube/pull/6945)

### Docker

  * PeerTube Dockerfile is now based on Debian Trixie. `chocobozzz/peertube:production` can be used instead of `chocobozzz/peertube:production-trixie` (Debian suffix version is deprecated)
  * PostgreSQL version has been upgraded in [Docker Compose](https://github.com/Chocobozzz/PeerTube/blob/develop/support/docker/production/docker-compose.yml). Please follow [this guide](https://docs.joinpeertube.org/install/docker#upgrade-postgresql-container) if you want to upgrade PostgreSQL in your Docker Compose
  * Redis version has been upgraded in [Docker Compose](https://github.com/Chocobozzz/PeerTube/blob/develop/support/docker/production/docker-compose.yml). No maintenance task is required if you upgrade Redis in your Docker Compose

### Plugins/Themes/Embed/REST APIs

  * REST API:
    * Remove deprecated `filename` field from `VideoSource` object
    * Remove deprecated `commentsEnabled` field from `Video` object
    * Remove deprecated `redundancies.files`field from `VideoRedundancy` object
    * Deprecate `captionPath` field from `VideoCaption` object. Use `fileUrl` instead
    * Deprecate `storyboardPath` from `Storyboard` object. Use `fileUrl` instead
    * Deprecate `path` from `ActorImage` object (avatars, banners). Use `fileUrl` instead
    * The HTTP response code for password-protected videos can be either 401 or 403, depending on the request headers
  * Theme:
    * Rename `--input-placeholder` CSS variables into `--input-placeholder-color`
    * Introduce `--input-placeholder-font-size` CSS variable

### Features

  * :tada: Add channel collaboration :tada:
    * Channel owners can invite users of their instance to become editors of their channel
    * Editors can accept or reject the invitation
    * Editors can manage videos, playlists & comments of the channel
    * An *Activity* page has been added to list actions performed within a channel
  * :tada: Video player redesign :tada:
    * Introduce a new clean and modern theme named **Lucide**
    * Original theme is still used by default, and has been renamed to **Galaxy**
    * The player theme can be changed by the admin for the entire instance or by the channel for all its videos. It can also be changed for individual videos.
    * Use vertical audio volume control for **Galaxy** player theme
  * Improve video imports UX
    * Introduce an *Import failed* state to clearly identify failed imports
    * Display import state in video manage page and watch page
    * Add ability to retry video imports
    * Channel synchronization automatically retry failed imports
  * Redesign notifications popup and page
  * Replace `yarn` package manager by `pnpm` to provide faster PeerTube installation/upgrade and faster plugin installation/upgrade
  * Add admin options to customize default *Browse videos* behaviour [#7193](https://github.com/Chocobozzz/PeerTube/pull/7193)
  * Add ability to handle storyboard generation job by runners [#7191](https://github.com/Chocobozzz/PeerTube/pull/7191)
  * Add *Resend verification email* button to admin users list [#7272](https://github.com/Chocobozzz/PeerTube/pull/7272)
  * Improve video manage and admin config forms accessibility
  * Add ability to insert a new playlist at first position in the channel
  * Add ability to copy codecs, if possible, for HLS transcoding
  * Also search by account name when searching for channels
  * Faster start time seek on HLS videos

### Bug fixes

  * Fix avatar max size information
  * Fix scroll issue when navigating from homepage
  * Fix viewers stats date filter label after a reset
  * Fix select languages component label
  * Correctly load user video language settings in video filters
  * Accept non-HTTPS URLs for the search index
  * Fix admin abuse URL in emails
  * Show videos to owners even if they are muted on the instance
  * Correctly sort scheduled videos when listing my videos
  * Fix account mention redirection
  * Display all countries/regions labels in viewer stats graph
  * Keep videos order after user import
  * Fix HTML headings hierarchy to improve SEO
  * Users logged-in by an external auth plugin can choose to display their email publicly (required by Apple for the podcast feed)
  * Fix podcast feed video bitrate attribute that can be refused by some podcast applications
  * Fix video quota information estimation
  * Translate RSS feeds title
  * Fix transcription CORS issue if the caption file is stored externally
  * Do no uppercase video tags
  * Fix resetting instance categories/languages
  * Fix black screen when updating web video resolution in player
  * Fix displaying more than 100 live sessions
  * Reload page after login to respect user lang
  * Do not run storyboard/transcription jobs without the appropriate stream


## v7.3.0

### IMPORTANT NOTES

  * Minimum supported NodeJS version is `20.19`

### NGINX

 * Disable request buffering on upload endpoints to fix HTTP request timeouts: https://github.com/Chocobozzz/PeerTube/commit/d1a35e8421195088e2754b787c4af1e765b9eaa9

### Plugins/Themes/Embed API

  * **Breaking change** Plugin and themes must use `:root` CSS selector instead of `body` to inject CSS variables
  * Add server API (https://docs.joinpeertube.org/api/plugins):
    * Support `externalRedirectUri` for `registerExternalAuth` so PeerTube redirects users on another URL set by the plugin
    * If your plugin uses `filter:email.template-path.result` server hook: emails now use Handlebars template engine instead of Pug template engine

### Features

  * :tada: Emails can now be translated :tada: Check the [translation documentation](https://docs.joinpeertube.org/support/doc/translation) to help us translate emails in your language!
  * :tada: Introduce a web configuration wizard to help administrators to configure their instance automatically :tada:
    * The wizard appears once the administrators have logged in following the installation of the PeerTube instance
    * Admins can also run the wizard via a button in the web admin config
    * The main instance information (e.g. name, short description, logo, primary colour) can be entered using the wizard.
    * It also helps the admin to apply a configuration depending on the instance type (community-based, institutional, private)
  * :tada: Redesign the admin config to use a lateral menu for navigating between subsections :tada:
    * Add a new *Customization* page to easily change the main colors and shape of the client interface
    * Add a new *Logo* page where admins can upload logos/favicon and social media images for their instances
    * Add an option to set the default licence, privacy and comments policy when publishing videos
    * The email prefix and body can now be changed in the web admin config. These configurations also support the `{{instanceName}}` template variable, which is replaced by the instance name
  * Improve admin federation control:
    * Add the ability for admins to completely disable remote subscriptions to local channels
    * Admins can also set up automatic rejection of video comments from remote instances
  * Add 2FA column information in admin users overview table
  * Display remote runner version in admin
  * Add ability for users to set the planned date of a live. These lives are displayed when browsing videos [#7144](https://github.com/Chocobozzz/PeerTube/pull/7144)
  * Improve data tables UX/UI
  * Improve account/channel playlists management:
    * Use a data table to manage account and channel playlists
    * Allow to manually set the order of the public playlists displayed in a channel
  * Improve sensitive content warning in embed player
  * Improve audio transcoding quality, especially with FLAC input
  * Support Creole French languages in video language metadata
  * Add ability for users to list and revoke token sessions
  * Support *Free of known copyright restrictions* and *Copyrighted - All Rights Reserved* video licence metadata
  * Play/pause the video player using `k` key

### Bug fixes

  * Fix ActivityPub audience for unlisted videos
  * Use an array of URL in `attributedTo` ActivityPub field
  * Prefer `og:image` instead of `og:image:url`
  * Better thumbnail blur for sensitive content [#7105](https://github.com/Chocobozzz/PeerTube/pull/7105)
  * Prefer `allow="fullscreen"` for video embed `iframe` [#7043](https://github.com/Chocobozzz/PeerTube/pull/7043)
  * Respect the sensitive content policy, even for videos owned by the user
  * Fix the issue of the scroll position not being restored when pages load slowly [#7143](https://github.com/Chocobozzz/PeerTube/pull/7143)
  * Fix remote actor follow counter after a local subscription
  * Fix reloading videos in *Browser videos* when the link only changes query parameters
  * Add stall job check for remote studio and transcription runner jobs
  * Prevent metric warning for redundancy gauge
  * Fix disabling *Wait transcoding* checkbox
  * Correctly import new elements of a playlist in channel synchronization
  * Fix overflow in discover page
  * Fix restoring scroll position when going back in the web browser on the homepage set by the admin
  * Fill video support on channel sync
  * Respect instance default privacy setting when publishing imports and lives
  * Remove useless help for live transcoding
  * Fix RTL margins on some components


## v7.2.3

### SECURITY

 * Upgrade `multer` dependency to prevent Denial of Service with a malformed request

### Bug fixes

 * Fix channel synchronization that duplicates video imports


## v7.2.2

### SECURITY

 * Prevent ReDOS from `useragent` package by removing deprecated Do Not Track feature. Thanks to Patrick Bohn Matthiesen and [Leonora](https://github.com/herover) from IT University of Copenhagen for reporting this vulnerability!

### Bug fixes

 * Correctly display bulk actions button in "My videos"
 * Keep playlist name original casing in "My videos"
 * Fix PIP button z-index on Firefox
 * More robust S3 upload and ACL error handler
 * Fix broken video state on S3 move failure
 * Reset filters when loading query params in "Browse videos"
 * Fix upload tab title when the file is uploaded
 * Fix follow card overflow in about page
 * Convert to full UUID request param `id` in `filter:html.embed.video.allowed.result` and `filter:html.embed.video-playlist.allowed.result` plugin hooks
 * Fix HLS playback issue on Chrome 138
 * Fix selecting frame on Safari
 * Fix input search with multiple prefix tokens
 * Fix channel sync duplicate after video deletion
 * Fix caption raw edition when editing segment
 * Fix accessibility issues:
   * Fix embed title/avatar accessibility
   * Add player P2P up/down info aria label
   * Support escape key in the player settings menu
   * Support arrow left/right navigation in the settings menu
   * Fix entry focus when navigating in the settings menu
   * Add aria controls attribute to settings button
   * Thanks to [Woebin](https://github.com/Woebin) from [Access Lab](https://axesslab.com/) and [HowlRound Theatre Commons](https://howlround.com/) for conducting the player accessibility audit!


## v7.2.1

### Bug fixes

 * Fix federation of sensitive videos with previous PeerTube versions
 * Do not uppercase video tags to prevent accessibility issues
 * Fix support field not automatically filled from channel data when publishing a video
 * Fix "Add new playlist" broken style
 * Fix browse videos page title on web browser "History Back"
 * Fix parent menu highlighting in *About Platform* pages
 * Don't display description/terms titles if these blocks are empty
 * Correctly load count and rows per page when listing *My videos*


## v7.2.0

### IMPORTANT NOTES

 * **Important** You need to manually execute a migration script after your upgrade while PeerTube is running and the database migration is complete (`Migrations finished. New migration version schema: xxx` in PeerTube startup logs):
   * Classic installation: `cd /var/www/peertube/peertube-latest && sudo -u peertube NODE_CONFIG_DIR=/var/www/peertube/config NODE_ENV=production node dist/scripts/migrations/peertube-7.2.js`
   * Docker installation: `cd /var/www/peertube-docker && docker compose exec -u peertube peertube node dist/scripts/migrations/peertube-7.2.js`

### SECURITY

 * If you installed PeerTube using the [official documentation](https://docs.joinpeertube.org/install/any-os#installation), we highly recommend setting the default user shell to `nologin`. For example on GNU/Linux: `chsh -s /usr/sbin/nologin peertube`
 * If you installed PeerTube runners using the [official Systemd service documentation](https://docs.joinpeertube.org/maintain/tools#as-a-systemd-service), we highly recommend setting the default user shell to `nologin`. For example on GNU/Linux: `chsh -s /usr/sbin/nologin prunner`

### Configuration

  * Prefer to not store lives in object storage by default: `object_storage.streaming_playlists.store_live_streams` is now `false` in the config template
  * Use `hot` trending algorithm by default: `trending.videos.default` is now `hot` in the config template
  * Add global rate limit to video download that can be changed by `download_generate_video.max_parallel_downloads`

### Docker

  * Add missing docker env options to configure live settings [#6948](https://github.com/Chocobozzz/PeerTube/pull/6948)
  * Expose NGINX logs folder in `docker-compose.yml` [#6963](https://github.com/Chocobozzz/PeerTube/pull/6963)
  * Add exec to NGINX process to ensure is PID 1 and then ensure a graceful shutdown[#7041](https://github.com/Chocobozzz/PeerTube/pull/7041)

### NGINX

 * Fix max body size inconsistency with PeerTube backend: https://github.com/Chocobozzz/PeerTube/commit/a2812e40d90619528a6b2a4c491640a9737f8f3c

### Plugins/Themes/Embed API

  * **Breaking change** Theme CSS must include `--is-dark: 0` or `--is-dark: 1` CSS variable for the `body` so PeerTube understands if it's a dark or a light theme
  * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:email.subject.result` & `filter:email.template-path.result` [#6876](https://github.com/Chocobozzz/PeerTube/pull/6876)

### Features

  * :tada: Redesign *Manage my videos* page :tada:
    * Redesign the page to list more videos for a clearer overview
    * Add sort, pagination and column display settings
    * Add channel buttons to quickly filter videos
    * Improve video search & filters
    * Add ability to display video comments count [#6635](https://github.com/Chocobozzz/PeerTube/pull/6635)
  * :tada: Redesign video management/publication pages :tada:
    * Migrate the video update page to a *Manage video* tool, that includes *Studio* and *Stats* features
    * Video publication privacy choice is moved in the second step
    * Use a lateral menu to navigate between *Manage video* pages
    * Add information related to the video state (transcoding, etc.) and clearly display unavailable features
    * Add user agent stats to video stats [#6871](https://github.com/Chocobozzz/PeerTube/pull/6871)
    * Support drag-and-drop to replace the video file [#6970](https://github.com/Chocobozzz/PeerTube/pull/6970)
  * :tada: Improve NSFW/sensitive content system :tada:
    * Support content warning so video authors can describe why the video is considered sensitive
    * Change the *Blur* sensitive content policy for viewers where the miniature name is not blurred anymore
    * Add an additional *Warn* sensitive content policy for viewers where the thumbnail is not blurred
    * *Blur* and *Warn* policies add a *Sensitive* icon below the thumbnail. A warning is also displayed in the player
    * The player embed now displays the sensitive content warning
    * Add ability to set predefined sensitive flags to videos so video authors help to identify specific sensitive content
    * If enabled by administrators, users can override their default sensitive content policy for specific flags.
    For example, they can hide all sensitive content but display with a warning content flagged as *Violent* by video authors
    * Add sensitive content filter in admin videos overview
  * Allow users to resend the email verification link when changing their current email
  * Inject subtitle links in HLS playlists so it's easier for external video players that use the `master.m3u8` playlist to display subtitles
  * Disable log coloration when TTY does not support it [#6988](https://github.com/Chocobozzz/PeerTube/pull/6988)
  * Support more embed parameters in custom markup (`<peertube-video-embed>` and `<peertube-playlist-embed>`) [#6989](https://github.com/Chocobozzz/PeerTube/pull/6989)

### Bug fixes

  * More robust theme CSS variables injection
  * Fix podcast feed URL in subscribe button
  * Fix podcast feed download extension when the file is a video
  * Fix broken downloaded audio file
  * Fix crash on download stream error
  * Fix local posts counter in NodeInfo
  * Run transcription after file replacement
  * Better video chapters parsing from the description
  * Correctly handle `generateTranscription` body param on upload/import
  * Fix federation compatibility with GoToSocial
  * Fix PeerTube account client redirection
  * Prevent plugins to log exceptions
  * Fix broken replay on live privacy change
  * Fix iOS/Android deep link with URL that contains query params in watch page
  * Fix ownership changes count
  * Always specify object storage content type
  * Fix broken live title in Chinese
  * Fix theme crash in embed
  * Fix broken video state on move on object storage failure
  * Fix CORS issue with object storage providers
  * Correctly display images in support modal


## v7.1.1

### SECURITY

This release fixes important vulnerabilities discovered by Ori Hollander of the JFrog Vulnerability Research team. Many thanks to them!

  * Fix DoS and blind SSRF on ActivityPub playlist creation [CVE-2025-32948](https://research.jfrog.com/vulnerabilities/peertube-activitypub-playlist-creation-blind-ssrf-dos/)
  * Prevent infinite loop DoS when crawling ActivityPub data [CVE-2025-32947](https://research.jfrog.com/vulnerabilities/peertube-activitypub-crawl-dos/)
  * Prevent an attacker from adding playlists to a another user's channel using the ActivityPub [CVE-2025-32946](https://research.jfrog.com/vulnerabilities/peertube-arbitrary-playlist-creation-activitypub/)
  * Prevent an attacker from adding playlists to a another user's channel using the REST API [CVE-2025-32945](https://research.jfrog.com/vulnerabilities/peertube-arbitrary-playlist-creation-rest/)
  * Add protection against [ZIP bomb](https://en.wikipedia.org/wiki/Zip_bomb) on user import [CVE-2025-32949](https://research.jfrog.com/vulnerabilities/peertube-archive-resource-exhaustion/)
  * Prevent crash on user import with a ZIP containg an illegal filename [CVE-2025-32944](https://research.jfrog.com/vulnerabilities/peertube-archive-persistent-dos/)
  * Do not leak private HLS playlists (`.m3u8` files) [CVE-2025-32943](https://research.jfrog.com/vulnerabilities/peertube-hls-path-traversal/)

### Bug fixes

  * Fix playlist page margins
  * Fix danger button border
  * Fix unsubscribe button label for channels
  * Fix remote subscribe on iOS
  * Add Podcast feed to subscribe button
  * Always display technical information tab in *About* page
  * Fix menu button auto font-size to prevent overflow in some locales
  * Correctly inject multiple `rel="me"` links with supported markdown fields
  * Fix adding studio watermark with audio/video split HLS file
  * Reset video state on studio failure
  * Fix updating a user in administration
  * Fix error when getting a S3 object with some S3 providers
  * Specify charset when uploading caption files in S3
  * Fix theme color parsing with some web browsers
  * Improve channel description in custom markup miniature
  * Ensure ffmpeg process is killed if download is aborted
  * Correctly reload playlist on playlist change in watch page
  * Use `indexifembedded` in embeds instead of `noindex`
  * Fix extra space on links of remote comments
  * Don't convert webp images to jpeg


## v7.1.0

### IMPORTANT NOTES

 * Remove NodeJS 18 support. Please upgrade to NodeJS 20 (>= 20.9) before upgrading PeerTube
 * Due to a bug in the remote video thumbnail update, we recommend running the [prune storage](https://docs.joinpeertube.org/maintain/tools#prune-filesystem-object-storage) script to clean up the filesystem
 * Let's encrypt is removing [OCSP support in 2025](https://letsencrypt.org/2024/12/05/ending-ocsp/), so remove SSL stapling from your nginx configuration: https://github.com/Chocobozzz/PeerTube/commit/0abaaa8ccbce19deb6fcd09c8bf00d4cf4248505
 * Safari desktop versions < 14 are not supported anymore
 * If you are using object storage, you will need to create the captions bucket or configure PeerTube to use an existing one [in the configuration file](https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L262) or using environment variables if you use Docker (`PEERTUBE_OBJECT_STORAGE_CAPTIONS_BUCKET_NAME`, `PEERTUBE_OBJECT_STORAGE_CAPTIONS_PREFIX`, `PEERTUBE_OBJECT_STORAGE_CAPTIONS_BASE_URL`)

### Plugins/Themes/Embed API

  * Add server plugin hooks:
    * `filter:oauth.password-grant.get-user.params` [#6752](https://github.com/Chocobozzz/PeerTube/pull/6752)
    * `filter:api.email-verification.ask-send-verify-email.body` [#6752](https://github.com/Chocobozzz/PeerTube/pull/6752)
    * `filter:api.users.ask-reset-password.body` [#6752](https://github.com/Chocobozzz/PeerTube/pull/6752)
  * Call `action:api.user.deleted` server hook when users delete their own account [#6860](https://github.com/Chocobozzz/PeerTube/pull/6860)
  * Add client plugin support for external links in the left menu [#6784](https://github.com/Chocobozzz/PeerTube/pull/6784)
  * Add new client scopes: `admin-users`, `admin-comments` and `moderation` [#6692](https://github.com/Chocobozzz/PeerTube/pull/6692)
  * Add client plugin hooks [#6692](https://github.com/Chocobozzz/PeerTube/pull/6692):
    * `filter:internal.player.p2p-media-loader.options.result`
    * `filter:admin-users-list.bulk-actions.create.result`
    * `filter:admin-video-comments-list.actions.create.result`
    * `filter:admin-video-comments-list.bulk-actions.create.result`
    * `filter:user-moderation.actions.create.result`
    * `filter:admin-abuse-list.actions.create.result`
  * Introduce a new client API to run actions (reload the user table, reload video comments, etc.): https://docs.joinpeertube.org/contribute/plugins#run-actions

### Docker

 * Add the ability to specify peertube UID and GID via environment variables [#6809](https://github.com/Chocobozzz/PeerTube/pull/6809)
 * Fix RTMPS port non exposed by the Docker container

### NGINX

 * Remove SSL stapling: https://github.com/Chocobozzz/PeerTube/commit/0abaaa8ccbce19deb6fcd09c8bf00d4cf4248505
 * Support RSS feed gzip compression: https://github.com/Chocobozzz/PeerTube/commit/70dae47f08547f2749afb9ee9dfa805b8a94b028

### Maintenance

 * Remove WebTorrent redundancy support (HLS redundancy is still supported). It hasn't been used in the player for several major versions, so there's no point in continuing to store these video files
 * Upgrade [p2p-media-loader](https://github.com/novage/p2p-media-loader) to v2
 * Reduce logging on object storage request error
 * Introduce `npm run install-node-dependencies` to install PeerTube `yarn` dependencies, so we can easily migrate from `yarn` in the future
 * Increase image max upload size from 4MB to 8MB

### Configuration

 * Add SepiaSearch URL as default search index. Global search is still disabled by default

### Features

 * :tada: Redesign *About Platform*, *About PeerTube* and *About Network* pages :tada:
 * Highlight author host in video miniature using a new dropdown component that explains where the content is coming from
 * Add ability to put video captions in object storage. Use the [CLI](https://docs.joinpeertube.org/maintain/tools#move-video-files-from-filesystem-to-object-storage) after the upgrade to move existing captions to object storage
 * Add ability for [Mastodon to verify](https://joinmastodon.org/verification) PeerTube links
 * Enable viewer protocol V2 for better [concurrent viewer scalability](https://joinpeertube.org/news/stress-test-2023)
 * Add ability for admins to set the default player auto play behaviour [#6167](https://github.com/Chocobozzz/PeerTube/pull/6788)
 * Improve notification label when a subscription is live streaming
 * Add *Open in mobile app* button when opening the website using a mobile device (can be disabled in the configuration)
 * Login, email verification and password reset use a case-insensitive email if they can [#6648](https://github.com/Chocobozzz/PeerTube/pull/6648)
 * REST API:
   * Add `host` filter to list videos endpoints
   * Add `channelUpdatedAt` sort option to list subscriptions endpoint
   * Add `playlistUrl` metadata to HLS video file JSON representation
   * Add `typeOneOf` filter to list notifications endpoint
 * Support `host` filter attribute to `<peertube-videos-list>` custom markup element
 * Prefer short UUID for embed URLs
 * Add RSS feed discovery in HTML head tag
 * Improve channel podcast feed:
   * Add missing tags so it's now possible to submit the feed to Apple Podcast
   * Use the audio file as default enclosure if possible
   * Use the download video file link to generate files that can be easily played by podcast applications
 * Add video public link to ActivityPub representation to fix federation discoverability issue with short video URL (Akkoma, Sharkey, etc.)
 * Increase search bar width on big screens
 * Add `ugc` to `<a>` `rel` attribute to HTML generated by users
 * Allow simple HTML format in transcription widget

### Bug fixes

 * Fix chapter marker click precision on long videos
 * Fix HTTP signature key ID
 * Fix auto block list link in notification email
 * Add missing localization for admin plugin menu entries
 * Fix running transcoding on videos that only contain an audio resolution
 * Fix theme colors in embed and chapter markers visibility
 * Correctly delete remote thumbnails/previews on update
 * Don't mark video as transcoded before the audio is available
 * Fix adding an intro/outro on videos with split HLS streams
 * Various UI inconsistencies/new theme/contrast fixes
 * Fix live ending when using remote runners
 * Fix selecting an entry in a select box after a search
 * More robust live handler on invalid ffprobe
 * Respect original frame rate of input file, as stated in max FPS configuration documentation
 * Don't crash on GeoIP download problem
 * Fix desynchronized audio/video on live replay
 * Fix player portrait mode
 * Fix instance name link width in header
 * Fix modal text align on mobile
 * Fix select and tags height consistency
 * Fix notification loading icon
 * Fix channel lazy loading in search results
 * Fix stuck S3 client
 * Correctly decrease transcription job
 * Fix header logo link hit box [#6914](https://github.com/Chocobozzz/PeerTube/pull/6914)


## v7.0.1

### Features

 * Update translations

### Bug fixes

 * Fix banner/avatar edit buttons
 * Fix banner margin in channels page
 * Textarea font size consistency
 * Fix subscribe button radius
 * Fix channel avatar info username
 * Fix maximized markdown textarea
 * Remove confusing channel message in *My playlists* pages
 * Fix broken infinite scroll when deleting items (Videos, Channels...)
 * Fix broadcast message overflow
 * Fix adding videos in playlist from discover page
 * Fix my videos edit/delete buttons display
 * Fix header components overflow in admin log page


## v7.0.0

### IMPORTANT NOTES

 * **Classic install only** (for Docker admins see [v6.3 IMPORTANT NOTES](https://github.com/Chocobozzz/PeerTube/releases/tag/v6.3.0)) Ensure you have `storage.original_video_files` set in your configuration file: https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L159.
 If you did not configure this key but have already enabled "Keep a version of the input file" configuration, original files may have been saved in `versions/peertube-v6.x.x/storage/original-video-files/` directories. If this is the case, you must move these files in the new directory location specified by your `storage.original_video_files` configuration
 * Safari desktop versions < 13 are not supported anymore
 * iOS versions < 14.5 are not supported anymore
 * PeerTube instance requires python >= 3.8 for transcription

### Docker

 * Fix private IPv6 subnet (we used a subnet reserved for examples)

### Plugins/Themes/Embed API

 * Remove client plugin hooks: `filter:api.recently-added-videos.videos.list.{params,result}`, `filter:api.local-videos.videos.list.{params,result}`, `filter:api.trending-videos.videos.list.{params,result}` `filter:api.trending-videos.videos.list.result` in favour of `filter:api.browse-videos.videos.list.{params,result}`
 * Header logo doesn't have the `.icon` class anymore (it still has the `icon-logo` class)
 * All CSS variables have been replaced so it's easier to theme PeerTube:
   * PeerTube generates a color palette based on a few main colors (`primary`, `fg`, `bg`, `bg-secondary`...): https://github.com/Chocobozzz/PeerTube/blob/develop/client/src/sass/application.scss#L27
   * Some new variables fallback to old variables to limit theme breaks

### Admin config (non-exhaustive)

 * Ensure `instance.default_client_route` (in web admin -> `Configuration` -> `Basic` -> `Landing page`) has a correct path: `/videos/trending`, `/videos/local` and `/videos/recently-added` have been removed in favour of `/videos/browse`
 * Add ability to configure STUN servers IPs: `webrtc.stun_servers`
 * Remove `client.videos.miniature.display_author_avatar` config: author avatars are now always displayed

### Features

 * :tada: Global client redesign :tada:
    * Introduce a new *Light/Beige* theme that replaces the current one (black/orange)
    * Add a *Dark/Brown* theme directly in PeerTube core
    * Split *My library* pages into:
      * *Video Space* pages (that contains account channels, videos...)
      * *My library* pages (that contains account playlists, subscriptions...)
    * Split *Administration* pages into:
      * *Overview* pages (to list instance users, videos...)
      * *Moderation* pages (to list abuses, blocks, registrations...)
      * *Settings* pages (instance configuration, list runners...)
    * Reorganize the header and the left menu:
      * Account settings and notifications are now in the header
      * Add instance name and description in the left menu for anonymous users
    * Merge *Recently Added* and *Trending* and *Local videos* videos pages into a *Browse videos* page that includes quick filters
    * Improve *Discover videos* page UX
    * Redesign the left menu, the horizontal menus, form controls, buttons and video filters panel
    * Replace/remove/add some icons
 * :tada: Introduce a modal to easily add/edit/remove subtitle segments :tada:
 * Improve accessibility:
   * Fix contrast issues
   * Add missing labels
   * Fix progress bar, custom select components, tag input components, notification component accessibility
   * Add underlining to links
   * Add "skip menu" links
   * Improve keyboard navigation
   * Fix various screen readers issues
 * Add Slovakian language support to the client
 * SEO:
   * Add instance avatar to OpenGraph tags
   * Hide empty accounts/channels from sitemap [#6633](https://github.com/Chocobozzz/PeerTube/pull/6633)
   * Inject additional video tags to sitemap [#6633](https://github.com/Chocobozzz/PeerTube/pull/6633)
 * Various UX improvements:
   * Improve player control bar responsive
   * Add refresh button to following list
   * Clearer signup limit label
   * Add `0.25` playback rate in player

### Bug fixes

 * Fix *My channel* search
 * Fix channel sync edition/listing
 * Fix adding video tags on Android
 * Fix fetching client comment URL using ActivityPub resolver (Mastodon search bar...)
 * Fix crash when logging SQL requests and enabled prettify option
 * Correctly delete web videos with hls without audio
 * Fix auto blacklisting unlisted videos
 * Fix *ERR_BUFFER_OUT_OF_BOUNDS* error on some node version
 * Add ability to set max channel sync in admin config
 * Allow plugins to pass client params when listing videos (`filter:api.browse-videos.videos.list.params` hook)
 * Respect user export expiration admin configuration
 * Fix studio edition on an audio only file
 * Fix embed crash on telegram web browser


## v6.3.3

### Bug fixes

 * Fix broken thumbnails on live replay
 * Fix detecting portrait rotation of some video
 * Don't allow to select a frame from a live to set the thumbnail
 * Fix lost video stream with specific transcoding settings and video input
 * Fix creating playlist without thumbnail when using the REST API
 * Fix `.mov` video upload on some Windows versions
 * Fix `video-plugin-metadata.result` client plugin hook


## v6.3.2

### Bug fixes

 * Fix 403 error when downloading private/internal video
 * Don't crash video federation and live replay generation on missing thumbnail/preview
 * Fix advanced search input with multiple automatic search tokens
 * Fix player "Copy URL" when the video is fullscreen
 * Fix account videos search
 * Add missing max transcoding fps config in admin
 * Don't add mobile buttons if the player controls are disabled


## v6.3.1

### IMPORTANT NOTES

  * If you upgrade from PeerTube **< v6.3.0**, please follow v6.3.0 IMPORTANT NOTES

### Bug fixes

  * Fix player settings button on mobile
  * Fix removed audio when splitting audio and video streams on existing videos when running HLS transcoding


## v6.3.0

### IMPORTANT NOTES

 * **Important** You need to manually execute a migration script after your upgrade while PeerTube is running and the database migration is complete (`Migrations finished. New migration version schema: 865` in PeerTube startup logs, this migration script may take a while).
 The purpose of this migration is to update video files metadata in the database.
 This migration can take a long time if you have many federated/local videos, but is designed to be safe to run multiple times:
   * Classic installation: `cd /var/www/peertube/peertube-latest && sudo -u peertube NODE_CONFIG_DIR=/var/www/peertube/config NODE_ENV=production node dist/scripts/migrations/peertube-6.3.js`
   * Docker installation: `cd /var/www/peertube-docker && docker compose exec -u peertube peertube node dist/scripts/migrations/peertube-6.3.js`
 * **Important for Docker admins** If you enabled the "Keep a version of the input file" configuration, files may have been stored in the container instead of the host volume. To prevent data loss, you must **copy** the files on the host before upgrading using `docker compose cp peertube:/app/storage/original-video-files docker-volume/data`

### Docker

  * Fix IPV6 configuration. You must update your [`docker-compose.yml` file](https://github.com/Chocobozzz/PeerTube/commit/ccfd57e349c8bed557d6a60007f92f45d40879e3):
    * Remove `version:` line
    * Add `ipv6_address` to `peertube.networks.default` key
    * Update `network` top level key content

### Maintenance

  * Reduce error and warning logs generated by clients and the federation
  * Introduce `peertube_playback_buffer_stalled_count_total` OpenTelemetry playback metric
  * Removed `access_log: off` for static video requests in the nginx configuration template, now the player doesn't use WebTorrent anymore (which was doing a large amount of small HTTP requests)
  * PeerTube introduces a new download API endpoint that remuxes the videos on the fly to merge video and audio streams. A custom rate limit can be configured in the YAML configuration

### Plugins/Themes/Embed API

  * Reduce `@peertube/peertube-types` package size

### Features

  * :tada: Separate HLS audio and video streams :tada:
    * Can be enabled for VODs in the admin configuration for new videos
    * Automatically enabled for lives
    * If enabled, an "Audio only" resolution is available in the HLS player
    * The live can ingest and output an "Audio only" stream
    * Reduce video disk space used since we only store one version of the audio stream
    * The download modal has a new panel so users can easily select the resolution they want to download
  * :tada: Introduce a transcription widget :tada:
    * Users can open the transcription widget that appears next to the player
    * The transcription is in sync with the video
    * Users can search the transcript and click on a specific segment to automatically jump the video to the appropriate timecode
  * UI/UX:
    * More visible chapter markers in player control bar
    * Add a button to copy server logs in admin
    * Smoother live autoplay: only the player is reloaded
    * Improve channel and account page tab title
    * Better resolution label for custom video aspect. For example with a `1920x816` video, we now display `1080p` instead of `816p`
  * Support max FPS configuration: the admin can allow videos with more than 60FPS, which is the current default limit
  * Max resolution file preserves input FPS even if < 720p, allowing users to upload and broadcast a 480p resolution at 60FPS
  * Add ability for admins to set multiple proxies for youtube-dl that PeerTube will randomly select
  * Support youtube-dl executable (for example *Linux standalone x64 binary* that includes additional features like [impersonation](https://github.com/yt-dlp/yt-dlp/?tab=readme-ov-file#impersonation))
  * Add a cover to the file if the user only downloads the audio version of the video
  * Forward watch page `start` query param to the OEmbed service so that the embed starts at the correct time
  * Notify local users on when an *Internal* video is published
  * Add ability for admins to disable federation (disabling ActivityPub endpoints)
  * Improve local video search relevance

### Bug fixes

  * Fix broken object storage playlist on file removal
  * Set live tags to replays
  * Fix hidden delete button for original file in videos admin overview
  * Don't crash the embed on player error
  * Prevent embed poster flickering
  * Fix left menu block title ellipsis
  * Fix channel name overflow in *My Videos" page
  * Fix player infinite buffering issues on fast live re-stream
  * Don't display orange resume bar on live miniatures
  * Fix video file object storage detection in admin videos overview
  * Support ActivityPub remote actors with array `url` field
  * Fix resetting duration filter in search page
  * Use first step *Public* privacy when publishing lives without having validated the second step
  * Fix studio page responsive
  * Add CORS to oEmbed API
  * Fix storyboard display at the end of the video
  * Correctly cleanup permanent live empty directories
  * Fix duplicated resolutions when capping fps
  * Don't resize remote actor images with unknown size
  * More robust caption update concurrency


## v6.2.1

### Maintenance

 * Add ability for users to see the error details when the embed player crashed with the message "The player is not compatible with your web browser. Please try latest Firefox version." The web browser also sends a client error log to the server


### Bug fixes

 * Fix stuck runner jobs due to DB concurrency issue
 * Respect OS orientation settings in PWA
 * Fix "No results" not displayed on no video results
 * Do not display "Download" option on lives
 * Fix invalid current password error when updating user password
 * Fix slow hotkeys detection
 * Fix hidden runner jobs tab when remote runner is only enabled for transcription
 * Fix broken HLS P2P by correctly updating HLS infohash on privacy update
 * Fix videos filters pastille labels for categories and languages
 * Fix broken youtube-dl import for videos with too long chapter titles
 * Display emojis in description preview in video edition form
 * Avoid node-datachannel native dependency that prevents some OS to install PeerTube dependencies



## v6.2.0

### IMPORTANT NOTES

  * Added `pip3` as required [PeerTube dependency](https://docs.joinpeertube.org/support/doc/dependencies) to support automatic transcription. You must install it on your system

### Maintenance

  * Check for latest plugin versions every 4 hours (instead of 12 hours). We recommend admins to update their current configuration to apply this change for faster plugin new version notifications
  * Add a configuration to configure video thumbnail/preview sizes [#6423](https://github.com/Chocobozzz/PeerTube/pull/6423)
  * Support for removing non-existent objects from object storage in [prune-storage script](https://docs.joinpeertube.org/maintain/tools)
  * Support for moving original video files to object storage/filesystem in [create-move-video-storage-job script](https://docs.joinpeertube.org/maintain/tools#move-video-files-from-filesystem-to-object-storage)
  * Add [house-keeping script](https://docs.joinpeertube.org/maintain/tools#cleanup-remote-files) to recover disk space by removing remote files (thumbnails, avatars...)
  * Add `max_request_attempts` object storage configuration (required by some S3 providers such as Blackblaze) [#6418](https://github.com/Chocobozzz/PeerTube/pull/6418)

### Docker

  * Add missing Docker env to configure object storage (user exports and original video files)

### Plugins/Themes/Embed API

  * Add ability to register the same setting multiple times to replace the old one [#6357](https://github.com/Chocobozzz/PeerTube/pull/6357) & [1bfb791e0](https://github.com/Chocobozzz/PeerTube/commit/1bfb791e0539df54d1d007683719dcb883870e1d)
  * Add `getUser()` client helper [#6358](https://github.com/Chocobozzz/PeerTube/pull/6358)
  * Detect internal link in plugin page to avoid reloading entire application when not needed

### Features

  * :tada: Add automatic transcription of videos to generate subtitles :tada: [#6303](https://github.com/Chocobozzz/PeerTube/pull/6303)
    * Uses Whisper engines and models to create the subtitle and guess the video language
    * Has to be enabled by admins in the configuration web interface: PeerTube will automatically download and install Whisper binaries/models
    * Transcription can also be performed by PeerTube runners, as it can consume a lot of CPU
    * Transcription generation can also be run manually by administrators
  * :tada: Improve comment moderation :tada: [#6399](https://github.com/Chocobozzz/PeerTube/pull/6399)
    * Introduce a new video comment policy that requires comments to be approved first
    * Video owners have a dedicated page to list, view and take action on comments made on their videos
  * :tada: Implement auto-tagging on comments and videos for admins and on comments for video owners :tada: [#6399](https://github.com/Chocobozzz/PeerTube/pull/6399)
    * Comments and videos can be automatically tagged using PeerTube rules ("contains a link" for example) or watched word lists
    * These tags can be used to automatically filter videos and comments
    * Video owners can select auto tags that require comments to be approved first
  * Add the ability to select the thumbnail directly from the video [#6424](https://github.com/Chocobozzz/PeerTube/pull/6424)
  * Allow admins to force bulk transcoding
  * Faster "Mark as read" user notification REST API endpoint when having many notifications in database
  * Improve `Video` ActivityPub compatibility by relaxing PeerTube checks and allowing remote object to not have some fields that were required by PeerTube (missing P2P information for example)
  * Highlight current lives on pages that list videos ("Recently Added", "Trending", "Account videos", "Channel videos" etc.)

### Bug fixes

  * Fix embed API on iOS
  * Fix RTL layout inconsistencies
  * Fix big user export file size
  * Fix concurrent live streams serialization issue
  * Fix instance slowness when geoip download fails [#6402](https://github.com/Chocobozzz/PeerTube/pull/6402)
  * Don't count deleted comments in instance stats
  * Handle videos with FPS < 1
  * Don't display stats button of remote videos
  * Fix recommendation loop for anonymous users
  * Handle 410 HTTP response code for AP objects
  * Fix major plugin version detection when major number has two digits
  * Accessibility:
    * Fix focus visibility box
    * Fix feed popover title state
    * Fix video filter pastille accessibility
    * Fix radio button focus
    * Fix search typeahead information not read by screen readers
    * Fix player "Back" button label
    * Fix player settings menu keyboard navigation
    * Fix "Update your settings" keyboard navigation and improve accessibility
    * Fix checkbox description relationship
    * Fix green color contrast
    * Correctly label the boolean icon in instance features table
    * Remove unneeded information in "Policy for sensitive videos" select
    * Fix left menu list items list hierarchy
  * Fix HLS audio desync on some videos
  * Playlist components in custom markup can use a short UUID
  * Support `Service` Activity Pub actors that should fix some federation issues with Mastodon
  * Fix downloading protected videos in admin
  * Increase legacy upload request timeout


## v6.1.0

### IMPORTANT NOTES

  * You must update nginx configuration: https://github.com/Chocobozzz/PeerTube/blob/develop/support/nginx/peertube
    * Add `location ~ ^/api/v1/users/[^/]+/imports/import-resumable$ {` block
  * This release changes the way how PeerTube counts a video view:
    * Views are taken into account after 10 seconds instead of 30 seconds (can be changed in YAML config)
    * Views use a *Session ID* generated by the web browser instead of using the request IP (former behavior can be restored in YAML config)
    * The goal of this change is to get closer to how other video platforms like Mux, Vimeo, or Instagram work

### SECURITY

  * Compact ActivityPub JSON-LD objects before using them to prevent incorrect access control @tesaguri
  * Protect ActivityPub information related to private/internal/blocked videos

### Admin config (non-exhaustive)

  * **Breaking changes**:
    * Rename `views.videos.ip_view_expiration` to `views.videos.view_expiration`
  * YAML & web admin configs:
    * Add `storyboards.enabled` config to disable storyboard generation
    * Remove `services.twitter.whitelisted`: Twitter/X doesn't seem to need this anymore. This means that PeerTube will try to inject the video player in Twitter/X by default instead of using a classic image/description
  * YAML config only:
    * Add `open_telemetry.metrics.playback_stats_interval` config to customize how often viewers send playback stats to server
    * Add `views.videos.watching_interval.{anonymous,users}` configs to change how often the web browser sends "is watching" information to the server
    * Add `stats.registration_requests.enabled` and `stats.abuses.enabled` configs to hide instance registration/abuse requests public stats (average response time, total registration/abuse requests etc.)
    * Add `stats.total_moderators.enabled` and  `stats.total_admins.enabled`configs to hide total admins/moderators public stats
    * Add `object_storage.streaming_playlists.store_live_streams` config to not store live stream chunks into object storage (when enabled for streaming playlists)
    * Set `open_telemetry.metrics.http_request_duration.enabled` to `false` by default to avoid performance issues on the Prometheus backend due to high metric cardinality

### Maintenance

  * Also generate `600x600` and `1500x1500` avatar sizes
  * Also generate `600x100` banner size

### Plugins/Themes/Embed API

  * Add ability for plugins to create a client custom sub-page in `/my-account` page [#6218](https://github.com/Chocobozzz/PeerTube/pull/6218)
  * Add access to `req.rawBody` for [plugin routes](https://docs.joinpeertube.org/contribute/plugins#add-custom-routes) [#6300](https://github.com/Chocobozzz/PeerTube/pull/6300)
  * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:api.user.me.get.result` [#6219](https://github.com/Chocobozzz/PeerTube/issues/6219)
  * Add `peertubeHelpers.videos.loadByIdOrUUIDWithFiles` helper [#6302](https://github.com/Chocobozzz/PeerTube/pull/6302)

### Features

  * :tada: Implement user import/export :tada: [#6215](https://github.com/Chocobozzz/PeerTube/pull/6215)
    * This is not a migration tool: data (like channels or videos) is duplicated and not moved from the previous PeerTube instance
    * Export:
      * A ZIP is generated by PeerTube and an email is sent to the user when the archive is ready
      * The archive file contains ActivityPub data for federation compatibility and custom JSON files used by PeerTube import. It also contains video/playlist thumbnail and channel/account avatar/banner files
      * User can include video files in the archive
      * Archive files can be stored in object storage
      * Export can be disabled by the admin. They can also set an expiration time to automatically delete archive files and limit the export file size depending on the user's video quota
    * Import:
      * Update account metadata (display name, description...)
      * Update user settings (video autoplay policy, notification settings...)
      * Create entries in the mute list
      * Add watched videos in user's videos history
      Add likes/dislikes
      * Send a follow request to imported subscriptions
      * Create channels, playlists and videos (if the video files are included in the archive)
      * Admins can disable user import
  * :tada: Add ability to keep the original video file :tada: [#6157](https://github.com/Chocobozzz/PeerTube/pull/6157)
    * Can be stored in object storage
    * Uploader can download the original file
    * The original file is used in the user export archive (instead of the max quality file)
  * Add Turkish language support in client
  * Add ability for admins to set a banner and an avatar to the instance. The banner is used in *About instance*/*Login*/*Register an account* pages. Both the banner and the avatar can be used on the instance homepage using `<peertube-instance-banner>`/`<peertube-instance-avatar>` tag or on external websites/applications like the [JoinPeerTube website](https://joinpeertube.org/instances)
  * Add ability for uploaders to download and add a video to a playlist on the *My videos* page using the dropdown button [#6008](https://github.com/Chocobozzz/PeerTube/pull/6008)
  * Video views statistics:
    * Count a *view* after 10 seconds and use a web browser session id to identify a viewer (see IMPORTANT CHANGES section)
    * Add information about the location of the viewer subdivision/region
    * More accurate retention stats where PeerTube doesn't take into account empty views anymore
  * UI/UX:
    * Automatically filter on *Local videos* in admin
    * Add ability to sort videos by file size
    * Add total video file size column in admin users list
    * Improve admin runner jobs list by using badges with same colors for type/runner and add *processed/finished* columns
    * Add *Recommended* tags to recommended PeerTube plugins/themes
    * Improve plugins/themes default trending sort
    * Trim username on login
    * Warn if "Forgot password" email contains uppercase
    * Use more precise buttons label to save changes in *My account* settings
    * Add icon to owners/moderators only options
    * Always use short UUIDs instead of full UUIDs in client to prevent URL confusion
    * Add average admins/moderators response time in *Request an account* page
    * Add color to registration/abuse state icon
  * Player:
    * Add an enable/disable subtitle button to the control bar
    * Faster auto-resizing of the player when the video has a custom aspect ratio (only for videos uploaded on PeerTube >= 6.1)
    * Use video aspect ratio for responsive embeds (only for videos uploaded on PeerTube >= 6.1)
  * Performance:
    * Optimize *watching* (`/api/v1/videos/:videoId/views`) endpoint
    * Reduce `ffprobe` calls when not needed resulting in faster live stream transcoding startup and CPU/IO reduction during video upload/import
  * Federation
    * Introduce a new way to federate `Views` events in the federation. See [the commit details](https://github.com/Chocobozzz/PeerTube/commit/b4f4432459f22994cb8fa667c862a0edd7af0ebc) for more information
    * Implements [FEP-2677](https://codeberg.org/fediverse/fep/src/branch/main/fep/2677/fep-2677.md) to identify the `Application` `Actor`
    * Add Lemmy `postingRestrictedToMods` information to channels AP objects
  * Improve generated video thumbnail quality
  * Add notification when a subscribed video channel is live streaming
  * Support `itunes:owner` in podcast feed

### Bug fixes

  * Add stripes to square video thumbnails too (like we do for portrait videos)
  * Prevent channels from being displayed multiple times on the *My channels* page
  * Stricter video timestamp "linkification"
  * Correctly fix downloading video files from object storage with some video names
  * Fix broken RSS feed in some (rare) cases
  * Fix local jobs count/pagination with *Waiting* jobs
  * Banned users cannot live stream anymore
  * Correctly escape HTML entities in meta tags [#6206](https://github.com/Chocobozzz/PeerTube/pull/6206)
  * Fix broken account channels page with high `video_channels.max_per_user` config
  * Add ability for moderators to approve/reject user registrations
  * Do not display empty notification settings group
  * Correctly fix WebTorrent video import crash
  * Fix video channel synchronization crash on remote channels/playlists that contain hidden videos (unavailable, deleted etc.)
  * Ensure the filename doesn't contain `/` character when downloading a video
  * Fix Google Search SEO (with `Video is not the main content of the page` error)
  * Remove password autocomplete in embed which causes issues when the parent page has a password input and the user uses the web browser's password autofill feature
  * Don't submit the login form on forgot my password keyboard click
  * Fix storyboard generation with some videos
  * Fix ffmpeg encoder after custom plugin transcoding profile deletion
  * Fix navigating from one channel related page (playlist, videos...) to another one
  * More robust live stream transcoded by a remote runner
  * Fix first video in playlist that doesn't start at "starts at"
  * Fix embed HTML code for videos/playlists that have passwords
  * Display external account/channel playlists if user is allowed to escape the federation
  * Fix view endpoint crash on geoip update failure
  * Fix setting video subtitle from URL query
  * Fix selecting "Display all languages/categories/licences" in videos search resulting in an empty search
  * Fix followers/following counter of local ActivityPub actors
  * Fix notification button link on mobile
  * Fix player subtitles on iOS


## v6.0.4

### IMPORTANT NOTES

 * If you upgrade from PeerTube **< v6.0.0**, please follow v6.0.0 IMPORTANT NOTES
 * If you upgrade from PeerTube **v6.0.0**, please follow v6.0.1 IMPORTANT NOTES

### SECURITY

 * **Important:** Prevent XSS injection in embed. Thanks [Syst3m0ver](https://www.linkedin.com/in/ahmed-hasnaoui-790618180) and [aramido GmbH](https://aramido.de/sicherheitspruefung/penetrationstest)!


## v6.0.3

### IMPORTANT NOTES

 * If you upgrade from PeerTube **< v6.0.0**, please follow v6.0.0 IMPORTANT NOTES
 * If you upgrade from PeerTube **v6.0.0**, please follow v6.0.1 IMPORTANT NOTES

### SECURITY

 * Prevent nginx from serving private/internal/password protected HLS video static files
   * You must update your nginx configuration like in [this commit](https://github.com/Chocobozzz/PeerTube/commit/12ea8f0dd11e3fb5fbb8955f5b7d52f27332d619#diff-be9f96b9b1de67284047e610821493f9a5bec86bfcdf81a7d8d6e7904474c186) (line `202` replace `location ~ ^(/static/(webseed|web-videos|streaming-playlists)/private/)|^/download {` by `location ~ ^(/static/(webseed|web-videos|streaming-playlists/hls)/private/)|^/download {`)

### Bug fixes

 * Fix HTML meta tags with attributes that contain quotes
 * Fix time parsing resulting in broken video start time in some cases
 * Fix WebTorrent video import crash
 * Reload *Discover* page on logout
 * Fix privacy error when updating a live, even if the privacy has not changed
 * Fix invalid remote live state change notification that causes the player to reload
 * Don't apply big play button skin to settings menu
 * Fix downloading video files from object storage with some video names (that include emojis, quotes etc)
 * Fix thumbnail generation when ffmpeg cannot seek the input
 * Fix theme colors on stats page
 * Fix input mask (used for chapters, playlist timecodes...) with 10h+ videos
 * Fix chapter *position* width consistency
 * Fix player ratio with audio only videos
 * Also update video playlist URLs when using `update-host` script
 * Fix upload/import/update of videos that contain multiple chapters with the same timecode


## v6.0.2

### IMPORTANT NOTES

 * If you upgrade from PeerTube **< v6.0.0**, please follow v6.0.0 IMPORTANT NOTES
 * If you upgrade from PeerTube **v6.0.0**, please follow v6.0.1 IMPORTANT NOTES

### Bug fixes

 * Fix upgrade.sh when Peertube is installed outside the standard path [#6064](https://github.com/Chocobozzz/PeerTube/pull/6064)
 * Fix importing videos with too long chapter name
 * Don't create chapters from description if there is only one
 * Ensure user is owned by the auth plugin before updating its attributes
 * Improve channels and accounts SEO by fixing structured JSON-LD data and canonical URLs
 * Originally published and reupload date format consistency in watch page
 * Fix cpu count when cpu info not available
 * Fix embed when waiting for a live
 * Fix updating already started live if live attributes don't change
 * Fix displaying many countries in video stats


## v6.0.1

### IMPORTANT NOTES

 * If you upgrade from PeerTube **< v6.0.0**, please follow v6.0.0 IMPORTANT NOTES
 * We've made some modifications in v6.0.0 IMPORTANT NOTES, so if you upgrade from PeerTube v6.0.0:
   * Ensure `location = /api/v1/videos/upload-resumable {` has been replaced by `location ~ ^/api/v1/videos/(upload-resumable|([^/]+/source/replace-resumable))$ {` in your nginx configuration
   * Ensure you updated `storage.web_videos` configuration value to use `web-videos/` directory name
   * Ensure your directory name on filesystem is the same as `storage.web_videos` configuration value: directory on filesystem must be renamed from `videos/` to `web-videos/` to represent the value of `storage.web_videos`

### Bug fixes

 * Fix CPU going to 100% on odd cpu count
 * Increase storyboard generation job TTL
 * Add missing `generate-video-storyboard` job type in admin jobs list
 * Regenerate storyboard after studio job


## v6.0.0

### IMPORTANT NOTES

We have many important notes in this release. We know it's a pain for sysadmin, but consider each one as a major step forward for PeerTube quality!

#### Sysadmins important notes

  * Remove NodeJS 16 support (see https://nodejs.org/fr/blog/announcements/nodejs16-eol):
    * Please upgrade to NodeJS 18 before upgrading PeerTube
    * If you use NodeSource repository, you may have to migrate to their new repository: https://github.com/nodesource/distributions/wiki/How-to-migrate-to-the-new-repository
    * Check in `production.yaml` that you use `127.0.0.1` instead of `localhost` for `listen.hostname`, `database.hostname` and `redis.hostname` as Node 18 favours IPv6 for `localhost` resolution

  * Remove WebTorrent support in player:
    * "WebTorrent videos" are renamed to "Web Video". The video format is the same, we just stop to use P2P for these videos
    * There is no "Auto" quality anymore for Web Videos. The viewer has to explicitly choose the video resolution
    * We still use P2P with the HLS player, which is the recommended transcoding format since several versions
    * See https://github.com/Chocobozzz/PeerTube/issues/5465 for more information

  * Configuration key that you must update in your `production.yaml` if not automatically done by your upgrade script:
    * `storage.videos` must be **renamed** to `storage.web_videos`: https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L151
    * Configuration value of `storage.web_videos` must have the directory name to be **changed** from `videos/` to `web-videos/`: https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L151
    * Directory on filesystem must be **renamed** from `videos/` to `web-videos/` to represent the value of `storage.web_videos`
      * Classic installation: `sudo -u peertube mv '/var/www/peertube/storage/videos/' '/var/www/peertube/storage/web-videos/'`
      * Docker installation: `mv '/path-to-docker-installation/docker-volume/data/videos/' '/path-to-docker-installation/docker-volume/data/web-videos/'`
    * `transcoding.webtorrent` must be **renamed** to `transcoding.web_videos`: https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L532
    * `object_storage.videos` must be **renamed** to `object_storage.web_videos`. The value of `object_storage.web_videos.bucket_name` doesn't need to be changed: https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L223
    * `storage.storyboards` must be **added**: https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L157

  * PeerTube Docker image now uses `bookworm`. `chocobozzz/peertube:production-bullseye` needs to be replaced by `chocobozzz/peertube:production-bookworm`

  * Env configuration that your must update if you use Docker:
    * `PEERTUBE_TRANSCODING_WEBTORRENT_ENABLED` must be **renamed** to `PEERTUBE_TRANSCODING_WEB_VIDEOS_ENABLED`
    * `PEERTUBE_OBJECT_STORAGE_VIDEOS_BUCKET_NAME` must be **renamed** to `PEERTUBE_OBJECT_STORAGE_WEB_VIDEOS_BUCKET_NAME`
    * `PEERTUBE_OBJECT_STORAGE_VIDEOS_PREFIX` must be **renamed** to `PEERTUBE_OBJECT_STORAGE_WEB_VIDEOS_PREFIX`
    * `PEERTUBE_OBJECT_STORAGE_VIDEOS_BASE_URL` must be **renamed** to `PEERTUBE_OBJECT_STORAGE_WEB_VIDEOS_BASE_URL`

  * You must update nginx configuration: https://github.com/Chocobozzz/PeerTube/blob/develop/support/nginx/peertube
    * `location ~ ^/static/(thumbnails|avatars)/ {` block must be removed
    * `location = /api/v1/videos/upload-resumable {` must be updated to `location ~ ^/api/v1/videos/(upload-resumable|([^/]+/source/replace-resumable))$ {`
    * `location ~ ^(/static/(webseed|streaming-playlists)/private/)|^/download {` must be updated to `location ~ ^(/static/(webseed|web-videos|streaming-playlists)/private/)|^/download {`
    * `location ~ ^/static/(webseed|redundancy|streaming-playlists)/ {` must be updated to `location ~ ^/static/(webseed|web-videos|redundancy|streaming-playlists)/ {`

  * Tracing requires `--experimental-loader=@opentelemetry/instrumentation/hook.mjs` node option: https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L264

#### Developers important notes

  * REST API breaking changes:
    * Removed `webtorrentEnabled` from user response (deprecated since 4.1 in favour of `p2pEnabled`)
    * Removed `avatar` and `banner` fields from account/channel responses (deprecated since 4.2 in favour of `avatars` and `banners`)
    * Removed `filter` query when listing videos (deprecated since 4.0 in favour of `isLocal` and `include`)
    * Deprecate `/api/v1/videos/:id/webtorrent` video file routes in favour of `/api/v1/videos/:id/web-videos` routes
    * Deprecate `hasWebtorrentFiles` body video filter in favour of `hasWebVideoFiles` when listing videos
    * Deprecate `webtorrent` `transcodingType` in favour of `web-video` in `/api/v1/videos/{id}/transcoding` route
    * `currentTime` is now required to notify the user is watching the video using `/api/v1/videos/{id}/views` (introduced in 4.2)

  * Static server paths breaking changes:
    * `/static/webseed/...` is deprecated in favour of `/static/web-videos/...`
    * `/object-storage-proxy/webseed/...` is deprecated in favour of `/object-storage-proxy/web-videos/...`
    * `/static/thumbnails/...` is deprecated in favour of `/static/lazy-thumbnails/...`

  * Plugin API breaking changes:
    * Deprecated `webtorrent` key in `getFiles()` helper result. Use `webVideo` instead


### CLI tools

  * Removed unmaintained `peertube-import-videos` (also aliased as `peertube import-videos` or `peertube import`) script
  * PeerTube remote CLI is much more simpler to install using NPM: https://docs.joinpeertube.org/maintain/tools#remote-peertube-cli
  * Support moving video files from object storage to filesystem: https://docs.joinpeertube.org/maintain/tools#move-video-files-from-object-storage-to-filesystem

### Features

  * :tada: **Add "Password protected" video privacy** [#5836](https://github.com/Chocobozzz/PeerTube/pull/5836) :tada:
    * A single password can be set using the web interface at video upload/import/update
    * The [REST API](https://docs.joinpeertube.org/api-rest-reference.html#tag/Video-Passwords) can store as many passwords as you want, allowing developers to use this feature to easily give or revoke access to a video *on the fly*
    * Developers that use PeerTube embeds can set the video password using [the embed API](https://docs.joinpeertube.org/api/embed-player#setvideopassword-promise-void)
  * :tada: **Add video storyboard support** :tada:
    * PeerTube automatically generates a storyboard on video upload/import
    * Viewers can see the image around the targeted timecode when hovering the progress bar
    * Storyboard of videos uploaded/imported before v6 can be generated by the admin using `npm run create-generate-storyboard-job` command: https://docs.joinpeertube.org/maintain/tools#generate-storyboard
  * :tada: **Add ability for users to replace their video file** :tada:
    * Has to be enabled by the PeerTube instance administrator
    * The user can replace the video file in the *Update Video* page
    * The *re-upload* date is displayed under the video player
  * :tada: **Add video chapters support** :tada:
    * Add chapters in the upload/import/update video page or let PeerTube automatically imports them from the video container/youtube-dl
    * Markers are displayed in the player progress bar to symbolize a chapter
    * Chapter title is displayed when hovering/touching the player progress bar
  * Better video player:
    * More efficient as we don't rebuild the player every time the played video changes
    * The player keeps the current player settings (playback speed, fullscreen...) when the played video changes
    * Automatically adjust the player size to match video ratio
  * Improve SEO and video link sharing:
    * Use short video/channel/account URLs in sitemap and for canonical tags
    * Add JSON-LD tag in embed page
    * Embed page does not forbid indexation anymore: we use a canonical tag instead that targets the watch page
    * Forbid indexation of remote videos, accounts and channels (instead of providing an invalid canonical tag)
    * Truncate OpenGraph/Twitter card link description
  * Fix client accessibility and keyboard navigation:
    * Fix links in bootstrap alerts color
    * Better input placeholder contrast
    * Fix video miniature link label
    * Add ability to disable hotkeys
    * Improve table overall accessibility
    * Wrap icons that can lead to an action inside buttons
    * Fix left menu admin/my-library menu accessibility
    * And many more improvements!
  * Improve remote runner management:
    * Add ability to remove runner jobs
    * Add runner job state quick filter
    * Merge registration tokens and runners tables in same page
    * Add copy button to copy registration token
  * Add ability for admins to force transcoding on a specific video even if it's in broken state (stuck in *To Transcode* for example)
  * Add an option to sign federated fetches (ActivityPub based software such as Mastodon may require it to access content)
  * Download video file directly from S3 using pre signed URLs
  * Lazy download remote video thumbnails to reduce storage
  * Improve recommended videos when the watched video doesn't have tags set
  * Add more rate limits in configuration (`plugins`, `well-known`, `feeds`, `activity_pub` and `client` endpoints)
  * Add ability to reset video *Originally published at* attribute
  * Add ability for admins to set the default user channel name [#6000](https://github.com/Chocobozzz/PeerTube/pull/6000)
  * Server now uses [ESM modules](https://nodejs.org/api/esm.html)
  * Add worker threads Prometheus metrics
  * Performance:
    * Process unicast HTTP job in worker threads
    * Sign ActivityPub requests in worker threads
    * Optimize recommended videos HTTP request
    * Optimize videos SQL queries when filtering on lives or tags
    * Optimize `/videos/{id}/views` endpoint with many viewers
    * Add ability to disable PeerTube HTTP logs
    * Optimize homepage videos HTTP queries


### Bug fixes

  * Don't cache upload response if the video has been deleted
  * Fix broken upgrade script when using custom database port
  * Prevent duplicate runner names
  * Avoid runner job update error
  * Notify remote runners there are available jobs when a job is aborted/errored
  * Fix updating P2P settings in left menu
  * Fix 500 HTTP error on invalid short UUID conversion
  * Don't display admin email in `security.txt` well-known endpoint
  * Optimize `update-host` script to fix out of memory error
  * Fix error log when using an unconventional distribution of FFmpeg with a non-standard version string [#5917](https://github.com/Chocobozzz/PeerTube/pull/5917)
  * Fix live replay REST API breaking change: `replaySettings.privacy` is not required anymore
  * Fix broken live replay when updating replay privacy
  * More robust *About* page when getting category from server
  * Fix `ERR_HTTP_HEADERS_SENT` crash
  * Avoid illegal characters in torrent filename
  * Avoid federation error log with remote `Like` on `Note`
  * Fix atom feed with *Science & Technology* category
  * Support empty value returned by `filter:api.video.get.result` hook
  * Prevent remote subscribe on accounts (not yet supported by PeerTube)
  * Fix feed audio file mimetype
  * Fix video quality on high video resolution/fps
  * Fix disabling Object Storage ACL using Docker env `PEERTUBE_OBJECT_STORAGE_UPLOAD_ACL_PUBLIC` and `PEERTUBE_OBJECT_STORAGE_UPLOAD_ACL_PRIVATE` in `.env`
  * Correctly end live session on ffprobe error
  * Fix video stats X axis with old videos
  * Fix empty master playlist upload on s3
  * Correctly generate `production.yaml.new` that should merge your current `production.yaml` with new keys defined by PeerTube
  * Fix card font color theme
  * Respect "transcode original resolution" setting when using remote runners
  * Prevent player mobile buttons flickering
  * Fix graph zooming end date


## v5.2.1

### Bug fixes

 * Fix loading spinner displayed forever on Chrome
 * Fix broken replay with long live name
 * Fix fps transcoding on remote runners
 * Fix terms/code of conduct link toggle


## v5.2.0

### IMPORTANT NOTES

  * **Important** Remove NodeJS 14 support
  * **Important** You must update your nginx configuration to support remote runners: https://github.com/Chocobozzz/PeerTube/blob/develop/support/nginx/peertube#L101
  * Add `storage.tmp_persistent` directory in configuration file. **You must configure it in your production.yaml**: https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L148
  * PeerTube requires **Docker Compose >= v2** for Docker compose installation

### Maintenance

  * Remove `npm run create-transcoding-job` and `npm run print-transcode-command` unmaintained scripts
  * Add Redis sentinel support [#5593](https://github.com/Chocobozzz/PeerTube/pull/5593)
  * Improve upgrade script (used when you will upgrade from PeerTube 5.2 to its next version) for classic installation:
    * Automatically generate a `config/production.yaml.new` file after the upgrade, which is the fusion between the new PeerTube configuration keys and your current `production.yaml`. After a review you can replace your old `config/production.yaml` with this new file so you don't have to add new keys manually
    * Add `ls` option compatibility with FreeBSD [#5785](https://github.com/Chocobozzz/PeerTube/pull/5785)

### Docker

  * Make database name configurable using env variable [#5734](https://github.com/Chocobozzz/PeerTube/pull/5734)

### Plugins/Themes/Embed API

  * Add `filter:html.client.json-ld.result` hook

### Features

  * :tada: Implement remote transcoding for VOD videos, Live streams and Studio editions :tada: [#5769](https://github.com/Chocobozzz/PeerTube/pull/5769)
    * If enabled, remote PeerTube runners can process these high CPU jobs
    * Admin documentation: https://docs.joinpeertube.org/admin/remote-runners
    * PeerTube runner CLI documentation: https://docs.joinpeertube.org/maintain/tools#peertube-runner
    * Demonstration video: https://peertube2.cpy.re/w/oJwHHYwt4oKjKhLNh2diAY
    * Architecture documentation: https://docs.joinpeertube.org/contribute/architecture#remote-vod-live-transcoding
  * Add Podcast RSS feed support: [#5487](https://github.com/Chocobozzz/PeerTube/pull/5487)
  * Add ability to set custom privacy for live replays [#5692](https://github.com/Chocobozzz/PeerTube/pull/5692)
  * Render images of markdown fields in *About* page [#5732](https://github.com/Chocobozzz/PeerTube/pull/5732)
  * Admin can disable user video history by default [#5728](https://github.com/Chocobozzz/PeerTube/pull/5728)
  * Improve global accessibility

### Bug fixes

  * Fix live stream object storage sync resulting in broken playback on iOS after a few minutes
  * Correctly proxify HTTP 206 content-range header from object storage [#5703](https://github.com/Chocobozzz/PeerTube/pull/5703)
  * Filter out already watched videos from recommended videos [#5739](https://github.com/Chocobozzz/PeerTube/pull/5739)
  * Prevent exception when HTTP headers are already sent
  * Fix remote instance following/followers links in about page
  * Prevent error when updating a running live stream if the privacy hasn't changed
  * Prevent crash on plugin websocket error
  * Don't call `register`/`unregister` plugin API when installing/uninstalling plugins using `script/plugin` scripts (offline mode)
  * Fix error on missing plugin CSS file at PeerTube startup [#5746](https://github.com/Chocobozzz/PeerTube/pull/5746)
  * Prevent "invalid end watch section" server log warnings
  * Support remote subscribe with a handle starting with a `@` character
  * Actor preferred username (account/channel handle) is now case insensitive
  * Fix RTL layout inconsistencies
  * Prevent user video notification when the subscription is still in *Pending* state
  * Correctly remove *Pending* subscription
  * Fix PeerTube subtitles import
  * Fix languages alphabetical order
  * Fix registration notification error
  * Correctly unload plugin paths
  * Fix custom default route in instance logo link
  * Fix video channels quick filter overflow


## v5.1.0

### IMPORTANT NOTES

 * If your instance has signup enabled, user registration approval is automatically enabled by the default configuration of this release. You can change this setting in your `production.yaml` or in the configuration page in the web admin
 * Update [web browsers support list](https://joinpeertube.org/faq#what-web-browsers-are-supported-by-peertube):
   * Drop support of Safari 11 on iOS
   * Drop support of Safari 11 on desktop
   * Drop support of Firefox 68 on desktop
 * Minimum recommended Redis version is 6.2. Version 6.0 should still work: see [this comment](https://github.com/Chocobozzz/PeerTube/issues/5659#issuecomment-1449607001) for more information
 * Deprecate NodeJS 14: support will be removed in the next release (PeerTube 5.2)

### Maintenance

 * [PeerTube OpenTelemetry](https://docs.joinpeertube.org/maintain/observability)
   * Add BitTorrent tracker metrics
   * Add ability to disable HTTP request duration metrics (can have a high tag cardinality)
 * Add `x-powered-by` HTTP header in PeerTube response. Can be disabled in PeerTube configuration

### Docker

 * Add env variables to configure object storage

### Documentation

  * PeerTube documentation website now uses VitePress: https://docs.joinpeertube.org
  * Add *Server code* documentation explaining the database model typing and how to add a new feature in PeerTube server: https://docs.joinpeertube.org/support/doc/development/server

### Plugins/Themes/Embed API

 * Add ability to set `playbackRate` in URL (watch page and embed) [#5486](https://github.com/Chocobozzz/PeerTube/pull/5486)
 * Auth plugins:
   * Can set default `adminFlags`, `videoQuota` and `videoQuotaDaily` user attributes
   * Introduce `userUpdater` hook function so external auth plugins can update the user on user login: https://docs.joinpeertube.org/contribute/plugins#add-external-auth-methods
   * Automatically redirect to the default external auth on PeerTube refresh token expiration
 * Server plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * Add `filter:api.user.me.subscription-videos.list.params` & `filter:api.user.me.subscription-videos.list.result` [#5648](https://github.com/Chocobozzz/PeerTube/pull/5648)
    * Add `filter:activity-pub.activity.context.build.result` to update ActivityPub JSON-LD context
    * Add `filter:activity-pub.video.json-ld.build.result` to update `Video` ActivityPub JSON-LD object
    * Add `action:activity-pub.remote-video.created` & `action:activity-pub.remote-video.updated` to react on remote video creation/update
  * Client plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * Add `action:video-edit.form.updated` fired every time the video upload/import/live/update form values change
    * Add `filter:video-watch.video-plugin-metadata.result` to add custom video metadata in watch page
    * Existing `action:video-edit.init` hook now contains a `updateForm` attribute in options that you can use to update video upload/import/live/update form values
 * Add server plugin helpers:
   * `getServerListeningConfig` to get PeerTube listening configuration
 * Convert some colors to PeerTube CSS variables to improve theme compatibility

### Features

 * :tada: Implement user registration approval (https://docs.joinpeertube.org/admin/managing-users#registration-approval) [#5544](https://github.com/Chocobozzz/PeerTube/pull/5544)
   * If enabled, the user has to fill a *Registration reason* input
   * Moderators have to accept/reject the registration with a *Moderation response* that will be sent by email to the user
   * If the registration is accepted, the user and its channel are automatically created
 * Add "back to live" button in player
   * The *Live* button is red when the player is synced with the live
   * It becomes grey when behind the live edge
   * Clicking on the grey button re-sync the player with the live edge
 * Add Icelandic & Ukrainian locales
 * Add *Global views* default trending algorithm option in admin configuration [#5471](https://github.com/Chocobozzz/PeerTube/pull/5471)
 * Performance:
   * Blocked IPs by the tracker are now stored in NodeJS memory instead of Redis, reducing PeerTube load
   * Optimize video comments SQL requests
   * Optimize custom markup live rendering in admin
  * UI/UX:
    * Add option in video/playlist share modal to create a responsive embed [#5690](https://github.com/Chocobozzz/PeerTube/pull/5690)
    * Use `99+` instead of `99` when having more than `99` notifications
    * Use channel display name instead of channel handle in *My videos* input filter [#5575](https://github.com/Chocobozzz/PeerTube/pull/5575)
    * Display channel name in playlist element instead of account name
    * Display channel as author in RSS feeds
    * Improve/fix main pages keyboard navigation
  * Custom markup:
    * Support `mailto` links
    * Support short UUID to fetch a video
  * Admins can customize access and refresh tokens lifetime


### Bug fixes

 * Fix object storage incompatibility with some S3 providers that don't support ACL
 * Fix signup limit
 * Prevent `500` on invalid short UUID parameter
 * Player:
   * Fix live buffering with small latency setting
   * More robust player "stats for nerds" popup if there is not stream available
   * Don't display playback rate setting for lives
   * Don't handle playback rate hotkeys for lives
   * Fix clicking on PeerTube instance button
   * Fix always resuming the end of the video
   * Fix saving last video current time for anonymous users
   * Fix player keyboard shortcuts for non latin keyboards [#5684](https://github.com/Chocobozzz/PeerTube/pull/5684)
 * Process videos list requests in correct order
 * Correctly fill the *Support* field when updating a video
 * Fix *Auto play video* setting for anonymous users
 * UI:
   * Fix table columns max width
   * Use *Unknown* instead of *Misc* when the video category is not set
   * Prevent layout shift when listing videos
   * Fix instance stats anchor link
   * Fix menu content overlay on tablets
   * Fix button overflows
   * Handle `502` HTTP errors in client notifier
   * Fix resetting chart zoom in video stats page
   * Fix search page not loading all available results
   * Fix confirmation modal that contains 2 text inputs
 * Display the update button when the stable release of beta/alpha plugin is available
 * Always list NSFW videos in playlists (the frontend is in charge to blur the video element if the NSFW setting is *Hide* or *Blur*)
 * Always list NSFW videos in admin
 * Improve client log report:
   * Don't send client error on 404
   * Prevent sending invalid error/warn logs coming from HLS player [#5484](https://github.com/Chocobozzz/PeerTube/pull/5484)
 * Fix out of sync audio when cutting a video in Studio
 * Fix "unique viewers" inconsistency with countries
 * Fix mention detection in comments
 * Fix listing all my channels in *My library*
 * Fix displaying remote avatars
 * Fix 404 HTTP code in watch page when having `;threadId` param in URL
 * Correctly re-inject video file token in `.m3u8` resolution playlists to fetch private mp4 video file [#5677](https://github.com/Chocobozzz/PeerTube/pull/5677)
 * Don't process live when moving videos to external storage
 * Handle Redis disconnection gracefully [#5599](https://github.com/Chocobozzz/PeerTube/pull/5599)


## v5.0.1

### IMPORTANT NOTES

 * If you upgrade from PeerTube **< 5.0.0**, please follow 5.0.0 IMPORTANT NOTES

### Bug fixes

 * Fix HLS player infinite loading when the live stream/video ends
 * Do not autoplay live without autoplay setting
 * Fix private/internal video playback from Cloudflare object storage
 * Fix local channel stats/OpenTelemetry metric
 * Also display dropdown for videos from the homepage
 * Fix broken P2P with live stream coming from object storage
 * Fix responsive of table pagination


## v5.0.0

### IMPORTANT NOTES

 * **Important** Private and internal video files are now protected. See [#5370](https://github.com/Chocobozzz/PeerTube/pull/5370) for more information, but see below for most important information:
   * For private/internal videos on filesystem:
     * These videos are now under a `private/` subdirectory in `videos/` and `streaming-playlists/` directories
     * Nginx doesn't serve these private files anymore, the requests are forwarded to PeerTube that will check authentication
   * For private/internal videos in object storage:
     * These videos have now a private ACL
     * PeerTube proxifies requests to private object storage (using pre-signed URLs is not possible as explained in [#5370](https://github.com/Chocobozzz/PeerTube/pull/5370))
   * Torrent files and magnet URIs of private/internal videos don't contain a webseed URL anymore since they require authentication
 * **Important** You need to manually execute a migration script after your upgrade to migrate private/internal video files:
   * Classic installation: `cd /var/www/peertube/peertube-latest && sudo -u peertube NODE_CONFIG_DIR=/var/www/peertube/config NODE_ENV=production node dist/scripts/migrations/peertube-5.0.js`
   * Docker installation: `cd /var/www/peertube-docker && docker-compose exec -u peertube peertube node dist/scripts/migrations/peertube-5.0.js`
 * Configuration changes (`config/production.yaml`):
   * There is a new `secrets.peertube` configuration:
     * Classic install: fill it before running PeerTube v5: https://github.com/Chocobozzz/PeerTube/blob/v5.0.0/config/production.yaml.example#L14
     * Docker install: fill it using an env variable before running the containers: https://github.com/Chocobozzz/PeerTube/blob/develop/support/docker/production/.env#L27
   * `object_storage.upload_acl` is now a parent key that you must update: https://github.com/Chocobozzz/PeerTube/blob/v5.0.0/config/production.yaml.example#L153
 * You must update your nginx configuration:
   * We introduced a new `location` for plugin websocket routes: https://github.com/Chocobozzz/PeerTube/blob/v5.0.0/support/nginx/peertube#L135
   * We introduced a new `location` for private videos files: https://github.com/Chocobozzz/PeerTube/blob/v5.0.0/support/nginx/peertube#L217

### Documentation

 * Add [Monitoring/Observability documentation](https://docs.joinpeertube.org/maintain/observability) using PeerTube OpenTelemetry feature

### Maintenance

 * REST API breaking change:
    * `role` is now `role.id` and `roleLabel` is `role.label` in user response
    * We now store the complete remote video description:
      * Deprecate `description` in favour of `truncatedDescription` when listing videos
      * Complete description is sent by the server in `description` when getting a specific video
      * Deprecate `/api/v1/videos/:id/description` endpoint
 * `search.disable_local_search` disables local search in client search bar only and doesn't disable it on server side anymore [#5411](https://github.com/Chocobozzz/PeerTube/pull/5411)

### Plugins/Themes/Embed API

  * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:activity-pub.remote-video-comment.create.accept.result`
  * Add server plugin helpers
    * `socket.sendNotification` and `socket.sendVideoLiveNewState` [#5239](https://github.com/Chocobozzz/PeerTube/pull/5239)
  * Add ability for plugins to register a websocket route using `registerWebSocketRoute`
  * Add client plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:internal.player.p2p-media-loader.options.result` [#5318](https://github.com/Chocobozzz/PeerTube/pull/5318)

### CLI tools

 * Add ability to install alpha/beta/rc plugin versions

### Features

 * :tada: Support object storage for live streams :tada:
 * :tada: Support Two Factor authentication (OTP) :tada:
 * UX:
   * Add explanation on disk space used for user quota admin config [#5305](https://github.com/Chocobozzz/PeerTube/pull/5305)
   * Display channel in my videos list
   * Show which playlists videos are added to in my videos list
   * Add *Channels* link in left menu
   * Add `...` after the truncated video name in miniature
   * Add object storage info badge in videos admin overview
   * Add links to video files in videos admin overview
   * Better indicate the live ended in embed by displaying a message and the live preview
   * Force live autoplay by muting the video if necessary when the user was waiting for the live
 * Handle network issues in video player [#5138](https://github.com/Chocobozzz/PeerTube/pull/5138)
 * Cache chunks to upload in server to resume upload later [#5224](https://github.com/Chocobozzz/PeerTube/pull/5224)
 * Add ability to serve custom static files under `/.well-known` URL path [#5214](https://github.com/Chocobozzz/PeerTube/pull/5214)
 * Use account/channel avatar in account/channel RSS feeds [#5325](https://github.com/Chocobozzz/PeerTube/pull/5325)
 * Add filter to sort videos by name [#5351](https://github.com/Chocobozzz/PeerTube/pull/5351)
 * Add ability to configure OpenTelemetry Prometheus exporter listening hostname

### Bug fixes

 * Hide all user email block if we can't change it (remote auth for example)
 * Display an error if trying to reset password of user configured to use a remote authentication
 * Fix peers info width in live
 * Fix video job error when video has been deleted
 * Fix user channels list with increased max counter
 * More robust channel/playlist import/sync
 * Hide useless *Wait Transcoding* input for lives
 * Fix responsive in account channels list
 * Fix slow page response when listing many videos
 * Reload data when deleting a blocked video
 * Prevent error with metrics in HTTP player if no P2P info is available
 * Fix playlist overflow in account channels page
 * Fix invalid date display for jobs
 * Fix conflict with player hotkeys and `alt + number` web browser hotkey
 * Fix horizontal overflow on rtl languages
 * Fix actor follow constraint error on remote videos when *Allow users to do remote URI/handle search* is disabled
 * Fix running again transcoding on a video that doesn't contain audio or on a video that doesn't contain video
 * Fix re-transcoding of video with odd resolution
 * Fix embed API with playlists
 * Fix not working P2P with permanent live
 * Fix following/fetching remote Pleroma actor
 * Prevent high Redis memory usage when having many jobs
 * Fix overall viewers stats with start/end dates
 * Remove limit of countries displayed in video/live stats


## v4.3.1

### IMPORTANT NOTES

 * If you upgrade from PeerTube **< 4.3.0**, please follow 4.3.0 IMPORTANT NOTES

### SECURITY

 * Prevent XSS in sort select on pages that list videos. Thanks to Anthony Roth who reported the vulnerability!

### Bug fixes

 * Fix broken embed player on live reload
 * Fix channel follow when manually approve instance followers is enabled
 * Fix input with number overflow on small screen
 * Fix moderation dropdown overflow on mobile
 * Clearer instance subscription page title in admin
 * Prevent "Cannot use same state" video error
 * Correctly handle RTMP streams without audio
 * Correctly process broadcast parallel job in parallel


## v4.3.0

### IMPORTANT NOTES

 * Redis **<** 5.x is not supported anymore
 * FFmpeg **<** 4.3 is not supported anymore

### Maintenance

 * Use `yt-dlp` by default instead of `youtube-dl` for new installations (because of much more dev activity)
 * Support NodeJS 18
 * Improved PeerTube logs:
    * Reduce amount of PeerTube error logs
    * Introduce `log.log_tracker_unknown_infohash` setting to disable "Unknown infoHash" warnings
    * Web browsers send their error logs to the server that writes them in its own logs. Can be disabled by `log.accept_client_log` setting
 * Introduce experimental support of [OpenTelemetry](https://opentelemetry.io/)
   * Enable metrics export using a Prometheus exporter
   * Enable tracing export using a Jaeger exporter
 * Automatically rebuild native plugin modules on NodeJS ABI change

### Docker

 * Add ability to easily use the docker compose stack on localhost

### Plugins/Themes/Embed API

  * Theme:
    * Removed unused `--secondaryColor` CSS variable
  * Add client plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:api.my-library.video-playlist-elements.list.params` & `filter:api.my-library.video-playlist-elements.list.result` [#5098](https://github.com/Chocobozzz/PeerTube/pull/5098)
    * `action:video-channel-create.init`
    * `action:video-channel-update.init` & `action:video-channel-update.video-channel.loaded`
    * `action:video-channel-videos.init` & `action:video-channel-videos.video-channel.loaded` & `action:video-channel-videos.videos.loaded`
    * `action:video-channel-playlists.init` & `action:video-channel-playlists.video-channel.loaded` & `action:video-channel-playlists.playlists.loaded`
    * `filter:share.video-embed-code.build.params` & `filter:share.video-embed-code.build.result` & `filter:share.video-playlist-embed-code.build.params` & `filter:share.video-playlist-embed-code.build.result`
    * `filter:share.video-embed-url.build.params` & `filter:share.video-embed-url.build.result` & `filter:share.video-playlist-embed-url.build.params` & `filter:share.video-playlist-embed-url.build.result`
    * `filter:share.video-url.build.params` & `filter:share.video-url.build.result` & `filter:share.video-playlist-url.build.params` & `filter:share.video-playlist-url.build.result`
    * `action:modal.share.shown`
  * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
    * `filter:job-queue.process.params` & `filter:job-queue.process.result`
    * `filter:transcoding.manual.resolutions-to-transcode.result` & `filter:transcoding.auto.resolutions-to-transcode.result`
    * `action:api.video-channel.created` & `action:api.video-channel.updated` & `action:api.video-channel.deleted`
    * `action:notifier.notification.created`
  * Add HTML placeholder (https://docs.joinpeertube.org/contribute/plugins#html-placeholder-elements):
    * `share-modal-playlist-settings` & `share-modal-video-settings`

### Features

  * :tada: Add ability for users to synchronize a remote channel [#5135](https://github.com/Chocobozzz/PeerTube/pull/5135) :tada:
    * Automatically import all videos of a remote channel in your PeerTube channel
    * PeerTube will watch for new publications and automatically import these new videos
  * UI:
    * Redesigned *Create an account* steps
    * Improved *Login* page
    * Use a lighter font color
    * Use a bigger font size
    * Don't display form errors in red while typing but only when we unfocus the input
    * Display an error message when the user is unauthorized to view a page [#5097](https://github.com/Chocobozzz/PeerTube/pull/5097)
    * Display latest upload date for captions
    * Add an information if the live will be saved as a replay when displaying live sessions
    * Move search bar at the center of the header
  * Add *Toki Pona* and *Croatian* locales in client
  * Embed:
    * Display a message and automatically start live streams in embed
    * Use the instance name instead of "PeerTube" in embed control bar
    * Reuse current watch page query parameters for embed when using OEmbed [#5023](https://github.com/Chocobozzz/PeerTube/pull/5023)
  * Instance follows:
    * Introduce a *Rejected* state for follow requests to not reprocess already rejected follow requests
    * Add bulk actions on instance following/followers ()
  * Admins:
    * Add ability to disable original resolution transcoding of the uploaded video/live stream
    * Add ability to delete a specific video file in videos overview
    * Display *Last Login* column by default in users overview
    * Remember last selected columns in users overview
    * Add ability to set a custom video import timeout
    * Add ability to set the default feed (Atom, RSS...) items count
    * Admins and moderators now bypass API rate limits
    * Add ability to list comments on local videos in comments overview
  * Limit video import resolution depending on enabled VOD transcoding resolutions
  * Store and display the uploaded video original filename [#4885](https://github.com/Chocobozzz/PeerTube/pull/4885)
  * Add *Total views* in the my channels list [#5007](https://github.com/Chocobozzz/PeerTube/pull/5007)
  * Add *Original Publication Date* video sort option [#4959](https://github.com/Chocobozzz/PeerTube/pull/4959)
  * Performance:
    * Optimized view/watching endpoint
    * Optimized video feed SQL query
    * Process images (resize, convert...) in a dedicated worker thread
    * Optimized emoji markup list rendering in client
    * Use a worker thread to send ActivityPub Broadcast requests
  * Suffix external auth username/channel name on conflict instead of throwing an exception

### Bug fixes

  * Fix users overview *Last login* sort in admin
  * More robust *move to object storage* job failure
  * Fix comment add avatar with a unauthenticated user
  * Fix fetching unlisted video in client
  * Fix comments/download enabled attributes when importing a video
  * Fix total instance views stats
  * Fix HLS player infinite buffering on seek
  * Reset table pagination on search
  * *Host* search filter can also search into channels and playlists in global search
  * Fix *My videos* invalid counter
  * Prevent error on highlighted thread
  * Fix *Jobs*, *Account blocklist* and *Server blocklist* hidden columns on Safari
  * Fix live stream max bitrate
  * Fix incompatibility with OpenSSL 3
  * Don't crash on redis connection error
  * Transcoding:
    * Fix failed transcoding with a mp3 file that contains a cover image
    * Prevent duplicated HLS playlist when running transcoding
    * Regenerate video file names when running transcoding manually
    * Prevent job failures resulting in broken videos on concurrent transcoding
    * Fix transcoding of videos with quad audio channels
  * ActivityPub
    * Fix random invalid HTTP signature generation
    * Use unique AP id for *Accept*/*Reject* activities
    * Correctly handle remote actors that don't have follow counters
    * Correctly handle unknown remote actor image size
  * Add years in graph legend when grouping video views stats by month
  * Prevent creating multiple lives when clicking multiple times on the "Go Live" button
  * Fix *undefined" resolution in player *Stats for nerds*
  * Fix not displayed error message in administrator web config
  * More robust S3 upload [#5231](https://github.com/Chocobozzz/PeerTube/pull/5231)
  * Fix broken saved live stream with only one resolution
  * Fix `removeEventListener` player embed api
  * Progressively cleanup actor images without width from the database
  * Fix broken dates on localized pages
  * Prevent job queue to be started before plugins
  * Fix old database enum names
  * Don't display remove file icon in admin videos overviews if we can't delete the file


## v4.2.2

### IMPORTANT NOTES

 * If you upgrade from PeerTube **< 4.2.0**, please follow 4.2.0 IMPORTANT NOTES

### SECURITY

 * Upgrade vulnerable server dependencies

### Bug fixes

 * Fix fast restream in permanent live
 * Fix latency mode setting when creating a live
 * Fix unique constraint tag violation when importing videos
 * Fix latest live sessions order
 * Fix server crash feed when accessing feeds that contains a live
 * Fix `false` boolean attribute (`data-is-live` etc) in custom markup


## v4.2.1

### IMPORTANT NOTES

 * If you upgrade from PeerTube **< 4.2.0**, please follow 4.2.0 IMPORTANT NOTES

### Bug fixes

 * Fix live ending job that breaks new live session
 * Fix search filters counter
 * Fix upload banner icon margin
 * Fix button icon margin
 * Fix my import expander icon that should only be displayed on import error
 * Fix select components styling inconsistency
 * Increase max watch section to avoid too much warnings in server
 * Optimize broadcast job creation
 * Optimize `View` activities delivery using a dedicated broadcast job queue that can be run in parallel
 * Fix video selection buttons placement
 * Fix searching into account blocklist
 * Fix incorrect instance stats
 * Fix broken player on ICE error
 * Relax views federation
 * Fix peertube user in docker
 * Fix playlist element federation with a deleted video


## v4.2.0

### IMPORTANT NOTES

 * **Important** You need to execute manually a migration script (can be executed after your upgrade, while your PeerTube instance is running) to generate smaller avatar miniatures:
   * Classic installation: `cd /var/www/peertube/peertube-latest && sudo -u peertube NODE_CONFIG_DIR=/var/www/peertube/config NODE_ENV=production node dist/scripts/migrations/peertube-4.2.js`
   * Docker installation: `cd /var/www/peertube-docker && docker-compose exec -u peertube peertube node dist/scripts/migrations/peertube-4.2.js`
 * **Important** SQL migrations (in particular `0685-multiple-actor-images`) can take several minutes to complete
 * **Important** You must update your nginx configuration to support video web editor: https://docs.joinpeertube.org/install/any-os#nginx
 * REST API:
   * `PUT /api/v1/videos/{id}/watching` is deprecated, use `POST /api/v1/videos/videos/{id}/views` instead: https://docs.joinpeertube.org/api-rest-reference.html#operation/addView

### Maintenance

 * Add `client.videos.resumable_upload.max_chunk_size` config option [#4857](https://github.com/Chocobozzz/PeerTube/pull/4857)
 * Add `object_storage.upload_acl` config option [#4861](https://github.com/Chocobozzz/PeerTube/pull/4861)
 * Add ability to set RTMP/RTMPS listening hostname using `rtmp.hostname`/`rtmps.hostname` and public RTMP/RTMPS hostname using `rtmp.public_hostname`/`rtmps.public_hostname`
 * Removed `best` default trending algorithm. It is automatically used if using `hot` algorithm with a logged in user

### Docker

 * Use NodeJS 16 in PeerTube docker image: administrators may have to reinstall PeerTube plugins that use native NodeJS dependencies
 * Support readonly tmp directory (if you want to use `tmp` directory as a volume)

### Plugins/Themes/Embed API

 * Theme:
   * Add `--mainBackgroundHoverColor` and `--greySecondaryBackgroundColor` CSS variables
 * Add server plugin hooks
   * `filter:api.video-playlist.videos.list.params` and `filter:api.video-playlist.videos.list.result`
 * Support `getSettings()`, `isLoggedIn()` and `getAuthHeader()` client plugin helpers in embed
 * Player URL query parameters:
   * Support `controlBar=0` to hide player control bar. See [the documentation](https://docs.joinpeertube.org/api/embed-player#url-parameters) for more information

### Features

 * :tada: Add video edition from the PeerTube web interface :tada:
   * Cut the video (set a new start/new end)
   * Add an intro at the beginning and/or an outro at the end of the video
   * Add an icon/watermark in the top right corner of the video
   * PeerTube will automatically transcode the new video and replace the original one
   * :sparkles: *Funded by "la Direction du numérique du Ministère de l'Éducation Nationale, de la Jeunesse et des Sports"* :sparkles:
 * :tada: Add advanced statistics of a specific video :tada:
   * Provide *Average watch time*, *Total watch time* and *Peak viewers* video statistics
   * Display total viewers, aggregated watch time and audience retention in interactive time series graphs
   * Display viewer countries in bar chart if not disabled by admins
   * :sparkles: *Funded by HowlRound Theatre Commons at Emerson College* :sparkles:
 * :tada: Add latency setting support for lives (small latency without P2P or high latency to increase P2P ratio) :tada:
 * :tada: Add ability to save a replay of every streaming session of a permanent live :tada:
   * :sparkles: *Funded by HowlRound Theatre Commons at Emerson College* :sparkles:
 * Add simple subtitle edition from video captions tab in video edition form [#4666](https://github.com/Chocobozzz/PeerTube/pull/4666)
 * Display live streaming sessions details in permanent live information modal
 * Add ability to also mute users when banning them [#4660](https://github.com/Chocobozzz/PeerTube/pull/4660)
 * UI improvements:
   * Add ability for admins to display author avatar in video miniatures [#4639](https://github.com/Chocobozzz/PeerTube/pull/4639) [#4823](https://github.com/Chocobozzz/PeerTube/pull/4823)
   * Display author avatar in embed
   * Move admin comments list in *Overviews* menu
   * Add a *Refresh* button to admin comments list
   * Add ability to sort videos by total views
 * Add *Persian* locale support
 * Add previous page redirection support on external auth login
 * Support proxy for object storage [#4973](https://github.com/Chocobozzz/PeerTube/pull/4973)
 * Add "Only display embed URL" checkbox in share modal

### Bug fixes

 * Video uploads fixes:
    * Fix invalid token during long uploads
    * Fix upload on server with a slow disk
    * Fix upload of some videos with unknown duration (`.m2v` for example)
    * Fix 2 hours limit on uploads
    * Fix upload page title [#4904](https://github.com/Chocobozzz/PeerTube/pull/4904)
    * Fix video upload with some characters in filename
    * Fix `.ac3` and `.mts` upload on some OS
 * Fix avatar with account username starting with a number
 * Fix client html cache on theme update
 * Disallow unlisted video indexation
 * Allow oembed to fetch unlisted videos
 * Stop removing remote Mastodon rates
 * Fix email links displayed twice in text version
 * Fix user quota inconsistencies in admin when users use lives
 * Fix admin instance following list when sorting by *Redundancy allowed*
 * More reliable object storage upload when using multipart [#4903](https://github.com/Chocobozzz/PeerTube/pull/4903)
 * Correctly handle HTTP signature draft 11 requests (without `date` header but with `(created)`)
 * Fix `ctrl + 0-9` player hotkeys conflicting with web browser hotkeys


## v4.1.1

### Security

 * Strip EXIF data when processing images

### Docker

 * Fix videos import by installing python 3
 * Install `git` package (may be needed to install some plugins)

### Bug fixes

 * Fix error when updating a live
 * Fix performance regression when rendering HTML and feeds
 * Fix player stuck by HTTP request error


## v4.1.0

### IMPORTANT NOTES

 * PeerTube does not support NodeJS 12 anymore

### Plugins/Themes/Embed API

 * Introduce ability for plugins to create client pages: https://docs.joinpeertube.org/contribute/plugins#create-client-page
 * Plugins that register custom video fields can choose in which tab they want to display them and can report errors: https://docs.joinpeertube.org/contribute/plugins#add-custom-fields-to-video-form
 * Add new client plugin id selectors
   * Add `#plugin-selector-about-instance-moderation`, `#plugin-selector-about-instance-other-information`, `#plugin-selector-about-instance-features`, `#plugin-selector-about-instance-statistics`, `#plugin-selector-about-menu-instance`, `#plugin-selector-about-menu-peertube`, `#plugin-selector-about-menu-network` in about page [#4597](https://github.com/Chocobozzz/PeerTube/pull/4597)
   * Add `#plugin-selector-menu-user-dropdown-language-item` in menu [#4597](https://github.com/Chocobozzz/PeerTube/pull/4597)
 * Add client plugin hooks
   * `filter:login.instance-about-plugin-panels.create.result` and `filter:signup.instance-about-plugin-panels.create.result` to add custom instance information in login/signup pages
 * Add server plugin hooks
   * `filter:api.server.stats.get.result`
   * `filter:api.video.upload.video-attribute.result`, `filter:api.video.import-url.video-attribute.result`, `filter:api.video.import-torrent.video-attribute.result`, `filter:api.video.live.video-attribute.result` when creating a video object
   * `action:api.video-caption.created` and `action:api.video-caption.deleted` [#4650](https://github.com/Chocobozzz/PeerTube/pull/4650)
 * Server helpers
   * `videos.getFiles(videoId: number)` to list video files (webtorrent, hls and thumbnail files)
   * `videos.ffprobe(path: string)` to get `ffprobe` JSON result
 * Publish [@peertube/peertube-type](https://www.npmjs.com/package/@peertube/peertube-types) NPM module that can be used by TypeScript plugins
 * Add ability to disable P2P in embed using `p2p` query parameter in embed URL

### Maintenance

 * REST API
   * Deprecate `webTorrentEnabled` in favour of `p2pEnabled` for user model
   * Add ability to pause/resume the job queue
 * Also publish stable releases on https://builds.joinpeertube.org/release
 * Add ability for admins to specify `youtube-dl`/`yt-dlp` python binary path [#4706](https://github.com/Chocobozzz/PeerTube/pull/4706)
 * PeerTube server startup is faster

### Security

  * Check video privacy before listing or accepting captions, comments or rates
  * Check video import target URL does not resolve to internal IP. This technique has some limits so if you have private HTTP services on your server/network publicly accessible, we recommend to use a proxy or a dedicated interface for PeerTube

### CLI tools

 * Also remove HLS files when using `prune-storage` script
 * Support `--plugin-version` option when installing a plugin [#4599](https://github.com/Chocobozzz/PeerTube/pull/4599)

### Features

 * :tada: Player improvements
   * Increase control bar size on desktop & mobile
   * Add overlay on tap to easily play/pause the video on mobile
   * Automatically move to landscape when full screen a video on mobile
   * Add fast forward/rewind on double tap on mobile
   * Cleanup, fix and add player hotkeys
   * Keep control bar displayed when settings panel is opened
   * Faster hiding transition for control bar
   * Stop confusing *peer* indication in control bar when p2p is disabled
   * Try to fast forward video on HLS decode error
 * :tada: More admin customizations
   * Specify default *Publish* video attributes (download enabled, comments enabled, privacy, licence)
   * Choose to automatically redirect users on the external auth platform on login button click
   * Set default P2P policy for the player
 * Search improvements
   * Add *Result type* filter in search (videos, channels or playlists)
   * Display only video results when searching on video metadata (tags, categories etc)
 * Video imports
   * Users can cancel and delete video imports
   * Add ability to filter video imports by target URL
 * Add ability for users to delete individual elements in videos history
 * Show date and views counter in playlist element miniature [#4396](https://github.com/Chocobozzz/PeerTube/issues/4396)
 * Add *norsk* locale support
 * Check mute status and display mute badges in channel and account pages
 * Add *No linguistic content* video language option [#4631](https://github.com/Chocobozzz/PeerTube/pull/4631)
 * Don't send notifications to admins/moderators if an admin/moderator reported an abuse
 * Add ability for moderators/admins to edit any channel [#4608](https://github.com/Chocobozzz/PeerTube/pull/4608)
 * Add a refresh button to admin videos overview page [#4753](https://github.com/Chocobozzz/PeerTube/pull/4753)
 * Add *Official* badge to official plugins in admin plugin pages
 * Automatically clean unavailable remote ActivityPub resources
 * Media RSS feed displays video file as default enclosure instead of torrent
 * Use white background for PeerTube icons (instead of transparency)
 * Show private badge for private videos in playlists [#4767](https://github.com/Chocobozzz/PeerTube/pull/4767)

### Bug fixes

 * Fix weird `require` bug on plugin upgrade
 * Fix plugin storage return value when storing a JSON array [#4640](https://github.com/Chocobozzz/PeerTube/pull/4640)
 * Decrease delay to cleanup resumable uploads (to 1 hour)
 * Update torrent metadata on video update
 * Fix HLS player with videos that have stream duration inconsistencies
 * Fix player crash if the video contains only audio resolution
 * Fix ffmpeg crash when using a transcoding plugin encoder that doesn't support PeerTube B-frame strategy
 * Fix transcoding failure for audio only uploads
 * Don't run HLS transcoding when running manually WebTorrent transcoding from the admin
 * Don't run audio transcoding with video only file
 * Correctly send new HLS files after re-transcoding to object storage
 * Fix stuck state when move transcoding job failed
 * Correctly display internal videos of internal subscriptions
 * Correctly display all videos history to users
 * Fix video upload with big preview file
 * Fix description/comment timestamp click of external video
 * Add missing `mediaType` information to AP objects
 * Fix abuse list crash on deleted reporter account
 * Convert markdown to HTML/plain text for RSS feeds
 * Search on tags is now case insensitive
 * Forbid comments/captions listing of private/internal videos
 * Prevent video import on non unicast ips
 * Improve markdown to plain text converter, especially when handling lists
 * Fix scheduled publication on upload
 * Fix youtube-dl max buffer size error
 * Hide remote subscribe if user is logged in
 * Fix video file `storage` column inconsistency


## v4.0.0

### IMPORTANT NOTES

 * **Important** You need to execute manually a migration script (can be executed after your upgrade, while your PeerTube instance is running) to migrate HLS files name:
   * Classic installation: `cd /var/www/peertube/peertube-latest && sudo -u peertube NODE_CONFIG_DIR=/var/www/peertube/config NODE_ENV=production node dist/scripts/migrations/peertube-4.0.js`
   * Docker installation: `cd /var/www/peertube-docker && docker-compose exec -u peertube peertube node dist/scripts/migrations/peertube-4.0.js`
 * **Important** We fixed configuration inconsistencies and added some keys. **You must change/add them in your production.yaml**
   * `log.rotation.maxFileSize` becomes `log.rotation.max_file_size`
   * `log.rotation.maxFiles` becomes `log.rotation.max_files`
   * `log.anonymizeIP` becomes `log.anonymize_ip`
   * Removed `import.http.proxy` configuration: use `HTTP_PROXY` and `HTTPS_PROXY` environment variables instead
   * Added `storage.bin` in configuration file
 * REST API: Deprecate `filter` videos list query parameter in favour of `isLocal` and `include`
 * PeerTube **is compatible** with ffmpeg 4.4.1 but **is not compatible** with ffmpeg 4.4.0
 * Removed deprecated `/static/torrents` route
 * We changed the live `views` and `viewers` system, that could lead to federation inconsistencies with instances < 4.0.0 for these specific counters

### Maintenance

 * Add ability for sysadmins to disable web configuration edition [#4315](https://github.com/Chocobozzz/PeerTube/pull/4315)
 * YoutubeDL:
   * Support [yt-dlp](https://github.com/yt-dlp/yt-dlp/) (recommended due to unmaintained [youtube-dl](https://github.com/ytdl-org/youtube-dl))
   * Add ability to set release URL in configuration
 * Add ability to override `default-playlist.png`, `default-avatar-account.png`, `default-avatar-video-channel.png` using `storage.client_overrides` configuration [#4392](https://github.com/Chocobozzz/PeerTube/pull/4392)

### Plugins/Themes/Embed API

*Documentation: https://docs.joinpeertube.org/api/plugins*

 * Add client plugin hooks:
   * `filter:api.video-watch.video-playlist-elements.get.params` and `filter:api.video-watch.video-playlist-elements.get.result` [#4387](https://github.com/Chocobozzz/PeerTube/pull/4387)
 * Introduce plugin id selectors: https://docs.joinpeertube.org/contribute/plugins#plugin-selector-on-html-elements
   * Add `#plugin-selector-login-form` to login form

### Docker

 * We now use Bullseye for Docker images, so the image name changed:
   * `production-buster` becomes `production-bullseye`
   * `v4.x.x-buster` becomes `v4.x.x-bullseye`
 * Allow configuration to be static/readonly [#4315](https://github.com/Chocobozzz/PeerTube/pull/4315)

### CLI tools

 * Add [create-move-video-storage-jobs](https://docs.joinpeertube.org/maintain/tools#create-move-video-storage-jobjs) script to move local video files in object storage [#4481](https://github.com/Chocobozzz/PeerTube/pull/4481)
 * Removed `peertube-repl` and `peertube-watch` scripts
 * Apply import interval only when reasonable [#4552](https://github.com/Chocobozzz/PeerTube/pull/4552)

### Features

 * :tada: Add videos overview in admin
   * List all available videos on the instance
   * Display video information summary: file type, file size, privacy, state, embed...
   * Many filters available: videos with/without HLS/WebTorrent, remote/local videos, exclude muted accounts...
   * Run WebTorrent/HLS transcoding
   * Remove WebTorrent/HLS video files
   * Bulk actions: remove, block, run transcoding, delete video files...
 * Correctly generate thumbnails/previews for portrait videos
 * Keep input image ratio for banners, avatars, thumbnails...
 * Support 144p transcoding [#4492](https://github.com/Chocobozzz/PeerTube/pull/4492)
 * Support RTMPS
 * UI:
   * Live:
      * Specify live type at first step
      * Improve *Permanent live* label using *Recurring live* expression
    * Clearer moderation dropdowns using section titles
    * Improve admin tables responsive
    * Add warning when trying to share a private playlist/video [#4469](https://github.com/Chocobozzz/PeerTube/pull/4469)
    * Change *Sort by views* to *Sort by recent views* [#4483](https://github.com/Chocobozzz/PeerTube/pull/4483)
    * Add *Next video to be played* in watch page if autoplay is enabled [#4497](https://github.com/Chocobozzz/PeerTube/pull/4497)
    * Add embed preview in share modal
    * Add user username in modal when deleting a user
    * Add video name in modal when blocking/removing a video
    * Improve notification settings organization
 * Video/live views:
   * Add ability for admins to change local buffer update interval
   * Add ability for admins to change view expiration for a specific IP
   * Introduce `viewers` attribute for live videos and reduce delay to see `viewers` update in the interface
   * Take into accounts `views` created during the live when saving replay
 * Add markdown support for playlist description [#4489](https://github.com/Chocobozzz/PeerTube/pull/4489)
 * Improve video playback when having invalid redundancy URLs
 * Load video resolutions before video starts in player settings menu
 * Optimize federation:
   * Correctly set HTTP request timeout
   * Process slow/bad targets in a dedicated queue
   * Optimize ActivityPub outbox fetch
 * Automatically update `publishedAt` attribute when re-streaming in a permanent live
 * Add ability for users to view their followers
 * Add ability for users to filter their videos per channel
 * Add ability for admins to show author display name instead of username in video miniatures [#4422](https://github.com/Chocobozzz/PeerTube/pull/4422)
 * Add ability for admins to filter logs by tags
 * Add ability for admins to configure per user channels limit [#4491](https://github.com/Chocobozzz/PeerTube/pull/4491)
 * Add available instance themes and plugins in `/about/peertube` page
 * Remove contributors list from `/about/peertube` since some contributors don't want their name to be displayed on unknown PeerTube instances
 * Add *Transcoding failed* video state [#4525](https://github.com/Chocobozzz/PeerTube/pull/4525)
 * Add ability to make a search using a URL containing query parameters
 * Optimize *channel with video* component in homepage

### Bug fixes

 * Alert user when aborting video upload
 * Fix youtube-dl update with proxy
 * Fix *My videos* search on page refresh
 * Fix homepage request error when having many elements (channels, videos...)
 * Prevent multiple post-process triggering of upload-resumable [#4175](https://github.com/Chocobozzz/PeerTube/pull/4175)
 * Fix remote interaction on remote content
 * Fix HLS transcoding job when running `create-transcoding-job` CLI
 * Fix import error log on failed import
 * Fix transcoding with very low input bitrate
 * Update `updatedAt` video attribute on thumbnail update
 * Fix local video concurrent update
 * Fix redundancy error when PeerTube tries to extend/remove redundancy
 * Fix account switch in account channels page
 * Hide job progress information for jobs that don't support it
 * Fix player settings menu keyboard navigation
 * Fix player placeholder width
 * Fix playlist miniature size with big description
 * Correctly escape meta tags
 * Fix audio upload client bug if not enabled by instance
 * Add header Vary Accept-Language [#4588](https://github.com/Chocobozzz/PeerTube/pull/4588)
 * Fix additional extensions admin config description
 * Fix upload of video with long filename
 * Fix pending transcoding counter with failed job
 * Fix client header search on ios
 * Fix iframe attribute `allow-popups` for oembed
 * Fix theme update when logged in
 * Fix homepage title


## v3.4.1

### Bug fixes

 * Fix broken PeerTube when cookies are disabled or if the embed iframe does not have appropriate options
 * Fix search by channel's handle with an handle containing the local host
 * Don't display autoblock message in upload page it is not enabled by the admin
 * Don't index `/about/peertube` page
 * Correctly handle OEmbed with an URL containing query parameters
 * More robust youtube-dl thumbnail import
 * Don't send a new video notification when using create transcoding CLI script


## v3.4.0

### IMPORTANT NOTES

 * **Important:** Due to a bug in ffmpeg, PeerTube is not compatible with ffmpeg 4.4. See https://github.com/Chocobozzz/PeerTube/issues/3990
 * **Debian Bullseye admins:** Debian Bullseye removed `python` binary/link in favour of explicit `python2`/`python3` binaries. But `youtube-dl` used by PeerTube needs it so you'll have to install [python-is-python2](https://packages.debian.org/bullseye/python-is-python2) or [python-is-python3](https://packages.debian.org/bullseye/python-is-python3) **before** upgrading PeerTube
 * PeerTube now supports NodeJS 16

### Plugins/Themes/Embed API

*Documentation: https://docs.joinpeertube.org/api/plugins*

 * Server helpers
   * **Deprecate** `videoLanguageManager.addLanguage` and `videoLanguageManager.deleteLanguage`: use `videoLanguageManager.addConstant` and `videoLanguageManager.deleteConstant` instead
   * **Deprecate** `videoCategoryManager.addCategory` and `videoCategoryManager.deleteCategory`: use `videoCategoryManager.addConstant` and `videoCategoryManager.deleteConstant` instead
   * **Deprecate** `videoLicenceManager.addLicence` and `videoLicenceManager.deleteLicence`: use `videoLicenceManager.addConstant` and `videoLicenceManager.deleteConstant` instead
   * **Deprecate** `videoPrivacyManager.deletePrivacy`: `videoPrivacyManager.deleteConstant` instead
   * **Deprecate** `playlistPrivacyManager.deletePlaylistPrivacy`: `playlistPrivacyManager.deleteConstant` instead
   * Introduce `.getConstantValue()`, `.getConstants()` and `.resetConstants()` for `videoLanguageManager`, `videoCategoryManager`, `videoLicenceManager`, `videoPrivacyManager` and `playlistPrivacyManager`
 * Add server plugin hooks:
   * `filter:api.overviews.videos.list.params` and `filter:api.overviews.videos.list.result`

### Custom markup API

*Documentation: https://docs.joinpeertube.org/api/custom-client-markup*

 * Add ability to only display VOD or live videos in `<peertube-videos-list>` element
 * `<peertube-container>` fills all available width. Can be changed using `data-justify-content` attribute

### Maintenance

 * Remove `StandardOutput` and `StandardError` settings from systemd service template [#4300](https://github.com/Chocobozzz/PeerTube/pull/4300)
 * Use random UUIDs for video, torrent and streaming playlist files
   * Filename is regenerated when the file content changes: allows admins to use aggressive caching

### CLI tools

 * Remove unmaintened `optimize-old-videos.js` script
 * Add short UUID support in video scripts

### Features

 * :tada: Add video filters to common video pages (account videos, channel videos, recently added/local/trending videos...)
   * Change video sort (recently added, hot, views...)
   * Only display live/VOD videos
   * Filter by languages/categories
   * Hide or display sensitive content
   * Choose to display all videos or only local videos
 * :tada: **Beta:** Add support for saving video files in object storage [#4290](https://github.com/Chocobozzz/PeerTube/pull/4290)
   * Check the documentation: https://docs.joinpeertube.org/admin/remote-storage
 * :tada: Add ability for instances to follow any actor (so specific accounts and channels)
 * Updated HLS.js (library to play HLS playlists in PeerTube player) to V1:
   * Remember last bandwidth to prevent resolution change at the beginning of the video
   * Automatically downgrade resolution if bandwidth is too low
   * Add latency metric for live videos in stats for nerd card
   * Immediate quality change when the user clicks on a specific resolution
 * Add ability to search by PeerTube host in search filters
 * Disallow search engine indexation of remote channels/accounts
 * Transcoding:
   * Improve bitrate calculation using "bit per pixel" method
   * Limit live bitrate to input bitrate
 * Accessibility/UI:
   * Alert user for low quota and video auto-block on upload page [#4336](https://github.com/Chocobozzz/PeerTube/pull/4336)
   * Display a modal when logged in to explain why and where set up the account profile [#4352](https://github.com/Chocobozzz/PeerTube/pull/4352)
   * Display messages to inform why and where set up channels in *My library* pages [#4352](https://github.com/Chocobozzz/PeerTube/pull/4352)
   * Display a warning when using capitalized letter for the email/username in the login form
   * Display a message in embed on unsupported web browser
 * Support out proxy using env variables (`HTTP_PROXY` and `HTTPS_PROXY`) [#4346](https://github.com/Chocobozzz/PeerTube/pull/4346)
 * Support *Latin* language for videos

### Bug fixes

 * Fix PeerTube button link in embed
 * Don't remove existing redundancies on host redundancy update
 * Remove thumbnail flash when autoplay is enabled in embed
 * Fetch data in bulk for the homepage, fixing API rate limit errors
 * Fix channel name validator consistency between client and server
 * Fix resumable upload without preview file in the body
 * Fix redundancy of big HLS files
 * Fix stats for nerd card label width
 * Fix stats for nerd card resolution
 * Fix uploading videos with empty tags in CLI tools
 * Fix HLS player on non HTTPS instances
 * Hide schedule privacy if private was removed by a plugin
 * Fix moderation embeds
 * Fix description timestamp click
 * Fix privacy descriptions
 * Safer avatar, banner and video preview
 * Fix broken delete buttons of admin federation lists [#4378](https://github.com/Chocobozzz/PeerTube/pull/4378)
 * More robust webtorrent redundancy download
 * Fix hls redundancy in pruning script
 * Fix compat' with old web browsers (Pale Moon, Safari 11, iOS 11, old webkit...))
 * Fix silent 500 after resumable upload
 * Fix HTML config injection with custom HTML/CSS
 * Fix video upload on iOS


## v3.3.0

### IMPORTANT NOTES

 * **Important:** v3.2.0 introduced a `pg_dump` export bug in the auto upgrade script. v3.2.1 fixed this bug. To upgrade from v3.2.**0**:
   * You can upgrade manually https://docs.joinpeertube.org/install/any-os#manually
   * Or you can apply the changes introduced in this commit: https://github.com/Chocobozzz/PeerTube/commit/86dc0b9cc9374cba7548bb613ff43d92f90570a8 and then use the auto upgrade script
 * **Important:** Due to a bug in ffmpeg, PeerTube is not compatible with ffmpeg 4.4. See https://github.com/Chocobozzz/PeerTube/issues/3990


### Maintenance

 * Increase max image/caption/torrent upload size to `4MB`. You need to update your nginx configuration to handle this change
 * Increase fetcher job concurrency to `3`

### Docker

 * Support log level env parameter `PEERTUBE_LOG_LEVEL` [#4149](https://github.com/Chocobozzz/PeerTube/pull/4149)

### Plugins/Themes/Embed API

 * Add client helpers:
   * `getBaseRouterRoute()` [#4153](https://github.com/Chocobozzz/PeerTube/pull/4153)
 * Add client plugin hooks (https://docs.joinpeertube.org/api/plugins):
   * `filter:left-menu.links.create.result` to add/remove left menu links
   * `filter:internal.player.videojs.options.result` to filter options sent to videojs player [#4126](https://github.com/Chocobozzz/PeerTube/pull/4126)
 * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
   * `action:api.video-playlist-element.created`


### Features

 * :tada: Add ability to create a custom homepage using HTML, markdown and [custom HTML tags](https://docs.joinpeertube.org/api/custom-client-markup) [#4007](https://github.com/Chocobozzz/PeerTube/pull/4007)
 * :tada: Add ability to search playlists in PeerTube instance and [SepiaSearch](https://sepiasearch.org/)
 * :tada: Shorter public URLs (old URLs are still supported):
   * Handle short UUID (`8r4jooaQpHp8tw1E1qpSeYq` instead of `3caf7bea-5ceb-4959-81a0-b44d184e897c`) for playlists and videos
   * Use `/w/:id` instead of `/videos/watch/:id` and `/w/p/:id` instead of `/videos/watch/playlist/:id`
   * Use `/a/:accountName` instead of `/accounts/:accountName` and `/c/:channelName` instead of `/video-channels/:channelName` [#4009](https://github.com/Chocobozzz/PeerTube/pull/4009)
   * Provide `/@:username` page that automatically redirect to the account or channel page [#4009](https://github.com/Chocobozzz/PeerTube/pull/4009)
 * :tada: Add RTL layout support
 * Add ability to use HTML, markdown and [custom HTML tags](https://docs.joinpeertube.org/api/custom-client-markup) in instance description
 * Default to dark theme (if available) if requested by the web browser
 * Add ability for admins to configure minimum age required in signup page [#4010](https://github.com/Chocobozzz/PeerTube/pull/4010)
 * Use a dedicated URL for each tab in publish page
 * Add ability to prefill contact form using query parameters in URL [#4161](https://github.com/Chocobozzz/PeerTube/pull/4161)
 * Accessibility/UI:
   * Show logo in mobile view [#4141](https://github.com/Chocobozzz/PeerTube/pull/4141)
   * Improve download modal to download video subtitles
   * Better error message when trying to import a torrent containing multiple files
 * REST API errors:
   * Use [RFC 7807](https://datatracker.ietf.org/doc/html/rfc7807) format to display errors [#4143](https://github.com/Chocobozzz/PeerTube/pull/4143)
   * Improve date format error messages
   * Improve video name and tag error messages
 * Performance:
   * Use raw SQL to fetch a video from database (~ latency / 2)
   * Inject server config in HTML
   * Speed up client plugin loading
   * Cache refresh actor promises
   * Optimize activity pub video update
   * Relax some database transactions
   * Use an internal cache for DNS resolution.
   This should speed up federation and fix weird acquire timeouts in sequelize pool (causing slowness in the client interface)

### Bug fixes

 * Fix video upload with a capitalized extension
 * Fix "height not divisible by 2" ffmpeg error
 * Don't count deleted comment for replies
 * Fix UI bug when a plugin deleted the public privacy setting [#4163](https://github.com/Chocobozzz/PeerTube/pull/4163)
 * Fix `player.getResolutions()` embed API when the video is has not been played yet
 * Fix live placeholder image aspect ratio in theatre mode
 * Fix plugin modal/notifier
 * Fix some 404 errors for remote avatar
 * Fix daily quota display
 * Fix ownership change with a live video
 * Correctly handle broken plugin install
 * Fix channel deletion when it has videos
 * Force TLS for webfinger in production
 * Correctly support `wav` mimetype
 * Fix default video privacy when plugins deleted private video privacy
 * Fix subscribe hotkey
 * Fix HTTP fallback with a video that does not have webtorrent files
 * Fill video information when importing a peertube video


## v3.2.1

### IMPORTANT NOTES

 * **Important:** v3.2.0 introduced a `pg_dump` export bug in the auto upgrade script. To upgrade from v3.2.0:
   * You can upgrade manually https://docs.joinpeertube.org/install/any-os#manually
   * Or you can apply the changes introduced in this commit: https://github.com/Chocobozzz/PeerTube/commit/86dc0b9cc9374cba7548bb613ff43d92f90570a8 and then use the auto upgrade script

### Bug fixes

 * Fix create account button style
 * Fix auto upgrade script
 * Fix live image aspect ratio in theatre mode


## v3.2.0

### IMPORTANT NOTES

 * **Important:** You must update your nginx configuration to add the `upload-resumable` endpoint: https://github.com/Chocobozzz/PeerTube/blob/develop/support/nginx/peertube#L81
 * **Important:** Due to a bug in ffmpeg, PeerTube is not compatible with ffmpeg 4.4. See https://github.com/Chocobozzz/PeerTube/issues/3990
 * **Important:** Drop NodeJS 10 support
 * PeerTube is not compatible with NodeJS 16 yet
 * By default, HLS transcoding is now enabled and webtorrent is disabled. We suggest you to reflect this change.
 See [the documentation](https://docs.joinpeertube.org/admin/configuration#webtorrent-transcoding-or-hls-transcoding) for more information
 * PeerTube client now displays bigger video thumbnails.
 To fix old thumbnails quality, run `regenerate-thumbnails` script after your PeerTube upgrade: https://docs.joinpeertube.org/maintain/tools#regenerate-thumbnailsjs

### Docker

 * Support SSL database env parameter [#4114](https://github.com/Chocobozzz/PeerTube/pull/4114)

### Maintenance

 * Support `X-Frame-Options` header, enabled by default in the configuration
 * Directly use `node` in [systemd template](https://github.com/Chocobozzz/PeerTube/blob/develop/support/systemd/peertube.service)
 * Check ffmpeg version at PeerTube startup
 * Add `upload-resumable` nginx endpoint: https://github.com/Chocobozzz/PeerTube/blob/develop/support/nginx/peertube#L81

### CLI tools

 * Add `regenerate-thumbnails` script to regenerate thumbnails of local videos

### Plugins/Themes/Embed API

 * Theme:
   * `--submenuColor` becomes `--submenuBackgroundColor`
 * Support HTML placeholders for plugins. See [the documentation](https://docs.joinpeertube.org/contribute/plugins#html-placeholder-elements) for more information
   * `player-next` next to the PeerTube player
 * Support storing files for plugins in a dedicated directory. See [the documentation](https://docs.joinpeertube.org/contribute/plugins#storage) for more information
 * Transcoding:
   * Add `inputOptions` option support for transcoding profile [#3917](https://github.com/Chocobozzz/PeerTube/pull/3917)
   * Add `scaleFilter.name` option support for transcoding profile [#3917](https://github.com/Chocobozzz/PeerTube/pull/3917)
 * Plugin settings:
   * Add ability to register `html` and `select` setting
   * Add ability to hide a plugin setting depending on the form state
 * Plugin form fields (to add inputs to video form...):
   * Add ability to hide a plugin field depending on the form state using `.hidden` property
 * Add client helpers:
   * `getServerConfig()`
   * `getAuthHeader()`
 * Add server helpers:
   * `config.getServerConfig()`
   * `plugin.getBaseStaticRoute()`
   * `plugin.getBaseRouterRoute()`
   * `plugin.getDataDirectoryPath()`
   * `user.getAuthUser()`
 * Add client plugin hooks (https://docs.joinpeertube.org/api/plugins):
   * `action:modal.video-download.shown`
   * `action:video-upload.init`
   * `action:video-url-import.init`
   * `action:video-torrent-import.init`
   * `action:go-live.init`
   * `action:auth-user.logged-in` & `action:auth-user.logged-out`
   * `action:auth-user.information-loaded`
   * `action:admin-plugin-settings.init`
 * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
   * `filter:api.download.video.allowed.result` & `filter:api.download.torrent.allowed.result` to forbid download
   * `filter:html.embed.video-playlist.allowed.result` & `filter:html.embed.video.allowed.result` to forbid embed
   * `filter:api.search.videos.local.list.params` & `filter:api.search.videos.local.list.result`
   * `filter:api.search.videos.index.list.params` & `filter:api.search.videos.index.list.result`
   * `filter:api.search.video-channels.local.list.params` & `filter:api.search.video-channels.local.list.result`
   * `filter:api.search.video-channels.index.list.params` & `filter:api.search.video-channels.index.list.result`

### Features

 * :tada: More robust uploads using a resumable upload endpoint [#3933](https://github.com/Chocobozzz/PeerTube/pull/3933)
 * Accessibility/UI:
   * :tada: Redesign channel and account page
   * :tada: Increase video miniature size
   * :tada: Add channel banner support
   * Use a square avatar for channels and a round avatar for accounts
   * Use account initial as default account avatar [#4002](https://github.com/Chocobozzz/PeerTube/pull/4002)
   * Prefer channel display in video miniature
   * Add *support* button in channel page
   * Set direct download as default in video download modal [#3880](https://github.com/Chocobozzz/PeerTube/pull/3880)
   * Show less information in video download modal by default [#3890](https://github.com/Chocobozzz/PeerTube/pull/3890)
   * Autofocus admin plugin search input
   * Add `1.75` playback rate to player [#3888](https://github.com/Chocobozzz/PeerTube/pull/3888)
   * Add `title` attribute to embed code [#3901](https://github.com/Chocobozzz/PeerTube/pull/3901)
   * Don't pause player when opening a modal [#3909](https://github.com/Chocobozzz/PeerTube/pull/3909)
   * Add link below the player to open the video on origin instance [#3624](https://github.com/Chocobozzz/PeerTube/issues/3624)
 * Notify admins on new available PeerTube version
 * Notify admins on new available plugin version
 * Sort channels by last uploaded videos
 * Video player:
   * Add loop toggle to context menu [#3949](https://github.com/Chocobozzz/PeerTube/pull/3949)
   * Add icons to context menu [#3955](https://github.com/Chocobozzz/PeerTube/pull/3955)
   * Add a *Previous* button in playlist watch page [#3485](https://github.com/Chocobozzz/PeerTube/pull/3485)
   * Automatically close the settings menu when clicking outside the player
   * Add "stats for nerds" panel in context menu [#3958](https://github.com/Chocobozzz/PeerTube/pull/3958)
 * Add channel and playlist stats to stats endpoint [#3747](https://github.com/Chocobozzz/PeerTube/pull/3747)
 * Support `playlistPosition=last` and negative index (`playlistPosition=-2`) URL query parameters for playlists [#3974](https://github.com/Chocobozzz/PeerTube/pull/3974)
 * My videos:
   * Add ability to sort videos (publication date, most viewed...)
   * Add ability to only display live videos
 * Automatically resume videos for non logged-in users [#3885](https://github.com/Chocobozzz/PeerTube/pull/3885)
 * Admin plugins:
   * Show a modal when upgrading a plugin to a major version
   * Display a setting button after plugin installation
 * Add ability to search live videos
 * Use bigger thumbnails for feeds
 * Parse video description markdown for Opengraph/Twitter/HTML elements
 * Open the remote interaction modal when replying to a comment if we are logged-out
 * Handle `.srt` captions with broken durations
 * Performance:
   * Player now lazy loads video captions
   * Faster admin table filters
   * Optimize feed endpoint

### Bug fixes

 * More robust comments fetcher of remote video
 * Fix database ssl connection
 * Remove unnecessary black border above and below video in player [#3920](https://github.com/Chocobozzz/PeerTube/pull/3920)
 * Reduce tag input excessive padding [#3927](https://github.com/Chocobozzz/PeerTube/pull/3927)
 * Fix disappearing hamburger menu for narrow screens [#3929](https://github.com/Chocobozzz/PeerTube/pull/3929)
 * Fix Youtube subtitle import with some languages
 * Fix transcoding profile update in admin config
 * Fix outbox fetch with subtitled videos
 * Correctly unload a plugin on update/uninstall [#3940](https://github.com/Chocobozzz/PeerTube/pull/3940)
 * Ensure to install plugins that are supported by PeerTube
 * Fix welcome/warning modal displaying twice
 * Fix h265 video import using CLI
 * Fix context menu when watching a playlist
 * Fix transcoding job priority preventing video publication when there are many videos to transcode
 * Fix remote account/channel "joined at"
 * Fix CLI plugins list command options [#4055](https://github.com/Chocobozzz/PeerTube/pull/4055)
 * Fix HTTP player defaulting to audio resolution
 * Logger warning level is "warn"
 * Fix default boolean plugin setting [#4107](https://github.com/Chocobozzz/PeerTube/pull/4107)
 * Fix duplicate ffmpeg preset option for live
 * Avoid federation error when file has no torrent file
 * Fix local user auth select
 * Fix live ending banner display
 * Fix redundancy max size
 * Fix broken lives handling



## v3.1.0

### IMPORTANT NOTES

 * **Important:** Drop PostgreSQL 9.6 support
 * **Important:** Deprecate NodeJS 10
 * Support NodeJS 14 and 15
 * Remove ES5 module support (breaks compatibility with web browsers we didn't support)
 * PeerTube releases now contain client source maps helping client debugging (for developers and admins).
 It's the reason why the release size is bigger (we think it's worth it)
 * Remove deprecated static routes (`/static/avatars/`, `/static/previews/` and `/static/video-captions/`)
 * PeerTube now uses a unique name for thumbnails, previews and captions allowing to correctly cache these resources.
 It could break some third party clients that guessed these filenames depending on the video UUID. We'll continue this work in the future
 for video filenames, so admins can easily cache these files (using multiple reverse proxies etc)

### Maintenance

 * Fix nginx max body size configuration

### CLI tools

 * Add script printing command to generate a resolution for a given file [#3507](https://github.com/Chocobozzz/PeerTube/pull/3507)
 * Add `--wait-interval <seconds>` option to video-import script to wait between two video imports [#3310](https://github.com/Chocobozzz/PeerTube/pull/3310)

### Plugins/Themes/Embed API

 * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
   * `filter:api.user.me.videos.list.params` and `filter:api.user.me.videos.list.result`
 * Add server helpers:
   * `videos.loadByIdOrUUID`
 * Add server transcoding helpers (https://docs.joinpeertube.org/contribute/plugins#add-new-transcoding-profiles):
   * `transcodingManager.addVODProfile`
   * `transcodingManager.addVODEncoderPriority`
   * `transcodingManager.addLiveProfile`
   * `transcodingManager.addLiveEncoderPriority`

### Features

 * Transcoding:
   * Fair transcoding jobs priority: give an higher priority to `optimize` jobs and decrease priority of transcoding jobs depending on the amount of videos uploaded by the user during the last 7 days [#3637](https://github.com/Chocobozzz/PeerTube/pull/3637)
   * Higher niceness priority for live transcoding compared to vod transcoding [#3577](https://github.com/Chocobozzz/PeerTube/pull/3577)
   * Allow admins to choose a transcoding profile. New transcoding profiles can be added by PeerTube plugins that can inject custom ffmpeg encoders/parameters
   * Add transcoding support for 1440p (Quad HD/QHD/WQHD) videos [#3518](https://github.com/Chocobozzz/PeerTube/pull/3518)
   * Add transcoding progress in admin transcoding jobs list
   * Use `veryfast` preset for default transcoding profile (same result size but faster)
   * Transcode audio uploads to lower configured resolutions
   * Transcode HLS playlists in a `tmp` directory (less bugs/inconsistencies)
   * Allow admins to choose the transcoding jobs concurrency
 * Support Albanian locale
 * Video upload:
   * Async torrent creation on video upload. We hope that it should fix some weird upload errors
   * Add `.m4a` audio upload support
 * Accessibility/UI:
   * Move orange admin buttons on the left side
   * Hide title to left menu toggle icon
   * Add username information in profile settings
   * Improve about page layout
   * Add refresh button in jobs list
   * Add ability to set a custom user quota
   * Rewrite prose for JavaScript disabled message [#3684](https://github.com/Chocobozzz/PeerTube/pull/3684)
 * Video import:
   * Stricter youtube-dl format selectors for import (don't import HDR videos and cap to the max supported resolution) [#3516](https://github.com/Chocobozzz/PeerTube/pull/3516)
   * Don't publish imported videos before the user submitted the second step form
   * Allow admins to choose the import jobs concurrency
 * Implement *hot* and *best* trending algorithms [#3625](https://github.com/Chocobozzz/PeerTube/pull/3625) & [#3681](https://github.com/Chocobozzz/PeerTube/pull/3681)
 * Admin config:
   * Add URL fragment support in admin config page to go on the appropriate tab
   * Improve submit error message
   * Allow admins to disable ping requests logging [#3550](https://github.com/Chocobozzz/PeerTube/pull/3550)
   * Add a setting so PeerTube periodically cleans up remote AP interactions
 * Add ability for admins to update plugin auth field of a particular user
 * Support `webp` avatar upload
 * Implement remote comment/subscription
 * Register a service worker [#3464](https://github.com/Chocobozzz/PeerTube/pull/3464)
 * Add ability to remove one's avatar for account and channels [#3467](https://github.com/Chocobozzz/PeerTube/pull/3467)
 * Show first decimal for video views above a thousand [#3564](https://github.com/Chocobozzz/PeerTube/pull/3564)
 * Allow user to search through their watch history [#3576](https://github.com/Chocobozzz/PeerTube/pull/3576)
 * Allow users/visitors to search through an account's videos [#3589](https://github.com/Chocobozzz/PeerTube/pull/3589)
 * Use an HTML link to display feed url
 * Allow AP resolution for default account/channel pages (`/accounts/:name/video-channels` and `/video-channels/:name/videos`)
 * Redirect to login on 401, display 403 variant [#3632](https://github.com/Chocobozzz/PeerTube/pull/3632)
 * Performance:
   * Optimize videos list API endpoint
   * Optimize videos list views sort SQL query
   * Avoid as much as possible to process remote thumbnail
   * Proxify remote torrent requests from local clients (like we do for captions and previews)
   * Optimize rate POST endpoint
 * Tighten hotkeys definitions to not conflict with the web browser hotkeys [#3702](https://github.com/Chocobozzz/PeerTube/pull/3702)
 * Add more AP stats to stats endpoint
 * Increase jobs request timeout to 7 seconds
 * Increase broadcast request concurrency to 30

### Bug fixes

 * Fix remote subscribe input alignment
 * Fix loading bar for HTTP requests
 * Fix table header overflow
 * Disable wait transcoding checkbox instead of hiding it when uploading an incompatible video for the web
 * Fix sendmail emailer configuration
 * Add missing niceness to ffmpeg thumbnail process
 * Videos with only HLS files:
   * Fix RSS feed
   * Correctly wait transcoding before federating
   * Fix redundancy
   * Correctly remove torrents
 * Localize decimal separator in video miniatures [#3643](https://github.com/Chocobozzz/PeerTube/pull/3643)
 * Check banned status on external authentication
 * Remove all video redundancies when purging the cache
 * Fix URI search admin config update
 * Fix broken HLS playback with videos that contain an unknown channel layout
 * Fix HLS generation after file import script
 * Ensure we don't receive things from local actors
 * Try to recover from network errors in HLS player
 * Fix comments sorting dropdown z-index
 * Fix create transcoding job script depending on the transcoding configuration
 * Fix NSFW policy in my videos, account videos and channel videos pages
 * Fix complete description loading of a previous video
 * Fix video comments display with deleted comments
 * Don't override preview image on import
 * Fix Accept AP messages sending to previously accepted followers
 * Fix import script when using the instance uses the search index
 * Fix player freeze on Safari with a video that has many subtitles
 * Fix anonymous user settings
 * Fix preview upload with capitalized ext
 * Fix abuses list crash on deleted video
 * More robust channel change federation
 * Fix emptying video tags
 * Fix broken local actors that do not have a public/private key
 * Fix bad PeerTube URL for playlist embed
 * Live:
   * Don't update live attributes if they did not change (allowing to update live metadata even if the live has started)
   * Fix live RAM usage when ffmpeg is too slow to transcode the RTMP stream
   * Correctly load live information (description and preview) when not started
 * Fix mention notification with deleted comment
 * Fix default boolean plugin setting
 * Fix long text on modals [#3840](https://github.com/Chocobozzz/PeerTube/pull/3840)

## v3.0.1

### SECURITY

 * **Important:** Fix retrieving data of another user if the username contains `_` when fetching *my information*

### Docker

 * Fix [upgrade documentation](https://docs.joinpeertube.org/install/docker#upgrade)
 * Add live RTMP port in docker compose

### Bug fixes

 * Fix account feed URL
 * Log RTMP server error (address already in use)
 * Fix NPM theme links in admin theme page
 * Don't reject AP actors with empty description
 * Fix twitter admin config description
 * Fix duplicate entry in job list page
 * Fix `nl-NL` broken admin config page
 * Fix bad tracker client IP when using a reverse proxy


## v3.0.0

**Since v2.4.0**

### IMPORTANT NOTES

 * Update the default configuration to not federate unlisted videos. We recommend to admins to update [this setting](https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L196)
 * Update the default configuration to remove remote video views to reduce DB size and improve performances. We recommend to admins to update [this setting](https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L170)
 * Remove deprecated video abuse API

### Maintenance

 * Refresh nginx configuration [#3313](https://github.com/Chocobozzz/PeerTube/pull/3313)

### Docker

 * Replace traefik by nginx in our docker-compose template:
   * Better consistency with our default setup (we now use the same stack)
   * Use our default nginx template enabling many optimizations
   * Update the documentation to take into account this change: https://docs.joinpeertube.org/install/docker

### Plugins/Themes/Embed API

 * Add ability for auth plugins to redirect user on logout [#32](https://framagit.org/framasoft/peertube/PeerTube/-/merge_requests/32) & [#33](https://framagit.org/framasoft/peertube/PeerTube/-/merge_requests/33)
 * Add `input-password` setting to plugins [#3375](https://github.com/Chocobozzz/PeerTube/issues/3375)
 * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
   * `filter:api.accounts.videos.list.params`
   * `filter:api.accounts.videos.list.result`
   * `filter:api.video-channels.videos.list.params`
   * `filter:api.video-channels.videos.list.result`
 * Authenticate the user if possible in plugin router [#3400](https://github.com/Chocobozzz/PeerTube/pull/3400)

### Features

 * :tada: :tada: :tada: Support live streaming :tada: :tada: :tada: [#3250](https://github.com/Chocobozzz/PeerTube/pull/3250)
   * Create a live video using the PeerTube interface and start streaming using your favorite streaming software (OBS, ffmpeg...)
   * If the admin allows it, add ability for users to save a replay of their live
   * Support live transcoding in multiple resolutions
   * Admins can set a limit of created lives per user/instance and a duration limit
   * This is the first step of live streaming, we'll consolidate the feature next year
 * Support Galician locale
 * Update left menu [#3296](https://github.com/Chocobozzz/PeerTube/pull/3296)
   * Add *My settings*, *My library*, *Administration* (if admin) below the username
   * Rename section titles to *In my account*, and *On instance name* for better block scopes identification
   * Removed confusing *Account settings* and *Channel settings* from user dropdown
   * Add *My notifications* in user dropdown
 * Split account horizontal menu in two [#3296](https://github.com/Chocobozzz/PeerTube/pull/3296)
   * *My library* containing *Channels*, *Videos*, *Imports*, *Ownership changes*, *Playlists*, *Subscriptions* and *History*
   * *My settings* containing *Account settings*, *Notifications* and *Moderation* tools
 * Add page in admin to manage video comments of the instance
   * List latest comments
   * Delete comments of a specific user
   * Delete comments in bulk
 * Delete notifications related to muted accounts/instances
 * Add ability for moderators to display all videos (not yet published, private...) in channels/accounts pages
 * Support GIF avatars upload and federation [#3329](https://github.com/Chocobozzz/PeerTube/pull/3329)
 * Automatically enable auto block of new videos if the admin enables signups in the admin interface
 * Allow private syndication feed of videos from subscriptions [#3074](https://github.com/Chocobozzz/PeerTube/pull/3074)
 * Improve default account and channel avatars [#3326](https://github.com/Chocobozzz/PeerTube/pull/3326)
 * Accessibility/UI:
   * More explicit error messages for file uploads [#3347](https://github.com/Chocobozzz/PeerTube/pull/3347)
   * Allow to retry a failed video upload [#3347](https://github.com/Chocobozzz/PeerTube/pull/3347)
   * Improve jobs and logs view [#3127](https://github.com/Chocobozzz/PeerTube/pull/3127)
   * Use badges for *NSFW* and *Unfederated* labels in video block list table
   * Improved video rating popover text if the user is not logged-in [#3168](https://github.com/Chocobozzz/PeerTube/pull/3168)
   * Improve markdown-it emoji list column display [#3253](https://github.com/Chocobozzz/PeerTube/pull/3253)
   * Add help popup for choosing a licence [#3306](https://github.com/Chocobozzz/PeerTube/pull/3306)
   * Change *Upload* button to *Publish*
   * More player download/upload title details [#3394](https://github.com/Chocobozzz/PeerTube/pull/3394)
   * Create a dedicated transcoding tab in admin config
   * Improve 404 page
   * Improve login form [#3357](https://github.com/Chocobozzz/PeerTube/pull/3357)
   * Add a title attribute on views element to see the view counter [#3365](https://github.com/Chocobozzz/PeerTube/pull/3365)
   * Clearer titles for periods in recently added and videos from subscriptions pages
   * Select first available channel when accepting ownership change [#3382](https://github.com/Chocobozzz/PeerTube/pull/3382)
   * Hide channel registration step if default quota is 0 [#3393](https://github.com/Chocobozzz/PeerTube/pull/3393)
 * Add possibility to share origin URL to video if it's not local [#3201](https://github.com/Chocobozzz/PeerTube/pull/3201)
 * Render markdown in email notifications for new comments [#3255](https://github.com/Chocobozzz/PeerTube/pull/3255)
 * Add an admin setting to force ipv4 in youtube-dl [#3311](https://github.com/Chocobozzz/PeerTube/pull/3311)
 * Add ability for admins to put markdown in all fields of *About* page [#3371](https://github.com/Chocobozzz/PeerTube/pull/3371)
 * Support `activeMonth` and `activeHalfyear` in nodeinfo

### Bug fixes

 * Fix inability to delete a channel due to a bug in the confirm modal
 * Fix views processing for hour 0
 * Fix ownership change modal accept button
 * Fix incorrect ActivityPub IDs
 * Do not transcode videos to an higher bitrate than the source
 * Fix video display of muted accounts on overview page
 * Fix transcoding errors in readonly docker containers [#3198](https://github.com/Chocobozzz/PeerTube/pull/3198)
 * Fix running another transcoding job using the CLI on a video that was already transcoded
 * Fix embed on Brave web browser
 * Fix break line display for re-draft comments [#3261](https://github.com/Chocobozzz/PeerTube/pull/3261)
 * Fix hidden loading bar
 * Fix jobs pagination
 * Fix missing player localized strings
 * Fix instance file size stats when the admin enabled HLS
 * Fix embed of HLS videos on non HTTPS websites
 * Hide embed dock when title/description are disabled
 * Fix follow notification when the follower has been deleted
 * Fix client override endpoint in nginx configuration [#3297](https://github.com/Chocobozzz/PeerTube/pull/3297)
 * Fix overflow of some dropdowns
 * Fix infinite scrollin in channel's playlists page
 * Fix anchors scrolling in About page
 * Fix canonical URLs of videos and playlists [#3406](https://github.com/Chocobozzz/PeerTube/pull/3406)
 * Fix CLI import script when importing Youtube channels
 * Fix video tag min length validator
 * Fix user notification preferences column width [#3352](https://github.com/Chocobozzz/PeerTube/pull/3352)
 * Fix forgotten/reset password UI [#3351](https://github.com/Chocobozzz/PeerTube/pull/3351)
 * Fix 00:00 player timecode in video description and comments
 * Avoid too large federation cert error messages in logs
 * Fix registration form width on mobile [#3274](https://github.com/Chocobozzz/PeerTube/pull/3274)
 * Fix "Too many packets buffered for output stream" ffmpeg error with some videos
 * Fix 500 error when fetching unknown video thread
 * Fix infinite scroll in *Local videos* page when enabling the *Display all videos* checkbox on big screens
 * Fix menu theme colors [#3376](https://github.com/Chocobozzz/PeerTube/pull/3376)
 * Fix playlist list `name`/`displayName` sort field [#3385](https://github.com/Chocobozzz/PeerTube/pull/3385)
 * Fix 401 error display in embeds
 * Do not crash if SMTP server is down, instead log an error [#3457](https://github.com/Chocobozzz/PeerTube/issues/3457)
 * Fix redundancy federation in specific cases
 * Stop CLI auth failure with extra `/` [#3520](https://github.com/Chocobozzz/PeerTube/issues/3520)
 * Add missing audit log if the user deletes its account
 * Don't crash on youtube-dl update write error
 * Fix video auto block notification issue

**Since v3.0.0-rc.1**

### Features

 * Support Galician locale
 * Support `activeMonth` and `activeHalfyear` in nodeinfo

### Bug fixes

 * Fix views processing for hour 0
 * Fix follows pages (in admin and about)
 * Don't display live max duration if disabled by admin
 * Correctly display live badge in videos list
 * Fix redundancy federation in specific cases
 * Fix live miniatures
 * Don't update player timestamp when clicking on a timecode in comments/descriptions for a live
 * Fix admin table filters
 * Fix some accessibility issues
 * Stop CLI auth failure with extra `/` [#3520](https://github.com/Chocobozzz/PeerTube/issues/3520)
 * Fix login error display
 * Don't display log level in audit logs view
 * Add missing audit log if the user deletes its account
 * Don't crash on youtube-dl update write error
 * Fix video auto block notification issue


## v2.4.0

**Since v2.3.0**

### IMPORTANT NOTES

 * The minimum ffmpeg version required is now 4.1
 * Deprecate static routes that will be removed in 3.0 (you may not have to do anything if you used paths returned by the video REST API):
   * `/static/avatars/`: use `/lazy-static/avatars/` instead
   * `/static/previews/`: use `/lazy-static/previews/` instead
   * `/static/video-captions/`: use `/lazy-static/video-captions/` instead
 * Use `playlistPosition` URL parameter for playlists instead of `videoId` to set the current playlist position

### Maintenance

 * Better error message on PostgreSQL connection error
 * Add `ssl` option support for PostgreSQL connection

### Official PeerTube plugins

 * [Player video annotation (alpha)](https://framagit.org/framasoft/peertube/official-plugins/-/tree/master/peertube-plugin-video-annotation)

### Plugins/Themes/Embed API

 * Add embed API (https://docs.joinpeertube.org/api/embed-player):
   * `playNextVideo` method
   * `playPreviousVideo` method
   * `getCurrentPosition` method
 * Embed URL parameters
   * Add ability to disable PeerTube link in embed using an URL param (`peertubeLink=0`)
 * Add plugins support in embed
 * Add client plugin hooks (https://docs.joinpeertube.org/api/plugins):
   * `action:embed.player.loaded` (for embed)
 * Add custom fields in video update/upload form using `registerVideoField` (https://docs.joinpeertube.org/contribute/plugins#add-custom-fields-to-video-form)

### Features

 * Moderation:
   * :tada: Add ability to report comments and accounts
   * :tada: Add messaging system between local reporter of an abuse and moderators so they can easily communicate
   * :tada: Users can now see their abuse reports, and have notifications when an abuse state changed (accepted/rejected) or when moderators added a new message
   * Add embed to block list details [@rigelk in #2926](https://github.com/Chocobozzz/PeerTube/pull/2926)
 * Video playlists:
   * :tada: Add ability to embed playlists
   * :tada: Add ability to put a video multiple times in a playlist (with different startAt/stopAt parameters or not)
 * Video comments:
   * Add uni-code emojis native display in comments [@Kimsible in #3046](https://github.com/Chocobozzz/PeerTube/pull/3046)
   * Add delete and re-draft action on a comment that doesn't have replies [@Kimsible in #3046](https://github.com/Chocobozzz/PeerTube/pull/3046)
   * Hide deleted comments when there aren't replies [@Kimsible in #3046](https://github.com/Chocobozzz/PeerTube/pull/3046)
 * Accessibility/UI:
   * Disable vertical scroll instead of hide on desktop browsers [@Kimsible in #2962](https://github.com/Chocobozzz/PeerTube/pull/2962)
   * Update my-account sub-menus icons [@Kimsible in #2977](https://github.com/Chocobozzz/PeerTube/pull/2977)
   * Improve navigation sub-menu and tabs effects [@Kimsible in #2971](https://github.com/Chocobozzz/PeerTube/pull/2971)
   * Hide generic channel display name and avatar on watch view [@Kimsible in #2988](https://github.com/Chocobozzz/PeerTube/pull/2988)
   * Display user quota progress bars above upload form [@Kimsible in #2981](https://github.com/Chocobozzz/PeerTube/pull/2981)
   * Improve mobile accessibility by moving table action cells on the left [@Kimsible in #2980](https://github.com/Chocobozzz/PeerTube/pull/2980)
   * Directly display download button in watch page on logged-out users [@rigelk in #2919](https://github.com/Chocobozzz/PeerTube/pull/2919)
   * Improve users list table display in admin (add badge, progress bar) [@rigelk in #2991](https://github.com/Chocobozzz/PeerTube/pull/2991)
   * Add dynamic column display for users list table in admin [@rigelk in #2991](https://github.com/Chocobozzz/PeerTube/pull/2991)
   * Add anchor links to about/instance [@Kimsible in #3064](https://github.com/Chocobozzz/PeerTube/pull/3064)
   * Improve select components [@rigelk in #3035](https://github.com/Chocobozzz/PeerTube/pull/3035)
   * Add content overlay for opened menu on touchscreens [@Kimsible in #3088](https://github.com/Chocobozzz/PeerTube/pull/3088)
 * Add alert and hide upload view when no upload is possible [@Kimsible in #2966](https://github.com/Chocobozzz/PeerTube/pull/2966)
 * Allow sorting notifications by unread/newest **@rigelk**
 * Add open-graph and twitter-card metas for accounts, video-channels and playlists urls [@Kimsible in #2996](https://github.com/Chocobozzz/PeerTube/pull/2996)
 * Add channel name to create-user admin form [@Kimsible in #2984](https://github.com/Chocobozzz/PeerTube/pull/2984)
 * Support Kabile for video languages/captions
 * Translate page titles
 * Add `.ac3`, `.aac`, `.qt`, `.mqv`, `.3gpp`, `.3gpp2`, `.m1v`, `.mpg`, `.mpe`, `.vob` extensions support on upload if transcoding is enabled **@rigelk**
 * Performance:
   * Improved front-end performance by reducing localized bundle sizes (~ 2MB instead of 3MB for the homepage)
   * Optimize comments RSS feed SQL query
   * Optimize default sort SQL query when listing videos


### Bug fixes

 * Handle webp images from youtube-dl
 * Fix embed p2p warning localization
 * iOS fixes:
   * Fix HLS only videos playback
   * Fix fullscreen
   * Fix iPad desktop mode playback
   * Try to fix autoplay with iOS/Safari
 * Fix anonymous user theme
 * Fix player hotkeys after mouse interaction
 * Fix resolution transcoding for portrait videos
 * Do not display videojs poster when video is starting to avoid blinking effect [@Kimsible in #3056](https://github.com/Chocobozzz/PeerTube/pull/3056)
 * Correctly scroll to anchors in my-settings [@Kimsible in #3032](https://github.com/Chocobozzz/PeerTube/pull/3032)
 * Forbid reset password links reuse
 * Fix low default resolution on webtorrent videos
 * Fix instance features table responsive in about page [@test2a in #3090](https://github.com/Chocobozzz/PeerTube/pull/3090)
 * Fix playlist element deletion/edition in my account
 * Fix video playlist playback resuming
 * Correctly display error message for Internet Explorer
 * Fix videos RSS feed when HLS only is enabled
 * Add site_name to opengraph tags


**Since v2.4.0-rc.1**

### Bug fixes

 * Add site_name to opengraph tags
 * Fix privacy/channel select on upload


## v2.3.0

**Since v2.2.0**

### IMPORTANT NOTES

 * Add `client_overrides` directory in configuration file. **You must configure it in your production.yaml**
 * Deprecate `/videos/abuse` endpoint.
A new endpoint to report videos will be created in PeerTube 2.4 and will also allow to report accounts and comments (`/videos/abuse` will be removed in 3.0)
 * Renamed videos blacklist feature to videos blocks/blocklist


### Documentation

 * Add feeds routes to the openapi spec **@rigelk**
 * Add notifications routes to the openapi spec **@rigelk**
 * Add redundancy routes to the openapi spec **@rigelk**
 * Add plugins routes to the openapi spec **@rigelk**
 * Add examples, descriptions and missing filters for abuses routes in the openapi spec **@rigelk**
 * Update CentOS insutructions in dependencies.md [@cgarwood82 in 2904](https://github.com/Chocobozzz/PeerTube/pull/2904)

### Maintenance

 * Switched image processing library from native dependency `sharp` to pure JS implementation `jimp`. Admins don't have to compile `sharp` anymore and `jimp` is lighter
 * Provide specific engine boundaries for NodeJS and Yarn [@rigelk in 0c4bacb](https://github.com/Chocobozzz/PeerTube/commit/0c4bacbff53bc732f5a2677d62a6ead7752e2405)
 * Add ability to set `database.name` config option [@gramakri in #2898](https://github.com/Chocobozzz/PeerTube/pull/2898)


### Docker

 * Fix `POSTGRES` env variables in docker-compose ([@kimsible in #2538](https://github.com/Chocobozzz/PeerTube/pull/2538/files))
 * Fix OpenDKIM permissions in docker-compose setup [@kimsible in #2868](https://github.com/Chocobozzz/PeerTube/pull/2868)


### Official PeerTube plugins

 * [Auto block videos (alpha)](https://framagit.org/framasoft/peertube/official-plugins/-/tree/master/peertube-plugin-auto-block-videos)


### Plugins/Themes/Embed API

  * Add ability to override client assets: logo - favicon - PWA icons - PWA manifest name and description [@kimsible in #2897](https://github.com/Chocobozzz/PeerTube/pull/2897)

### Features

 * :tada: Add global search support (has to be explicitly enabled by admins)
 * :tada: Add ability for admins to display a banner on their instance
 * :tada: Support Vietnamese and Kabyle languages. Also re-establish Occitan language locale despite lack of support in Angular
 * Federation:
   * Make federation of unlisted videos an instance-level server preference [@Tak in #2802](https://github.com/Chocobozzz/PeerTube/pull/2802)
   * Sort ActivityPub video object files by resolution in descending order (fix issue with Pleroma)
   * Send complete video description in ActivityPub video objects
 * Moderation:
   * Add ability to bulk delete comments of an account
   * Add ability to mute accounts from video miniature
   * Improve report modal: [@rigelk in #2842](https://github.com/Chocobozzz/PeerTube/pull/2842)
     * Add ability to provide predefined reasons
     * Embed of the video in the modal
     * Add ability to set a **startAt** parameter
 * Accessibility:
    * Add lang attribute in languages list menu [@Pandoraaa in #2832](https://github.com/Chocobozzz/PeerTube/pull/2832)
    * Add aria-hidden to non-descriptive icons [@Pandoraaa in #2844](https://github.com/Chocobozzz/PeerTube/pull/2844)
    * Change focus color instead of opacity of video play button [@Pandoraaa in #2845](https://github.com/Chocobozzz/PeerTube/pull/2845)
    * Add explicit step and aria-current attribute in register form [@Pandoraaa in #2861](https://github.com/Chocobozzz/PeerTube/pull/2861)
    * Add scope tags and aria-labels in instance features table [@Pandoraaa in #2866](https://github.com/Chocobozzz/PeerTube/pull/2866)
    * Add keyboard navigation in video watch page buttons [@Pandoraaa in #2854 with @rigelk](https://github.com/Chocobozzz/PeerTube/pull/2854)
  * Replaced softies icons by feather icons **@rigelk**
  * Support player hotkeys when it is not focused
  * Improve video miniature grids to fill the space as much as possible **@rigelk**
  * Add video miniature dropdown in *Discover* page
  * Add channel information in *My videos* page
  * Add videos count per channel in *My channels* page
  * Improve channel deletion warning by explaining how many videos will be deleted
  * Simplify navigation within most admin menus **@rigelk**
  * Tracker:
    * Log IP requesting unknown infoHash [@JohnXLivingston in
212e17a ](https://github.com/Chocobozzz/PeerTube/commit/212e17a1892162a69138c0b9c0a1bd88f95209a8)
    * Block IP of infohash spammers [db48de8](https://github.com/Chocobozzz/PeerTube/commit/db48de8597897e5024f8e9ed5acb1a8f40748169)
  * Allow limiting video-comments rss feeds to an account or video channel [@rigelk in 00494d6](https://github.com/Chocobozzz/PeerTube/commit/00494d6e2ae915741f47869dcd359d9728a0af91)

### Bug fixes

  * Fix default anonymous theme that should use instance default
  * Fix configuration form issue when auto follow index URL is empty
  * Fix URL import of some videos
  * Fix quota representation in profile settings  **@rigelk**
  * Exclude 0p from auto webtorrent quality
  * Fix scroll on some pages with hash in URL
  * Fix search filter in video reports
  * Fix anonymous user nsfw policy
  * Don't cache embed HTML page resulting in broken embed after a PeerTube upgrade
  * Accessibility:
    * Add lang in document to match current locale [@rigelk in #2822](https://github.com/Chocobozzz/PeerTube/pull/2822)
    * Prevent duplicate id attributes for `.svg` [@rigelk in #2822](https://github.com/Chocobozzz/PeerTube/pull/2822)
    * Fix headings order or add missing ones [@Pandoraaa in #2871](https://github.com/Chocobozzz/PeerTube/pull/2871)
    * Remove uneccessary details to link titles  [@Pandoraaa in #2879](https://github.com/Chocobozzz/PeerTube/pull/2879)
    * Fix accessibility action buttons and display on imports and followers list [@kimsible in #2986](https://github.com/Chocobozzz/PeerTube/pull/2986)
 * Fix iOS player with HLS-only videos
 * Fix action buttons selection mode styles [@kimsible in #2983](https://github.com/Chocobozzz/PeerTube/pull/2983)


**Since v2.3.0-rc.1**

### Bug fixes

  * Fix broken locales
  * Fix embed URL in share modal
  * Handle webp images from youtube-dl
  * Fix iOS player with HLS-only videos
  * Fix popup issues on video miniature click when searching on the global index
  * Fix username in password-reset email [@kimsible in #2960](https://github.com/Chocobozzz/PeerTube/pull/2960)
  * Fix maximized icon padding in markdown textarea [@kimsible in #2963](https://github.com/Chocobozzz/PeerTube/pull/2963)
  * Fix action buttons selection mode styles [@kimsible in #2983](https://github.com/Chocobozzz/PeerTube/pull/2983)
  * Fix user creation in admin [@kimsible in #2985](https://github.com/Chocobozzz/PeerTube/pull/2985)
  * Fix accessibility action buttons and display on imports and followers list [@kimsible in #2986](https://github.com/Chocobozzz/PeerTube/pull/2986)


## v2.2.0

**Since v2.1.0**

## IMPORTANT NOTES

 * **/!\ VERY IMPORTANT /!\\** We added a unique index on actors usernames to fix some federation bugs.
 Please check now if you have conflicts:
    * Go inside your database using `sudo -u postgres psql peertube_prod` and run `select "preferredUsername" from actor where "serverId" is null group by "preferredUsername" having count(*) > 1;`
    * If you have some results, it seems you have duplicate channels/accounts.
    For every entry, you'll have to change the preferredUsername of the entry you want (so they are unique).
    The updated actors could have some federations issues
 * Changed `auto_follow_index` setting configuration: you now have to use the complete URL in `index_url`.
 If you used the default one, you now need to use `https://instances.joinpeertube.org/api/v1/instances/hosts`.
 This way, you can also use a direct raw URL (Gitlab, Github, pastebin, etc.) using [a simple text format](https://framagit.org/framasoft/peertube/instances-peertube#peertube-auto-follow) and easily maintain small communities or instance recommendation lists.
 * PeerTube requires NodeJS v10 or v12

### CLI tools

 * Add redundancy CLI: https://docs.joinpeertube.org/maintain/tools#peertube-redundancyjs
 * Add ability to pass remaining options to youtube-dl binary in peertube-import script ([@drzraf](https://github.com/drzraf))

### Docker

 * **Important:** Fix HLS storage configuration ([@xcffl](https://github.com/xcffl)): https://github.com/Chocobozzz/PeerTube/blob/develop/support/docker/production/config/production.yaml#L48
 * Add DKIM support to Docker ([@kimsible](https://github.com/kimsible))

### Maintenance

 * Add nginx configuration to redirect videos to an S3 bucket ([@rigelk](https://github.com/rigelk)) and update of the [corresponding documentation](https://docs.joinpeertube.org/admin/remote-storage).

### Plugins/Themes/Embed API

 * Add embed API (https://docs.joinpeertube.org/api/embed-player):
   * `playbackState` can be `ended`
   * `playbackStatusUpdate` has a `duration` field
   * `setCaption` and `getCaptions` methods
 * Add client plugin hooks (https://docs.joinpeertube.org/api/plugins):
   * `action:login.init`
   * `action:video-watch.video-threads.loaded`
   * `action:video-watch.video-thread-replies.loaded` ([@ipbc-dev](https://github.com/ipbc-dev))
 * Add server plugin hooks (https://docs.joinpeertube.org/api/plugins):
   * `filter:api.video.pre-import-url.accept.result`
   * `filter:api.video.pre-import-torrent.accept.result`
   * `filter:api.video.post-import-url.accept.result`
   * `filter:api.video.post-import-torrent.accept.result`
 * Add server helpers:
   * `database.query` to do SQL queries
   * `videos.removeVideo`
   * `config.getWebserverUrl`
   * `moderation.blockServer`, `moderation.unblockServer`, `moderation.blockAccount`, `moderation.unblockAccount`, `moderation.blacklistVideo`, `moderation.unblacklistVideo`
 * Add client helpers:
   * `notifier` to notify users using the toast component ([@kimsible](https://github.com/kimsible))
   * `showModal` to show a modal ([@kimsible](https://github.com/kimsible))
   * `markdownRenderer` to render markdown ([@kimsible](https://github.com/kimsible))
 * Add ability for plugins to define custom routes
 * Add ability for plugins to remove video/playlist privacies
 * Add ability for plugins to support additional auth methods
 * Add `onSettingsChange` support

### Official PeerTube plugins

 * [OpenID Connect](https://framagit.org/framasoft/peertube/official-plugins/-/tree/master/peertube-plugin-auth-openid-connect)
 * [LDAP](https://framagit.org/framasoft/peertube/official-plugins/-/tree/master/peertube-plugin-auth-ldap)
 * [SAML2](https://framagit.org/framasoft/peertube/official-plugins/-/tree/master/peertube-plugin-auth-saml2)
 * [Auto mute accounts/instances (alpha)](https://framagit.org/framasoft/peertube/official-plugins/-/tree/master/peertube-plugin-auto-mute)

## Features

 * :tada: Add HTML support in PeerTube emails, improve text-only version ([@rigelk](https://github.com/rigelk))
 * :tada: Add settings panel for anonymous users so they can change NSFW/P2P/autoplay/displayed videos policy ([@rigelk](https://github.com/rigelk))
 * :tada: Improve redundancy management:
   * Add quick action on video miniature to mirror a specific video using the web interface
   * Add admin dashboard to list remote and local redundancies
   * Add ability for admins to define remote redundancies policy (accept/reject)
 * :tada: Many responsive & UI improvements:
   * Add maximized mode to markdown textarea ([@kimsible](https://github.com/kimsible))
   * Detect and prevent sub menu overflow on small screens using a dropdown or a modal ([@rigelk](https://github.com/rigelk))
   * Use a typeahead component for the search bar ([@rigelk](https://github.com/rigelk))
   * Use a modal instead of a dropdown menu in small/mobile views ([@kimsible](https://github.com/kimsible))
   * Improve display of accounts and channel pages on small and medium screens ([@rigelk](https://github.com/rigelk))
   * Improve forms layout ([@rigelk](https://github.com/rigelk))
   * Replace helpers icons with descriptions in admin configuration ([@rigelk](https://github.com/rigelk))
   * Improve tables on mobile devices to prevent layout breakage ([@kimsible](https://github.com/kimsible))
   * Fix multiple broken views on small screens ([@kimsible](https://github.com/kimsible))
   * Make video add tabs scrollable on small devices ([@kimsible](https://github.com/kimsible))
   * Better use of space and icons in the plugin administration interface ([@rigelk](https://github.com/rigelk))
   * Restyle toast notifications to tone down colors ([@rigelk](https://github.com/rigelk))
   * Add/move links at the bottom of the left menu ([@rigelk](https://github.com/rigelk))
   * Improve avatar upload UI ([@rigelk](https://github.com/rigelk))
   * Use progress bars for quota used in my account ([@rigelk](https://github.com/rigelk))
   * Add variable pagination size to all tables ([@rigelk](https://github.com/rigelk))
   * Add empty states to all tables ([@rigelk](https://github.com/rigelk))
   * Add generic text filter to all admin tables ([@rigelk](https://github.com/rigelk))
   * Fix `z-index` for tooltips, modals and their button to prevent overlaps ([@rigelk](https://github.com/rigelk))
   * And many others!
 * :tada: Improve video abuses admin table ([@rigelk](https://github.com/rigelk)):
   * Add in-text specific search filters
   * Reports can be linked to directly
   * Rich reporter field
   * Add video thumbnail with abuse count for the video and position of the abuse in that list
   * Expand row to see more information about the video, the reporter and the reportee
   * Add many actions (on the video, on the reporter)
   * Don't remove a report when a video is deleted
 * Add information on a video abuse within its notification email ([@rigelk](https://github.com/rigelk))
 * Add ability for video owners to delete comments
 * Add filter inputs for blacklisted videos and muted accounts/servers ([@rigelk](https://github.com/rigelk))
 * Video import improvements:
   * Support subtitles when importing a video ([@kimsible](https://github.com/kimsible))
   * Generate thumbnail/preview from URL and inject them in the video edit form ([@kimsible](https://github.com/kimsible))
   * Support `licence` and `language` fields
   * Support audio file imports
 * Support WMA and WAV audio files upload
 * Support drag and drop for video upload/torrent import ([@rigelk](https://github.com/rigelk))
 * Add video file metadata to download modal ([@rigelk](https://github.com/rigelk))
 * Add views stats for channels ([@rigelk](https://github.com/rigelk))
 * Add more information about the user in the edit form ([@rigelk](https://github.com/rigelk))
 * Server optimizations:
   * Add cache for some immutable models
   * Don't refresh videos when processing a view
   * Optimize view endpoint
   * Completely rewritten SQL query to list videos
   * Optimize SQL request when broadcasting an activity
 * Support infinite scrolling in the discover page
 * Add ability for admins to create a user without a password. PeerTube will send a reset password link to the user ([@JohnXLivingston](https://github.com/JohnXLivingston))
 * Improve embed title background opacity
 * Add origin instance URL in watch page
 * Clearer description of advanced search options
 * Always copy full actor handle in video channels view ([@rigelk](https://github.com/rigelk))
 * Add `sendmail` support ([@immae](https://github.com/immae)) to `smtp` configuration
 * Support `rel="me"` links in markdown
 * Use `originallyPublishedAt` from body on import if it exists
 * Sort outbox by *DESC createdAt* order
 * Increase video comment max length limit

### Bug fixes

 * Update default user theme to `instance-default` (Jorge Silva)
 * Fix user dropdown menu with long texts ([@rigelk](https://github.com/rigelk))
 * Fix load more comments on infinite scroll ([@ipbc-dev](https://github.com/ipbc-dev))
 * Fix CSP issue on WebFinger service ([@ZanyMonk](https://github.com/ZanyMonk))
 * Fix federation with Pleroma
 * Fix Safari and iOS  video play
 * Fix broken HLS player on old Edge
 * Fix running HLS transcoding on existing HLS video
 * Fix user role edition
 * Fix video duration display
 * Fix error when adding a video in a playlist that does not have a thumbnail
 * Fix internal video display in playlists
 * Fix add comment in threads with deleted comments
 * Fix video codec in HLS playlist resulting in a broken video
 * Fix torrent import on Windows
 * Respect browser autoplay policy: don't autoplay videos in mute mode
 * Fix playlist videos autoplay/next play ([@rigelk](https://github.com/rigelk))
 * Fix admin table column invalid sort error
 * Fix outbox crawling max page/timeout (when an admin follows an instance with many videos)
 * Add CORS to ActivityPub routes
 * Fix my video imports table display when a video gets deleted ([@rigelk](https://github.com/rigelk))
 * Fix peertube/import scripts `comment-enabled`, `wait-transcoding` and `download-enabled` options
 * Don't leak unlisted videos in comments feed
 * Do not display deleted comments or muted accounts/instances in RSS feed
 * Fix HLS audio only transcoding
 * Fix playlist creation/update with a long description
 * Fix links of same instance in video description
 * Fix REPL script
 * Fix broken client when cookies are disabled
 * Fix upload button color in dark mode
 * Explicit theme colors for inputs and textarea
 * Fix input/textarea themes
 * Fix action button icons theme
 * Fix grey color theme
 * Fix regression scrollbar bgcolor mdtextarea maximized-mode ([@kimsible](https://github.com/kimsible))


**since v2.2.0-rc.1**

### Bug fixes

 * Fix broken migration introduced in 2.2.0-rc.1 in docker
 * Fix sort icons in tables
 * Fix action button overflow in tables
 * Fix broken client when cookies are disabled
 * Fix upload button color in dark mode
 * Explicit theme colors for inputs and textarea
 * Fix input/textarea themes
 * Fix dropdown menu overflow
 * Fix notifications with dark theme
 * Fix action button icons theme
 * Fix grey color theme
 * Fix regression scrollbar bgcolor mdtextarea maximized-mode ([@kimsible](https://github.com/kimsible))
 * Fix broken emails



## v2.1.1

### Bug fixes

 * Fix youtube-dl in docker image
 * Fix playlist creation/update
 * Fix fetch of instance config in client
 * Manual approves followers only for the instance (and not accounts/channels)
 * Fix avatar update
 * Fix CSP for embeds
 * Fix scroll of the menu on mobile
 * Fix CPU usage of PostgreSQL
 * Fix embed for iOS


## v2.1.0

**Since v2.0.0**

### IMPORTANT NOTES

 * **/!\ VERY IMPORTANT /!\\** You need to execute manually a script (can be executed after your upgrade, while your PeerTube instance is running) to create HLS video torrents:
   * `cd /var/www/peertube/peertube-latest && sudo -u peertube NODE_CONFIG_DIR=/var/www/peertube/config NODE_ENV=production node dist/scripts/migrations/peertube-2.1.js`
 * **/!\ VERY IMPORTANT /!\\** In the next PeerTube release (v2.2.0), we'll add a unique index on actors usernames to fix some federation bugs.
 Please check now if you have conflicts using:
    * Go inside your database using `sudo -u postgres psql peertube_prod` and run `select "preferredUsername" from actor where "serverId" is null group by "preferredUsername" having count(*) > 1;`
    * If you have some results, it seems you have duplicate channels/accounts.
  For every entry, you'll have to change the preferredUsername of the entry you want (so they are unique).
  The updated actors could have some federations issues
 * We now use Buster for the docker image, so the image name changed:
   * `production-stretch` becomes `production-buster`
   * `v2.x.x-stretch` becomes `v2.x.x-buster`
 * Users cannot create more than 20 channels now to avoid UX and actor name squatting issues
 * We added a warning if the `videos` directory is the same than the `redundancy` one in your configuration file: it can create some bugs

### Documentation

We added some sections in the documentation website:

 * S3 remote storage: https://docs.joinpeertube.org/admin/remote-storage
 * Instances redundancy: https://docs.joinpeertube.org/admin/following-instances
 * Moderate your instance: https://docs.joinpeertube.org/admin/moderation
 * Customize your instance (install plugins & themes): https://docs.joinpeertube.org/admin/customize-instance
 * PeerTube logs (standard log/audit log): https://docs.joinpeertube.org/admin/logs
 * Mute accounts/instances: https://docs.joinpeertube.org/use/mute
 * Controlled player embed API: https://docs.joinpeertube.org/api/embed-player

### Docker

 * Sticking to one env-var management system ([@Leopere](https://github.com/Leopere)) (See https://github.com/Chocobozzz/PeerTube/pull/2247)
 * Simplify Dockerfile and slim Docker image ([@Nutomic](https://github.com/nutomic))
 * Add HLS support in Docker container by using the latest Debian stable (Buster) image

### Plugins/Themes API

 * Add checkbox and textarea as possible input types for settings ([@rigelk](https://github.com/rigelk))
 * Add `isLoggedIn` helper to client plugins ([@rigelk](https://github.com/rigelk))
 * Add client plugin hooks:
   * `action:video-watch.player.loaded` with player instance
   * `action:video-watch.video.loaded` with a videojs instance
   * `action:signup.register.init` ([@rigelk](https://github.com/rigelk))
   * `filter:api.signup.registration.create.params` ([@rigelk](https://github.com/rigelk))
   * `filter:internal.video-watch.player.build-options.params`
   * `filter:internal.video-watch.player.build-options.result`
   * `filter:internal.common.svg-icons.get-content.params`
   * `filter:internal.common.svg-icons.get-content.result`
 * Add server plugins hooks:
   * `action:api.user.blocked`
   * `action:api.user.unblocked`
   * `action:api.user.registered`
   * `action:api.user.created`
   * `action:api.user.deleted`
   * `action:api.user.updated`
   * `action:api.user.oauth2-got-token`
 * Accept `.` `_` and `0-9` characters in plugin names

### Maintenance

 * PeerTube moved translations from Zanata to Weblate. Here is the new translations website URL: https://weblate.framasoft.org/projects/peertube/
 * We now provide a JavaScript library to control a PeerTube embed: https://www.npmjs.com/package/@peertube/embed-api
 * Add ability to generate HLS videos using `create-transcoding-job` script (see [the documentation](https://docs.joinpeertube.org/maintain/tools#create-transcoding-jobjs))
 * Update nginx template: (you need to [update manually](https://github.com/Chocobozzz/PeerTube/blob/develop/support/doc/production.md#nginx))
   * Add streaming playlists endpoint
   * Add `client_body_temp_path` hint
   * Relax TLS/SSL ciphers hardening to allow Android 4.4.2 to use the PeerTube instance API
 * Add `maxFileSize`, `maxFiles` and `anonymizeIP` log options in configuration file

### Features

 * :tada: Add *internal* video privacy mode. *Internal* videos are only available to other logged in users of your instance, and are not federated
 * :tada: Add hyperlink video timestamps in comments & video descriptions ([@Lesterpig](https://github.com/lesterpig) & [@rigelk](https://github.com/rigelk))
 * :tada: Comments improvements:
   * Support basic markdown
   * Soft delete video comments instead of destroying them ([@alcalyn](https://github.com/alcalyn))
   * Add commentator name alongside fid for video comments ([@rigelk](https://github.com/rigelk))
   * Add a cancel button in comment form ([@rigelk](https://github.com/rigelk))
   * Show number of comments under a video in watch page ([@rigelk](https://github.com/rigelk))
   * Add user moderation dropdown ([@rigelk](https://github.com/rigelk))
   * Add ability to sort comments by *total replies* or *created date* ([@rigelk](https://github.com/rigelk))
   * Add *total replies from video author* indicator ([@rigelk](https://github.com/rigelk))
   * Comment name emphasis for video author ([@rigelk](https://github.com/rigelk))
 * Add "Watch later" button in video miniature overlay ([@rigelk](https://github.com/rigelk))
 * Add ability to transcode videos in an audio only video container ([@Yetangitu](https://github.com/Yetangitu))
 * Add playlist search input in *add to playlist* dropdown ([@rigelk](https://github.com/rigelk))
 * Add search bars for a user's videos and playlists ([@rigelk](https://github.com/rigelk))
 * Support playlists in share modal
 * Better UI for a better world:
   * Add play/pause bezels to the video player ([@rigelk](https://github.com/rigelk))
   * Use icons instead of buttons in watch page (like/dislike, support...) ([@rigelk](https://github.com/rigelk))
   * Improve *PeerTube* section in About page and add links to the documentation
   * Improve comment tree in Watch page
   * Improve dropdown box shadow ([@rigelk](https://github.com/rigelk))
   * Add channel avatar to watch view ([@rigelk](https://github.com/rigelk))
   * Improve likes-dislikes bar usability
   * Alter titles section header style ([@rigelk](https://github.com/rigelk))
   * Enhance jobs list display on smaller screens ([@alcalyn](https://github.com/alcalyn))
   * Add a button in the videos from subscriptions page to manage subscriptions ([@rigelk](https://github.com/rigelk))
   * Add duration to video attributes in watch view ([@rigelk](https://github.com/rigelk))
   * Add a message in the login form when signup is disabled for people that are looking for an account ([@rigelk](https://github.com/rigelk))
   * Add "Manage" button in owned account and channels pages ([@rigelk](https://github.com/rigelk))
   * Improve password input accessibility ([@rigelk](https://github.com/rigelk))
   * Add descriptions in moderation dropdown ([@rigelk](https://github.com/rigelk))
 * Performances improvements:
   * Lazy load categories, licences, languages and video/playlist privacies in the client
   * Only update remote actor avatar if the filename changed
   * Optimize transcoding by using the lowest resolution as input file
   * Speedup embed first paint
   * Optimize videos list SQL query
   * Optimize local videos list SQL query
   * Cache `peertube` instance actor SQL result
   * Cache HLS/WebTorrent InfoHash SQL result
   * Optimize notification endpoint on specific cases
   * Optimize "list my playlists" SQL query
 * Improve search filters: ([@rigelk](https://github.com/rigelk))
   * Add ability to sort results
   * Improve tags filter inputs
   * Add a button to reset filters
 * Improve autoplay: ([@rigelk](https://github.com/rigelk))
   * Autoplay next video switch for both user and visitors
   * Add *up next* screen on autoplay
   * Autoplay next video support for playlists
   * Add *next* video button to the player
   * Add loop setting when watching a playlist
 * Add option to download subtitles in download modal ([@rigelk](https://github.com/rigelk))
 * Add a button in account page to follow all account channels ([@rigelk](https://github.com/rigelk))
 * Add ability to search a video directly by its UUID
 * Case insensitive tags search
 * Add ability to disable WebTorrent (and only enable HLS) (**experimental and breaks federation with PeerTube instances < 2.1**)
 * Don't seed if the client is on a cellular network in the HLS player
 * Load HLS player in embed by default if enabled
 * Admin panels:
   * Add ability to sort by *state*, *score* and *redundancy allowed* columns in following/followers admin table
   * Add ability to filter per job type in admin
   * Add *Audit logs* section in admin Logs panel
 * Improve Media-RSS support ([@rigelk](https://github.com/rigelk))
 * Explicit the tag limit in video form ([@bikepunk](https://github.com/bikepunk))
 * Add a warning when uploading videos using root
 * Clearer video quota label in user settings
 * Pause the video when the user opens a modal
 * Handle basic HTML in account descriptions
 * Support `m4v` videos
 * Improve 4k resolution bitrate
 * Add missing hotkeys documentation in the watch page
 * Add a button to copy the channel handle ([@rigelk](https://github.com/rigelk))
 * Add server config to the nodeinfo metadata ([@rigelk](https://github.com/rigelk))
 * Improve notification popup interactivity ([@rigelk](https://github.com/rigelk))

### Bug fixes

 * Don't notify if the account in on a muted instance
 * Don't leak other notified addresses in notification emails
 * Allow the embed iframe to open links
 * Add missing button roles for the language chooser and keyboard shortcut menu items [@MarcoZehe](https://github.com/MarcoZehe)
 * Fix overflow when creating a channel
 * Fix "copy magnet URI" in player
 * Fix text overflow in menu
 * Fix player focus
 * Only display accepted followers/followings instances in about page
 * Fix brackets truncation in video description
 * Fix channel playlist miniatures overflow
 * Fix background color on some screens
 * Fix captions upload issue depending on the caption name
 * Fix file download when the video is private
 * Fix dropdown on video miniature for unlogged users
 * Fix video support field in update form
 * Fix video import having a long thumbnail url (Facebook for example)
 * Add correct HTTP status on not found video
 * Fix bug on login when username has a special character (`_` for example)
 * Fix plugin unregistration that did not remove properly its hooks ([@JohnXLivingston](https://github.com/JohnXLivingston))
 * Fix wrong audio only resolution label for hls
 * Fix AP icon URL for imported videos
 * Fix octet stream fallback for video ext

**since v2.1.0-rc.1**

### Bug fixes

 * Fix wrong audio only resolution label for hls
 * Fix AP icon URL for imported videos
 * Fix embed on mastodon
 * Fix octet stream fallback for video ext


## v2.0.0

**Since v1.4.1**

### IMPORTANT NOTES

 * Removed old JSON LD signature implementation. There will be some **federation incompatibilities** with forwarded activities sent
  by PeerTube instances < v2.0.0
 * Replaced configuration key `email.object` with `email.subject`: https://github.com/Chocobozzz/PeerTube/commit/916937d7daf386e4e2d37b2ca22db07b644b02df

### Plugins/Themes API

 * Add plugin hook on registration `filter:api.user.signup.allowed.result`

### Docker

 * Fix traefik version docker compose (**you need to update your `docker-compose.yml` file**: https://github.com/Chocobozzz/PeerTube/commit/f1b38883922fd59b36f093e44a5091e090d20862)

### Maintenance

 * Add `--tmpdir`, `--first`, `--last` and `--verbose [level]` parameters to peertube-import-videos script ([@Yetangitu](https://github.com/Yetangitu))
 * Improve REST API documentation ([@frankstrater](https://github.com/frankstrater))
 * Improve plugin management documentation

### Features

 * Better instance admin responsibility:
   * Add ability to set more information about your instance. This will be used in the future on https://joinpeertube.org to help people find
   the appropriate PeerTube instance on which they can register:
     * Main **Categories**
     * **Languages** you/your moderators speak
     * **Code of Conduct**
     * **Moderation information** (who moderates your instance, NSFW policy etc)
     * Who is **behind the instance** (a single person? non-profit?)
     * Why did the admin **create this instance**
     * How long the admin plan to **maintain the instance**
     * How the administrator **will finance** the PeerTube server
     * **Hardware** information
   * Add these information in the about page and in the signup page
   * Add a welcome modal at first admin login with some explanations of PeerTube and some useful links
   * Add warning modal when administrators enable or enabled signup but did not fill some important instance information
   (for now the instance **name**, **terms**, **administrator** and **maintenance lifetime** information)
 * Add ability to automatically follow back other instances
 * Add ability to automatically follow [the public registry](https://instances.joinpeertube.org/) instances
 * Add *Most liked videos* page ([@alcalyn](https://github.com/alcalyn))
 * Add a drag&drop delay on playlist videos to allow user scroll on small screens ([@alcalyn](https://github.com/alcalyn))
 * Allow to toggle video publication date to display absolute date ([@alcalyn](https://github.com/alcalyn))
 * Add statistics in about page ([@alcalyn](https://github.com/alcalyn))
 * Improve the *feature table* in about page
 * Add contributors in about page
 * Clearer warning of IP address leaking on embedded videos ([@robinkooli](https://github.com/robinkooli))
 * Case insensitive search on video tags
 * Add video name in "video publish notification"
 * Add ability to autoplay next recommended video (opt in) ([@LoveIsGrief](https://github.com/LoveIsGrief))
 * Add link behind the subscribe via RSS button ([@frankstrater](https://github.com/frankstrater))
 * Support text/plain caption files
 * Speedup theme injection
 * Add ability to enable HLS in the admin panel

### Bug fixes

 * Fix audio upload
 * Handle video reports from mastodon
 * Fix videos redundancy exceeding the limit
 * Fix search when user defined video languages in their preferences
 * Don't quick transcode with the wrong pixel format
 * Hide videos abuses of muted accounts
 * Fix account avatar widths
 * Fix default `commentsEnabled` and `downloadEnabled` values on video upload/import ([@frankstrater](https://github.com/frankstrater))
 * Disable auto complete of email field when editing another user information in admin panel ([@Knackie](https://github.com/Knackie))
 * Fix federation issues with some actors (that have long descriptions, or missing optional AP fields)
 * Remove down redundancy endpoints in HLS player
 * Fix user notifications with multiple opened tabs
 * Replace "overview" by "discover" in webpage titles
 * Clearer IP debug message in admin panel
 * Fix checkbox styles when using a theme
 * Don't redirect on verify account page after login
 * Fix player captions menu after choosing a subtitle
 * Fix CLI scripts with URLs ending with a `/`
 * Fix `--since` and `--until` timezone in `peertube-import-videos` script
 * Avoid circular error in logger
 * Fix start/stop of first element when loading a playlist

***Since v2.0.0-rc.1***

### Features

 * Improve welcome/warning modals
 * Add ability to enable HLS in the admin panel

### Bug fixes

 * Fix auto index follow
 * Fix CLI scripts with URLs ending with a `/`
 * Fix `--since` and `--until` timezone in `peertube-import-videos` script ([@fflorent](https://github.com/fflorent))
 * Avoid circular error in logger
 * Fix start/stop of first element when loading a playlist


## v1.4.1

### Bug fixes

 * Fix too fast redundancy eviction
 * Fix broken auto blacklist page
 * Rename signup steps
 * Fix menu x overflow


## v1.4.0

**Since v1.3.1**

### IMPORTANT NOTES

 * **Important:** Add `plugins` directory in configuration file. **You should configure it in your production.yaml**
 * **Important:** Deprecate NodeJS 8 (support ends on [December 2019](https://github.com/nodejs/Release#release-schedule)). Please upgrade to NodeJS 10.
 * **Important:** Updated nginx template (you need to [update manually](https://github.com/Chocobozzz/PeerTube/blob/develop/support/doc/production.md#nginx))
   * Fix long server responses on dual stack servers: https://github.com/Chocobozzz/PeerTube/commit/fd2ddcae8ff4eb10bf7168ac3c8801f06b37627f
   * Improve images HTTP cache: https://github.com/Chocobozzz/PeerTube/commit/c928e1364fbdff87f27fd982710b95426a250491
 * **Important:** With the new theme system, we removed the dark mode button. Your administrator has to install [the dark theme](https://framagit.org/framasoft/peertube/official-plugins/tree/master/peertube-theme-dark)
 from their admin panel, and then users can choose this theme in their settings
 * Changed the playlist REST API to fix various issues. See https://github.com/Chocobozzz/PeerTube/pull/1998 for more information
 * Removed magnet URI support in download modal since most of the BitTorrent clients do not understand the `xs` parameter
 * Renamed `Overview` page to `Discover`

### Security

 * Moderators can only create and update regular users (thanks GGC-Project)

### Maintenance

 * Create a dedicated `package.json` for CLI tools to reduce server dependencies size
 * Add ability to set root password by environment at first start ([@darnuria](https://github.com/darnuria))
 * Removed unused `uuid` actor field (we already have a unique identifier that is the `preferredUsername`)
 * Add ability to disable PeerTube log rotation ([@NassimBounouas](https://github.com/NassimBounouas))
 * Speedup font display ([@BO41](https://github.com/BO41))
 * Improve static files HTTP cache
 * Add `--since` and `--until` parameters to import videos script to easily sync external channels ([@fflorent](https://github.com/fflorent))
 * Optimize `/watch/:uuid` endpoint
 * Optimize Sequelize (SQL ORM) queries generation (consumes less CPU)
 * Prune script is faster and can prune avatar files

### Features

 * :tada: Support Finnish, Greek and Scottish Gaelic languages
 * :tada: Add basic plugins and themes support (**beta**): https://docs.joinpeertube.org/contribute/plugins
   * Install plugins or themes from the administration panel
   * Choose a default theme for your instance
   * Users can choose the theme they want among the list of themes their administrator installed
 * :tada: Add ability to upload audio files: PeerTube will merge the audio file and the thumbnail to create a video
 * Multi step registration:
   * Add ability for new users to create their default channel
   * Guess the account username/channel username according to their display name
   * Add explanations about what the purpose of a username/channel name is, and what a channel is
 * Improve account video channels page:
   * Set it as the default page for the account page in order to avoid confusion between the account homepage and the video channel homepage
   * Display channels in rows with some of their videos
 * Support more URL parameters in embeds: `muted`, `loop`, `peertubeLink`
 * Redesign share modal and add customizations:
   * Start/stop at a specific timestamp
   * Automatically play/mute/loop the video
   * Set a specific subtitle by default
 * Group subscriptions and recently added videos in chronological order
 * Add ability for users to change their email address
 * Add ability to update the support field of all channel videos when we update the channel support field
 * Add a language filter in user preferences to display only videos in specific languages
 * Add instance follows list in a dedicated tab in the "About" page
 * Add ability to set to private a public/unlisted video or video playlist
 * Transcode in the `tmp` directory for s3fs compatibility ([@libertysoft3](https://github.com/libertysoft3))
 * Add a button to copy account username ([@NassimBounouas](https://github.com/NassimBounouas))
 * Redirect to "Local videos" page when going to the `peertube` account page
 * Rearrange search filter options ([@realityfabric](https://github.com/realityfabric))
 * Close modal after clicking on download ([@LeoMouyna](https://github.com/LeoMouyna))
 * Add ability for admins to customize emails object prefix and body signature ([@yohanboniface](https://github.com/yohanboniface))
 * Support 4K transcoding
 * Add link of the follower profile in administration ([@NassimBounouas](https://github.com/NassimBounouas))
 * Add subject field in contact form ([@NassimBounouas](https://github.com/NassimBounouas))
 * Add rate limit to registration and API endpoints
 * Add "video quota used" sortable column in user admin list ([@darnuria](https://github.com/darnuria))
 * Automatically update the playlist thumbnail according to the video at the first position (if the user did not set a specific thumbnail)
 * Automatically remove dead followings
 * Federate comment deletion if the comment was deleted by the video owner

### Bug fixes

 * Fix transcoding information in features table ([LiPek](https://github.com/LiPeK))
 * Fix tools auth with remote instances
 * Fix various issues in upload/import scripts
 * Fix redundancy exceeded quota
 * Fix login with email ([@NassimBounouas](https://github.com/NassimBounouas))
 * Fix quota display in features table
 * Fix transcoding help placement
 * Fix invisible videos in playlists
 * Fix HLS transcoding in lower resolutions
 * Fix various federation issues
 * Fix mute badge labels
 * Fix broken follow notification when the actor is deleted
 * Fix overflow and playlist block width in the watch page
 * Fix search results overflow on mobile
 * Fix infinite scroll on big screens
 * Fix start time on some HLS videos
 * Fix socket notification with multiple user tabs
 * Fix redundancy if the instance has already the file on disk
 * Fix image and plugin CSP
 * Fix video rows overflow
 * Dismiss modals on pop state
 * Go back when cancel NSFW modal


***Since v1.4.0-rc.1***

### Features

 * Add Finnish language support

### Bug fixes

 * Fix broken front end on Firefox ESR (60)
 * Fix prune storage script when using a same directory for multiple storage keys
 * Relax plugin `package.json` validation
 * Replace "overview" by "discover" in client titles
 * Change configuration: `email.object` becomes `email.subject`
 * Fix user creation by moderators
 * Fix video playlist element removal
 * Fix plugin card background color with dark theme
 * Fix lazy static route with unknown avatars (404 instead of 500)
 * Fix socket notification with multiple user tabs
 * Fix redundancy if the instance has already the file on disk
 * Fix image and plugin CSP
 * Fix video rows overflow
 * Dismiss modals on pop state
 * Go back when cancel NSFW modal


## v1.3.1

### Bug fixes

 * Fix Mastodon remote interactions
 * Fix missing video download button
 * Fix error in video upload/update form when scheduling publication
 * Fix black theme on some pages
 * Fix video import if auto blacklist is enabled


## v1.3.0

**Since v1.2.0**

### IMPORTANT NOTES

 * **nginx** Remove `text/html` from `gzip_types`: https://github.com/Chocobozzz/PeerTube/commit/7eeb6a0ba4028d0e20847b846332dd0b7747c7f8 [@bnjbvr](https://github.com/bnjbvr)
 * Add `streaming_playlists` directory in configuration file. **You should configure it in your production.yaml**
 * CSP configuration changed: it's now in a [dedicated section](https://github.com/Chocobozzz/PeerTube/blob/develop/config/production.yaml.example#L110)

### Maintenance

 * Add GitPod support ([@jankeromnes](https://github.com/jankeromnes)) that could help people to contribute on PeerTube: https://github.com/Chocobozzz/PeerTube/blob/develop/.github/CONTRIBUTING.md#online-development
 * Add reminder to restart PeerTube in upgrade script ([@ldidry](https://github.com/ldidry))
 * Add argument to dockerfile to pass options to npm run build ([@NaPs](https://github.com/NaPs))
 * Add `NOCLIENT` env support to only install server dependencies. Example: `NOCLIENT=true yarn install --pure-lockfile` ([@rigelk](https://github.com/rigelk))

### Docker

 * **Important:**: Add host network mode to the reverse proxy section (without this, it could break videos views and P2P: https://github.com/Chocobozzz/PeerTube/issues/1643#issuecomment-464789666)
 * **Important:**: Add a network section to [docker-compose.yml template](https://github.com/Chocobozzz/PeerTube/blob/develop/support/docker/production/docker-compose.yml)
and update your [.env](https://github.com/Chocobozzz/PeerTube/blob/develop/support/docker/production/.env#L8) to fix IP forwarding issue ([@Nutomic](https://github.com/nutomic))
 * Fix SMTP default configuration ([@Nutomic](https://github.com/nutomic))

### Features

 * Add video playlist support
   * A user has a default `Watch-later` playlist
   * A user can create private, unlisted or public playlists
   * An element in this playlist can start or stop at specific timestamps (you can create some kind of zapping for example)
   * The difference with a channel is that you cannot subscribe to a playlist, but you can add videos from any other user in your playlist.
   It's useful to organize your videos, or create a playlist of videos you like and share the link on the web etc
 * Add quarantine videos (auto blacklist videos on upload) feature :tada: ([@joshmorel](https://github.com/joshmorel))
 * Add Japanese & Nederlands & Português (Portugal) support
 * Add experimental HLS support
   * Better playback
   * Better bandwidth management (for both client & server)
   * Needs to store another video file per resolution, so enabling this option multiplies the videos storage by 2 (only new uploaded videos, this is not retroactive)
   * Requires ffmpeg >= 4
 * Better instance's followers management:
   * Add ability to remove an instance's follower
   * Add ability to forbid all new instance's followers
   * Add ability to manually approve new instance's followers
   * Add notification on new instance's follower
 * Improve UI:
   * Increase player default height
   * Reduce big play button border width
   * Increase thumbnail sizes
   * Add hover effect on video miniature
   * Add "my library" section in menu
   * Add missing icons in some buttons/dropdown
   * 2 rows per overview section
   * Increase video thumbnail blur ([@Zig-03](https://github.com/Zig-03))
   * Improve video miniatures list on mobile
   * Add animation when opening user notifications
 * Add ability for admins to disable the tracker (and so the P2P aspect of PeerTube, in order to improve users privacy for example)
 * Add original publication date attribute to videos, and add ability to filter on it (Andrés Maldonado)
 * Add video miniature dropdown
 * Add ability for admins to declare their instance as dedicated to NSFW content
 * Improve SEO (there is still work to be done)
 * Login is now case insensitive (if using official web client)
 * Add NSFW policy & users signup policy & auto blacklist strategy in features table in about page
 * Improve comment deletion warning
 * Restore videos list component on history back
 * Add ability to consult server logs in admin
 * Allow administrators to change/reset a user's password ([@rigelk](https://github.com/rigelk))
 * Add a debug page to help admins to fix IP configuration issues
 * Add ability for admins to limit users videos history size
 * Add ability for admins to delete old remote videos views (reduce database size)
 * Optimize video update page load
 * Less refresh jobs
 * Cleanup invalid AP rates/comments/shares
 * Better videos redundancy config error handling
 * Check emails are enabled if the admin requires email verification ([@joshmorel](https://github.com/joshmorel))
 * Add `Add /accounts/:username/ratings endpoint` ([@yohanboniface](https://github.com/yohanboniface))
 * Allow to control API rates limit from configuration ([@yohanboniface](https://github.com/yohanboniface))

### Bug fixes

 * Don't notify prior to scheduled update ([@joshmorel](https://github.com/joshmorel))
 * Fix account description database error
 * Fix Pleroma follow
 * Fix greek label
 * Fix email notification for some users
 * Fix translation of "Copy magnet URI"
 * Fix negative seconds by displaying 0 instead [@zacharystenger](https://github.com/zacharystenger)
 * Fix URL in video import notification
 * Don't close help popover when clicking on it
 * Fix `tmp` directory cleanup
 * Fix custom CSS help
 * Fix JSONLD context
 * Fix privacy label display in upload form
 * Fix my account settings responsiveness
 * Fix keyboard icon transparency ([@gbip](https://github.com/gbip))
 * Fix contact admin button overflow
 * Wait config to be loaded before loading login/signup
 * Privacy is optional in upload API endpoint
 * Fix hotkeys help popup overflow

***Since v1.3.0-rc.2***

### Bug fixes

 * Fix duplicates in playlist add component
 * Fix crash in files cache
 * Fix playlist view/update 403
 * Fix search with bad webfinger handles


## v1.2.1

### Bug fixes

 * **Important:** Fix invalid `From` email header in contact form that could lead to the blacklisting of your SMTP server
 * Fix too long display name overflow in menu
 * Fix mention notification when a remote account mention a local account that has the same username than yours
 * Fix access to muted servers table for moderators
 * Don't crash notification popup on bug
 * Fix reset password script that leaks password on invalid value


## v1.2.0

### BREAKING CHANGES

 * **Docker:** `PEERTUBE_TRUST_PROXY` env variable is now an array ([LecygneNoir](https://github.com/LecygneNoir))
 * **Docker:** Check you have all the storage fields in your `/config/production.yaml` file: https://github.com/Chocobozzz/PeerTube/blob/develop/support/docker/production/config/production.yaml#L34
 * **nginx:** Add redundancy endpoint in static file. **You should add it in your nginx configuration: https://github.com/Chocobozzz/PeerTube/blob/develop/support/doc/production.md#nginx**
 * **nginx:** Add socket io endpoint. **You should add it in your nginx configuration: https://github.com/Chocobozzz/PeerTube/blob/develop/support/doc/production.md#nginx**
 * Moderators can manage users now (add/delete/update/block)
 * Add `tmp` and `redundancy` directories in configuration file. **You should configure them in your production.yaml**

### Maintenance

 * Check free storage before upgrading in upgrade script ([@Nutomic](https://github.com/nutomic))
 * Explain that PeerTube must be stopped in prune storage script
 * Add some security directives in the systemd unit configuration file ([@rigelk](https://github.com/rigelk) & [@mkoppmann](https://github.com/mkoppmann))
 * Update FreeBSD startup script ([@gegeweb](https://github.com/gegeweb))

### Docker

 * Patch docker entrypoint to speed up the chown at startup ([LecygneNoir](https://github.com/LecygneNoir))

### Features

 * Add Russian, Polish and Italian languages
 * Add user notifications:
   * Notification types:
     * Comment on my video
     * New video from my subscriptions
     * New video abuses (for moderators)
     * Blacklist/Unblacklist on my video
     * Video import finished (error or success)
     * Pending video published (after transcoding or a scheduled update)
     * My account or one of my channel has a new follower
     * Someone (except muted accounts) mentioned me in comments
     * A user registered on the instance (for moderators)
   * Notification actions:
     * Add a web notification
     * Send an english email
 * Add contact form in about page (**enabled by default**)
 * Add ability to unfederate a local video in blacklist modal (**checkbox checked by default**)
 * Support additional video extensions if transcoding is enabled (**enabled by default**)
 * Redirect to the last url on login
 * Add ability to automatically set the video caption in URL. Example: https://peertube2.cpy.re/videos/watch/9c9de5e8-0a1e-484a-b099-e80766180a6d?subtitle=ru
 * Automatically enable the last selected caption when watching a video
 * Add ability to disable, clear and list user videos history
 * Add a button to help to translate peertube
 * Add text in the report modal to explain to whom the report will be sent
 * Open my account menu entries on hover
 * Explain what features are enabled on the instance in the about page
 * Add an error message in the forgot password modal if the instance email system is not configured
 * Add sitemap
 * Add well known url to change password ([@rigelk](https://github.com/rigelk))
 * Remove 8GB video upload limit on client side. There may still be such limit depending on the reverse proxy configuration ([@scanlime](https://github.com/scanlime))
 * Add CSP ([@rigelk](https://github.com/rigelk) & [@Nutomic](https://github.com/nutomic))
 * Update title and description HTML tags when rendering video HTML page
 * Add webfinger support for remote follows ([@acid-chicken](https://github.com/acid-chicken))
 * Add tooltip to explain how the trending algorithm works ([@auberanger](https://github.com/auberanger))
 * Warn users when they want to delete a channel because they will not be able to create another channel with the same name
 * Warn users when they leave the video upload/update (on page refresh/tab close)
 * Set max user name, user display name, channel name and channel display name lengths to 50 characters ([@McFlat](https://github.com/mcflat))
 * Increase video abuse length to 3000 characters
 * Add totalLocalVideoFilesSize in the stats endpoint

### Bug fixes

 * Fix the addition of captions to a video
 * Fix federation of some videos
 * Fix NSFW blur on search
 * Add error message when trying to upload .ass subtitles
 * Fix default homepage in the progressive web application
 * Don't crash on queue error
 * Fix EXDEV errors if you have multiple mount points
 * Fix broken audio in transcoding with some videos
 * Fix crash on getVideoFileStream issue
 * Fix followers search
 * Remove trailing `/` in CLI import script ([@HesioZ](https://github.com/HesioZ/))
 * Use origin video url in canonical tag
 * Fix captions in HTTP fallback
 * Automatically refresh remote actors to fix deleted remote actors that are still displayed on some instances
 * Add missing translations in video embed page
 * Fix some styling issues in dark mode
 * Fix transcoding issues with some videos
 * Fix Mac OS mkv/avi upload
 * Fix menu overflow on mobile
 * Fix ownership button icons ([@joshmorel](https://github.com/joshmorel))


## v1.1.0

***Since v1.0.1***

### BREAKING CHANGES

 * **Docker:** `PEERTUBE_TRUST_PROXY` env variable is now an array ([LecygneNoir](https://github.com/LecygneNoir))

### Maintenance

 * Improve REST API documentation ([@rigelk](https://github.com/rigelk))
 * Add basic ActivityPub documentation ([@rigelk](https://github.com/rigelk))
 * Add CLI option to run PeerTube without client ([@rigelk](https://github.com/rigelk))
 * Add manpage to peertube CLI ([@rigelk](https://github.com/rigelk))
 * Make backups of files in optimize-old-videos script ([@Nutomic](https://github.com/nutomic))
 * Allow peertube-import-videos.ts CLI script to run concurrently ([@McFlat](https://github.com/mcflat))

### Scripts

 * Use DB information from config/production.yaml in upgrade script ([@ldidry](https://github.com/ldidry))
 * Add REPL script ([@McFlat](https://github.com/mcflat))

### Docker

 * Add search and import settings env settings env variables ([@kaiyou](https://github.com/kaiyou))
 * Add docker dev image ([@am97](https://github.com/am97))
 * Improve docker compose template ([@Nutomic](https://github.com/nutomic))
   * Add postfix image
   * Redirect HTTP -> HTTPS
   * Disable Træfik web UI

### Features

 * Automatically resume videos if the user is logged in
 * Hide automatically the menu when the window is resized ([@BO41](https://github.com/BO41))
 * Remove confirm modal for JavaScript/CSS injection ([@scanlime](https://github.com/scanlime))
 * Set bitrate limits for transcoding ([@Nutomic](https://github.com/nutomic))
 * Add moderation tools in the account page
 * Add bulk actions in users table (Delete/Ban for now)
 * Add search filter in admin users table
 * Add search filter in admin following
 * Add search filter in admin followers
 * Add ability to list all local videos
 * Add ability for users to mute an account or an instance
 * Add ability for administrators to mute an account or an instance
 * Rename "News" category to "News & Politics" ([@daker](https://github.com/daker))
 * Add explicit error message when changing video ownership ([@lucas-dclrcq](https://github.com/lucas-dclrcq))
 * Improve description of the HTTP video import feature ([@rigelk](https://github.com/rigelk))
 * Set shorter keyframe interval for transcoding (2 seconds) ([@Nutomic](https://github.com/nutomic))
 * Add ability to disable webtorrent (as a user) ([@rigelk](https://github.com/rigelk))
 * Make abuse-delete clearer ([@barbeque](https://github.com/barbeque))
 * Adding minimum signup age conforming to ceiling GPDR age ([@rigelk](https://github.com/rigelk))
 * Feature/description support fields length 1000 ([@McFlat](https://github.com/mcflat))
 * Add background effect to activated menu entry
 * Improve video upload error handling
 * Improve message visibility on signup
 * Auto login user on signup if email verification is disabled
 * Speed up PeerTube startup (in particular the first one)
 * Delete invalid or deleted remote videos
 * Add ability to admin to set email as verified ([@joshmorel](https://github.com/joshmorel))
 * Add separators in user moderation dropdown

### Bug fixes

 * AP mimeType -> mediaType
 * PeerTube is not in beta anymore
 * PeerTube is not in alpha anymore :p
 * Fix optimize old videos script
 * Check follow constraints when getting a video
 * Fix application-config initialization in CLI tools ([@Yetangitu](https://github.com/Yetangitu))
 * Fix video pixel format compatibility (using yuv420p) ([@rigelk](https://github.com/rigelk))
 * Fix video `state` AP context  ([tcitworld](https://github.com/tcitworld))
 * Fix Linked Signature compatibility
 * Fix AP collections pagination
 * Fix too big thumbnails (when using URL import)
 * Do not host remote AP objects: use redirection instead
 * Fix video miniature with a long name
 * Fix video views inconsistencies inside the federation
 * Fix video embed in Wordpress Gutenberg
 * Fix video channel videos url when scrolling
 * Fix player progress bar/seeking when changing resolution
 * Fix search tab title with no search
 * Fix YouTube video import with some videos

***Since v1.1.0-rc.1***

### Bug fixes

 * Fix AP infinite redirection
 * Fix trending page


## v1.0.1

### Security/Maintenance/Federation

 * Add HTTP Signature in addition to Linked Signature:
    * It's faster
    * Will allow us to use RSA Signature 2018 in the future without too much incompatibilities in the peertube federation


## v1.0.0

### SECURITY

 * Add more headers to HTTP signature to avoid actor impersonation by replaying modified signed HTTP requests (thanks Thibaut Girka)

### Bug fixes

 * Check video exists before extending expiration
 * Correctly delete redundancy files
 * Fix account URI in remote comment modal ([@rigelk](https://github.com/rigelk))
 * Fix avatar update
 * Avoid old issue regarding duplicated hosts in database


## v1.0.0-rc.2

### Bug fixes

 * Fix config endpoint


## v1.0.0-rc.1

### Features

 * Allow specification of channel ID in `peertube-upload.js` ([@anoadragon453](https://github.com/anoadragon453))
 * Show last commit hash alongside server version in footer ([@rigelk](https://github.com/rigelk))
 * Add comment feeds in watch page

### Bug fixes

 * Fix dnt route (yes again, but now we have unit tests for this route :D)
 * Check video channel name is unique when creating a new one
 * Fix video fps validator (prevent redundancy/refresh of some old videos)
 * Allow empty search on client side ([@rigelk](https://github.com/rigelk))
 * Correctly forward comment deletion


## v1.0.0-beta.16

### BREAKING CHANGES

 * Add prompt to upgrade.sh to install pre-release version ([@Nutomic](https://github.com/nutomic))

### Features

 * Add shortcuts icon in menu
 * Improve overview section titles
 * Check old password before change ([@BO41](https://github.com/BO41))
 * Adding frame-by-frame hotkey support in player ([@rigelk](https://github.com/rigelk))

### Bug fixes

 * Stop seeding torrents after a failed import
 * Fix player crashing the web browser
 * Fix player performance with small devices
 * Fix some untranslated strings
 * Fix video files duplicated when fps is null ([@rigelk](https://github.com/rigelk))
 * Fix video import of some youtube videos
 * Fix (long) video description when importing by url
 * Fix Mastodon federation with a comment reply
 * Correctly delete directories on import
 * Remove duplicated videos on unfollow/delete redundancy
 * Fix 404 on manifest
 * Hide useless error when destroying fake renderer
 * Display other videos on big screens on the right of the watch page
 * Fix no other videos displayed on some videos
 * Fix hidden advanced options in upload form
 * Fix message space on video upload cancel ([@rigelk](https://github.com/rigelk))
 * Fix error when updating many video captions
 * Fix "my account" subtitles
 * Fix error when clicking on the disabled publish button
 * Increase timeout on upload endpoint
 * Fix redundancy with videos already duplicated by another instance(s)
 * Correctly delete files on failed import


## v1.0.0-beta.15

### Features

 * Improve subscription button ([@rigelk](https://github.com/rigelk))
  * Display it for unlogged users
  * Add RSS feed
  * Allow remote follow
 * Allow remote comment ([@rigelk](https://github.com/rigelk))
 * Support Simplified Chinese ([@SerCom-KC](https://github.com/SerCom-KC))

### Bug fixes

 * Fix redundancy with old PeerTube torrents
 * Fix crash with `/static/dnt-policy/dnt-policy-1.0.txt` route
 * Fix redundancy totalVideos stats
 * Reduce video import TTL to 1 hour
 * Only duplicate public videos


## v1.0.0-beta.14

### Features

 * Video redundancy system (experimental)
 * Add peertube script (see [the doc](/support/doc/tools.md#cli-wrapper)) ([@rigelk](https://github.com/rigelk))
 * Improve download modal ([@rigelk](https://github.com/rigelk))
 * Add redirect after login ([@BO41](https://github.com/BO41))
 * Improve message when removing a user
 * Improve responsive on small screens
 * Improve performance:
   * Overview endpoint
   * SQL requests of watch page endpoints
   * SQL requests of ActivityPub endpoints
   * Cache user token
   * Videos infinite scroll in the web browser
 * Add warning if one of the storage directory is in the peertube production directory
 * Auto focus first field on login ([@rigelk](https://github.com/rigelk))
 * Add chevron hotkeys to change playback rate ([@rigelk](https://github.com/rigelk))

### Bug fixes

 * Fix 24 hours delay to process views
 * Fix tag search on overview page
 * Handle actors search beginning with '@'
 * Fix "no results" on overview page
 * Fix iOS player playback/subtitles menu
 * Fix description/comments that break the video watch page
 * Don't get recommended videos twice
 * Fix admin access to moderators
 * Fix nav tab and tag color in dark theme ([@rigelk](https://github.com/rigelk))
 * Fix help popover overflow ([@rigelk](https://github.com/rigelk))
 * Fix comment deletion with mastodon (only with new comments)


## v1.0.0-beta.13

### Features

 * Improve keyboard navigation ([@rigelk](https://github.com/rigelk))
 * Remember theme in local storage ([@rigelk](https://github.com/rigelk))

### Bug fixes

  * Fix upgrade/installation on node 8.12 (bcrypt issue)
  * Fix video channel deletion
  * Fix video channel RSS
  * Fix video views increment


## v1.0.0-beta.12

**If you have not updated to v1.0.0-beta.10, see the v1.0.0-beta.10.pre.1 changelog, in particular how to upgrade**

### BREAKING CHANGES

 * Users can now use the name they want for their channel.
 We will therefore favour the display of video channel handles/names instead of account in the future.

### Documentation

 * Add SECURITY.md document
 * Add TCP/IP tuning template to prevent buffer bloat/latency ([@scanlime](https://github.com/scanlime))
 * Add `parse-log` admin tool documentation
 * Improve README schemas ([@Edznux](https://github.com/edznux))

### nginx template

 * Add gzip support ([@scanlime](https://github.com/scanlime))

### Docker template

 * Add quota to the docker configuration values ([@kaiyou](https://github.com/kaiyou))

### Features

 * Add portuguese and swedish languages
 * Support user subscriptions
 * Add ability to search videos or channels with their URL/handle (can be opt-out by the admin)
 * Add "videos overview" page (pick randomly some categories/tags/channels and display their videos)
 * Add ability to set a name (left part of the handle) to a channel instead of UUID
 * Users can "give" their videos to other local users (WIP, feedback welcome) ([@grizio](https://github.com/grizio))
 * Add keyboard shortcuts (press `?` to see them) ([@rigelk](https://github.com/rigelk))
 * Add ability to set daily video upload quota to users ([@Nutomic](https://github.com/nutomic))
 * Add user email verification (can be opt-in by the admin) ([@joshmorel](https://github.com/joshmorel))
 * Improve video watch page style ([@rigelk](https://github.com/rigelk))
 * Trending page takes into account views from the last x days (defined by the admin in the configuration file)
 * Add "start at" checkbox in the video share modal
 * Add instance capabilities table in the signup page ([@rigelk](https://github.com/rigelk))
 * Improve video abuses display in admin ([@Nutomic](https://github.com/nutomic))
 * Add "my videos" shortcut in menu ([@LeoMouyna](https://github.com/LeoMouyna))
 * Support 0.75 and 1.25 playback speeds ([@Glandos](https://github.com/Glandos))
 * Improve error message on actor name conflict
 * Improve videos list/search SQL query (split it into 2 queries)
 * Make left menu show the scrollbar only on hover/focus ([@rigelk](https://github.com/rigelk))
 * Other videos column in watch page show related tagged videos if possible ([@jorropo](https://github.com/jorropo))
 * Password change errors more friendly ([@jorropo](https://github.com/jorropo))
 * Improve labels for video privacies (video upload/update)
 * Add theming via CSS custom properties ([@rigelk](https://github.com/rigelk))
 * Add dark theme ([@rigelk](https://github.com/rigelk))
 * Add input color to cope with browser themes ([@rigelk](https://github.com/rigelk))

### Bug fixes

 * Fix player video playback (videos never ends or infinite load after seeking)
 * Fix video URL import with videos having a small title
 * Make HSTS opt-in and leave it to the reverse-proxy ([@rigelk](https://github.com/rigelk))
 * Fix search results on mobile
 * Do not import live streaming
 * Fix NSFW filter when the instance decides to hide them and the user decides to list them
 * Delete highlighted comment too if needed
 * Fix ffmpeg auto thread admin configuration ([@jorropo](https://github.com/jorropo))
 * ActivityPub: use height instead of width to represent the video resolution
 * Fix thumbnail/preview in upload.js script
 * Fix import-videos.js duplicate detection
 * Fix occitan language label


## v1.0.0-beta.11

**If you have not updated to v1.0.0-beta.10, see the v1.0.0-beta.10.pre.1 changelog, in particular how to upgrade**

### Features

 * Add ability to import videos from a URL (YouTube, Dailymotion, Vimeo, raw file etc) or torrent file/magnet.
 Should be explicitly enabled by the administrator in the configuration file
 * Add german, spanish, taiwan (traditional chinese) and occitan languages
 * Add ability to delete our account
 * Add ability to ban a user
 * Add ability to set a moderation comment to an abuse
 * Add state (pending, accepted, rejected) attribute to an abuse
 * Add ability to set a reason when blacklisting a video
 * Add ability to blacklist local videos
 * Improve abuse and blacklist tables
 * Add user quota used in users list
 * Tracker only accept known infohash (avoid people to use your tracker for files unrelated to PeerTube)
 * Add database pool configuration ([@rigelk](https://github.com/rigelk))
 * Add audit log ([@Nautigsam](https://github.com/Nautigsam))
 * Add ffmpeg nice and auto thread ([@jorropo](https://github.com/jorropo))
 * Upgrade to bootstrap 4
 * DNT support

### Bug fixes

 * Fix videos FPS federation
 * Cleanup request files on bad request
 * Handle truncated markdown links
 * Fix dropdown position in menu
 * Translate subtitle languages in player
 * Translate player according the language of the interface
 * Fix reset my password button ([@joshmorel](https://github.com/joshmorel))


## v1.0.0-beta.10

**See the v1.0.0-beta.10.pre.1 changelog, in particular how to upgrade**

### Bug fixes (from beta.10.pre.3)

 * Fix caption upload on Mac OS


## v1.0.0-beta.10.pre.3

**See the v1.0.0-beta.10.pre.1 changelog, in particular how to upgrade**

### Bug fixes (from beta.10.pre.2)

 * Try to fix the infinite creation of Delete actor jobs by deleting kue migration
 * Cleanup SQL indexes
 * Try to optimize SQL search query
 * Try to optimize videos list SQL query
 * Add more logs and fix logger when having an error
 * Move subscription helper in the account line in video watch page
 * Fix responsive on videos search
 * Refresh orphan actors
 * Don't send a follow request if the follow was already accepted


## v1.0.0-beta.10.pre.2

**See the v1.0.0-beta.10.pre.1 changelog, in particular how to upgrade**

### Bug fixes (from beta.10.pre.1)

 * Fix captions/subtitles freeze in player
 * Fix attribute label width in video watch page
 * Fix player playback in Chrome
 * Revert SQL optimization when listing videos: it breaks the connection pool of some instances


## v1.0.0-beta.10.pre.1

This version is a pre release because it contains many important changes, and requires manual steps before upgrading.

**Important:** Before upgrading run the following commands (no need to stop PeerTube) on your PeerTube database (in this example it's *peertube_prod*):

```
sudo -u postgres psql peertube_prod -c 'CREATE EXTENSION IF NOT EXISTS unaccent;'
sudo -u postgres psql peertube_prod -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm;'
```

You will need [PostgreSQL Contrib](https://www.postgresql.org/docs/9.6/static/contrib.html).

### BREAKING CHANGES

 * Require `unaccent` and `pg_trgm` PostgreSQL extension for the PeerTube database
 * `category` filter param is replaced by `categoryOneOf`
 * Switch job queue to [Bull](https://github.com/OptimalBits/bull). **PeerTube will not migrate your old pending jobs in this new queue manager**
 * Update nginx template (you need to [update manually](https://github.com/Chocobozzz/PeerTube/blob/develop/support/doc/production.md#nginx))
 * Update default cache size configurations
 * Update search API route: `/videos/search` becomes `/search/videos`
 * Needs Redis >= 2.8.18

### Features

 * Add ability to change the language of the interface (currently available: english, french, basque, catalan, czech and esperanto)
 * Subtitles/captions support (.srt and .vtt)
 * Add advanced search
 * Add ability to click on category/language/licence/tags in watch page
 * Improve explanations of P2P & Privacy section in about page
 * Avoid design latency when the admin set custom CSS
 * Add ability to update video channel avatar
 * Limit video resolution depending on the video element size (Nitesh Sawant)
 * Show "Other videos" on a <1300px viewport ([@Simounet](https://github.com/simounet))
 * Add QR code to share videos URL ([@DeeJayBro](https://github.com/DeeJayBro))
 * Add "agree to the terms" checkbox in registration form
 * Add tracker rate limiter
 * Add author URL in OEmbed response
 * Display username instead of email in menu
 * Clarifying what extensions are accepted for upload ([@rigelk](https://github.com/rigelk))
 * Thumbnail support for RSS feeds ([@rigelk](https://github.com/rigelk))
 * Open CORS on API and static resources ([@rezonant](https://github.com/rezonant)
 * B-adapt 1 and B-frames 16 on ffmpeg transcoding:  ([@Anton-Latukha](https://github.com/Anton-Latukha)). See https://github.com/Chocobozzz/PeerTube/pull/774 for more information
 * Support Redis socket ([@rigelk](https://github.com/rigelk))
 * Improve video `start` param to support string times (for example: 2m42s))
 * Display table next/prev/first/last icons in admin tables
 * NodeInfo support ([@rigelk](https://github.com/rigelk))
 * Improve HTTP headers security ([@rigelk](https://github.com/rigelk))
 * Improve client accessibility (for screen reader users etc)
 * Optimize SQL requests (in particular the one to list videos)
 * Optimize images ([@jorropo](https://github.com/jorropo))
 * Add esperanto, lojban, klingon and kotava (audio/subtitle) languages
 * Allow uploads of videos <8GB (*experimental*)
 * Handle FPS > 30 (*experimental*)

### Bug fixes

 * Fix avatars/thumbnails update (cache issue)
 * Fix pagination on admin job table when changing the job state
 * Fix SQL transaction retryer log
 * Correctly handle error when remote instance is down
 * Fix account videos URL when scrolling
 * Avoid commenting twice by disabling comment submit button when sending the comment
 * Reset confirm component input when closing it
 * Fix video speed when video resolutions changes ([@grizio](https://github.com/grizio))
 * Disable hotkeys modifiers for numbers ([@rigelk](https://github.com/rigelk))
 * Reset published date on video publish (scheduled or after a transcoding)
 * Avoid 404 title on the first page load
 * Fix forgot password message regarding email
 * Remove scroll to top when closing the menu ([@ebrehault](https://github.com/ebrehault))
 * Use UUID for channel link in watch page

### Docker

 * Add PEERTUBE_SMTP_DISABLE_STARTTLS config env


## v1.0.0-beta.9

### Features

 * Theater/Cinema mode in player
 * Add ability to wait transcoding before publishing it
 * Add ability for uploaders to schedule video update
 * Add time display to see where we seek the video
 * Add title in player peers info to show total downloaded/uploaded data
 * Provide magnet URI in player and download modal ([@rigelk](https://github.com/rigelk))
 * Add warning if the domain name is different from the one of the first start of Peertube
 * Add resolution to create-transcoding-job script ([@fflorent](https://github.com/fflorent))

### Bug fixes

 * Fix dislikes number in video watch page
 * Fix import when the imported file has the same extension than an already existing file
 * Fix bad RSS descriptions when filtering videos by account or channel
 * Fix RSS results limit
 * Fix glitch when updating player volume
 * Use local object URLs for feeds
 * Automatically jump to the highlighted thread
 * Fix account link width on video view ([@sesn](https://github.com/sesn))
 * Prevent commenting twice
 * Blue links color in comments
 * Fix quota precision in users list
 * Handle markdown in account/video channel pages
 * Fix avatar image in channel page
 * Fix slow HTTP fallback on Firefox
 * Do not create a user with the same username than another actor name
 * Reset search on page change
 * Fix images size limit
 * Log torrent errors/warnings in the console, instead of disturbing users


## v1.0.0-beta.8

### Features

 * Docker:
   * Add disable_starttls and transcoding configuration variables
   * `.env` file to define env variables (instead of defining them in `docker-compose.yml`)
   * Some improvements that should make the upgrades less painful
 * Add ability to manually run transcoding jobs (admin with CLI)
 * Add ability to import a video file (admin with CLI)
 * Add context menu to the player
 * Add number of videos published by an account/video channel
 * Improve player progress bar
 * Improve Twitter configuration help tooltips
 * Pick average video file instead of max quality in "Auto" resolution mode
 * Increase access token lifetime to 1 day
 * Add video comments RSS

### Bug fixes

 * Clicking on "Download" correctly opens a popup to download the video
 (instead of opening the video in a new tab)
 * Fix frequent logout
 * Fix `publishedAt` video attribute when following a new instance
 * Correctly resumes the video on "PeerTube" link click in embed
 * Fix markdown links truncation
 * Fix account/channel pages not updated if we only change the account/channel
 * Fix player resolution change that plays even if the video was paused
 * Fix posting view in embed that contains search params
 * Fix video watch tooltips regarding subscriptions by using the account name
 instead of the display name
 * Rename "my settings" to "my account" in menu


## v1.0.0-beta.7

### BREAKING CHANGES

 * Account client URLs are now `/accounts/{username}/` (and not `/accounts/{id}/`)

### Documentation

 * Better documentation on how to deploy with Docker: https://github.com/Chocobozzz/PeerTube/blob/develop/support/doc/docker.md

### Features

 * Add short description in about page
 * Add owner account name in video channel page
 * Improve performance in ActivityPub controllers
 * Video **support** field inherits video channel **support** field when uploading/updating a video
 * Resume video when clicking on "PeerTube" link in embed

### Bug fixes

 * Fix player on Android
 * Fix player when Firefox has cookies disabled
 * Reload "my videos" after a delete
 * Fix missing key configuration when upgrading with Docker
 * Fix CC audience in Activity Pub objects/activities


## v1.0.0-beta.6

### Features

 * Handle concurrent requests in cache middleware
 * Add ability to enable registration by IP

### Bug fixes

 * Fix insane SQL request when loading all video attributes


## v1.0.0-beta.5

### BREAKING CHANGES

 * Update Docker Compose (https://github.com/Chocobozzz/PeerTube/commit/fd5e57bbe2accbdb16b6aa65337c5ef44b5bd8fb)
 * Rename client routes:
   * `/admin/users/add` to `/admin/users/create`
   * `/videos/edit/:uuid` to `/videos/update/:uuid`
   * `/admin/users/:id/update` to `/admin/users/update/:id`


### Features

 * Adding basic helpers to guide users for comments/subscribe to accounts
 * Add ability to move a video in another channel
 * Improve web browser RAM consumption when watching (long) videos
 * Support robots.txt in configuration
 * Add ability to select the Redis database in configuration


### Bug fixes

 * Fix error message on token expiration
 * Increase menu icon size
 * Add timeout and TTL to request jobs to fix stuck job
 * Fix responsive account about page
 * Fix updating description account
 * Account/video channel descriptions are not required anymore
 * Fix video channel description and support max length (500 characters now)
 * Fix "..." for buttons (delete/edit) in admin tables
 * Fix overflow in markdown textarea preview
 * Add ability to embed videos in a Twitter card
 * Use `publishedAt` attribute when sorting videos
 * Fix concurrent requests in videos list
 * Fix player on iOS


## v1.0.0-beta.4

### BREAKING CHANGES

 * Hide by default NSFW videos. Update the `instance.default_nsfw_policy` configuration to `blur` to keep the old behaviour
 * Move video channels routes:
   * `/videos/channels` routes to `/video-channels`
   * `/videos/accounts/{accountId}/channels` route to `/accounts/{accountId}/video-channels`
 * PeerTube now listen on 127.0.0.1 by default
 * Use ISO 639 for language (*en*, *es*, *fr*...)
   * Tools (`import-videos`...) need the language ISO639 code instead of a number
   * API (`upload`, `update`, `list`...) need/return the language ISO639 code instead of a number

### Features

 * Add `publishedAt` attribute to videos
 * Improve player:
   * Smooth progress bar
   * Settings menu
   * Automatic resolution (depending on the user bandwidth)
   * Some animations/effects
   * More reactive when clicking on play
   * Handle autoplay blocking by some web browsers
   * Better responsive
   * Add ability to link a specific timestamp. Example: https://peertube2.cpy.re/videos/watch/f78a97f8-a142-4ce1-a5bd-154bf9386504?start=58
 * Add an id to the body to override current CSS (for custom CSS)
 * Add privacy argument to `upload.ts` script
 * RSS/Atom/JSON-feed for videos recently-added/trending/account
 * Support hostname binding in the configuration
 * Add ability to click on an account in the video watch page (link to a search)
 * Better responsive on many comment replies
 * Move follows in the job queue
 * Add ability to choose the NSFW videos policy: hide, blur or display. Could be overrode by the user
 * Add video privacy information in *my videos page*
 * Use the video name for the torrent file name instead of the UUID
 * Handle errors in embed (video not found, server error...)
 * Account view (videos uploaded by this account + video channel owned by this account + about pages)
 * Video channel view (videos uploaded in this channel + about pages)
 * Video channel management (avatar update is still missing)

### Bug fixes

 * Fix "show more" description on video change
 * Accept unlisted comments
 * Don't start application until all components were initialized
 * Fix word-break in video description and video comments
 * Don't add a `.` after the URL in the "forgot password" email



## v1.0.0-beta.3

### Features

 * Add hover background color in menu
 * Add info about the initial user quota in the registration form
 * Add link to register in the login form
 * Prevent brute force login attack

### Bug fixes

 * Fix bad federation with videos with special utf characters in description (again)
 * Fix views system behind a reverse proxy


## v1.0.0-beta.2

### Features

 * More logging in SMTP module
 * Add option to disable starttls in SMTP module
 * Update STUN servers (using framasoft.org and stunprotocol.org now)
 * Min comment length is 1 now (useful for emoji...)
 * Better embed video player in small screens
 * Reduce display time of title/description/control bar in embed on inactivity
 * Add sign languages for videos attribute
 * Add autoplay parameter for embed
 * Videos search on account username and host too
 * Redirect to homepage on empty search

### Bug fixes

 * Fix mentions in comment replies
 * Logo/Title redirects to the default route
 * Fix bad federation with videos with special utf characters in description
 * Fix pagination on mobile
 * Use instance name for page titles
 * Fix bad id for Create activities (ActivityPub)
 * Handle inner actors instead of just handling actor ids (ActivityPub)
 * Fallback to torrent file if infohash is incorrect
 * Fix admin config errors display/validation
 * Add public to Announces (ActivityPub)
 * Fix inability to run client when cookies are disabled
 * Fix words breaking in videos description
 * Graceful exit when import videos script fails
 * Fix import videos with long names
 * Fix login with a password containing special characters
 * Fix player error flickering with an unsupported video format
 * Fix comment delete federation
 * Fix communication of a PeerTube instance and Mastodon
 * Fix custom configuration with number values


## v1.0.0-beta.1

Nothing new here, but PeerTube is stable enough for being in beta now.


## v1.0.0-alpha.9

### BREAKING CHANGES

 * Update videos list/search/get API response:
   * Removed `resolution` field
   * Removed `resolutionLabel` field
   * Removed `category` field
   * Removed `categoryLabel` field
   * Removed `licence` field
   * Removed `licenceLabel` field
   * Removed `language` field
   * Removed `languageLabel` field
   * Removed `privacy` field
   * Removed `privacyLabel` field
   * Added `resolution.id` field
   * Added `resolution.label` field
   * Added `category.id` field
   * Added `category.label` field
   * Added `licence.id` field
   * Added `licence.label` field
   * Added `language.id` field
   * Added `language.label` field
   * Added `privacy.id` field
   * Added `privacy.label` field

### Bug fixes

 * Fix video_share_url duplicate key on failed transcoding job


## v1.0.0-alpha.8

### Features

 * Add ability to set a short instance description


## v1.0.0-alpha.7

### BREAKING CHANGES

 * Update videos list/search API response:
   * Removed `accountName` field
   * Removed `serverHost` field
   * Added `account.name` field
   * Added `account.displayName` field
   * Added `account.host` field
   * Added `account.url` field
   * Added `account.avatar` field
 * Update video abuses API response:
   * Removed `reporterUsername` field
   * Removed `reporterServerHost` field
   * Removed `videoId` field
   * Removed `videoUUID` field
   * Removed `videoName` field
   * Added `reporterAccount` field
   * Added `video.id` field
   * Added `video.name` field
   * Added `video.uuid` field
   * Added `video.url` field

### Features

 * Add "Local" in menu that lists only local videos


## v1.0.0-alpha.4

### Features

 * Add iOS support


## v1.0.0-alpha.1

### Features

 * Add messages about privacy and P2P
 * Add stats route
 * Add playback setting


## v0.0.29-alpha

### BREAKING CHANGES

 * Use only 1 thread for transcoding by default

### Features

 * Add help to JS/CSS custom configuration inputs
 * Keep ratio in video thumbnail generation
 * Handle video in portrait mode

### Bug fixes

 * Fix complete description on some videos
 * Fix job sorting in administration


## v0.0.28-alpha

### BREAKING CHANGES

 * Enable original file transcoding by default in configuration
 * Disable transcoding in other definitions in configuration

### Features

 * Fallback to HTTP if video cannot be loaded
 * Limit to 30 FPS in transcoding


## v0.0.27-alpha

### Features

 * Add ability for admin to inject custom JavaScript/CSS
 * Add help tooltip on some fields

### Bug fixes

 * Fix comment reply highlighting


## v0.0.26-alpha

### BREAKING CHANGES

 * Renamed script `import-youtube.js` to `import-videos.js`
 * Renamed `import-video.js` argument `youtube-url` to `target-url`

### Features

 * Add "Support" attribute/button on videos
 * Add ability to import from all [supported sites](https://rg3.github.io/youtube-dl/supportedsites.html) of youtube-dl

### Bug fixes

 * Fix custom instance name overflow


## v0.0.25-alpha

### Features

 * Add ability to link a specific comment

### Bug fixes

 * Fix avatars on video watch page


## v0.0.24-alpha

### Features

* Publish comments with *ctrl + enter*

### Bug fixes

* Don't stuck on active jobs
* Fix deleting a video with comments
* Fix infinite scroll (videos list)
