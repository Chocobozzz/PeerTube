# Changelog

## v0.8.0

 * Security hardening:
 * Faster ffmpeg processing of remote inputs
 * Fix audio desync in live replays
 * Fix studio editing with recent ffmpeg versions
 * Fix studio jobs with only intro/outro/cut tasks
 * Fix bad audio bitrate
 * Fix audio download with a webp thumbnail
 * Force re-encode of videos with rotation info
 * Keep 3D packing of videos that declare it
 * Limit resource usage when generating thumbnails

## v0.7.0

 * Optimize file watcher
 * Fix juddery video with variable fps input

## v0.6.0

 * Requires NodeJS >= 22
 * Support removing segments from studio
 * Better handling of variable FPS inputs

## v0.5.0

 * Migrate to `tsdown` to build the runner. The peertube-runner filename is now `peertube.runner.mjs`
 * Cleanup IPC socket when stopping the runner

## v0.4.0

 * Copy codecs for HLS transcoding if possible

## v0.3.0

 * Add generate storyboard support (PeerTube >= 8.0)

## v0.2.0

 * Add runner version in request and register payloads
 * Update dependencies to fix vulnerabilities

## v0.1.3

 * Disable log coloring when TTY does not support it
 * Add download file timeout (2 hours) to prevent stuck jobs

## v0.1.2

  * Support query params in custom upload URL

## v0.1.1

  * Fix adding studio watermark with audio/video split HLS file

## v0.1.0

  * Requires Node 20
  * Introduce `list-jobs` command to list processing jobs
  * Update dependencies
  * Send last chunks/playlist content to correctly end the live
