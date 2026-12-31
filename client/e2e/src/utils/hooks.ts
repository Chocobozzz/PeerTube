import { setValue } from '@wdio/shared-store-service'
import { ChildProcessWithoutNullStreams } from 'node:child_process'
import { basename } from 'node:path'
import { createScreenshotsDirectory, getScreenshotPath } from './files'
import { runCommand, runServer } from './server'

let appInstance: number
let app: ChildProcessWithoutNullStreams

let emailPort: number

async function beforeLocalSuite (suite: any) {
  const config = buildConfig(suite.file)

  await runCommand('npm run clean:server:test -- ' + appInstance)
  app = runServer(appInstance, config)
}

function afterLocalSuite () {
  app.kill()
  app = undefined
}

async function afterLocalTest (test: { file: string }) {
  const filename = basename(test.file).replace(/\.ts$/, '')

  await browser.saveScreenshot(getScreenshotPath(`${filename}-after-test.png`))
}

async function beforeLocalSession (config: { baseUrl: string }, capabilities: { browserName: string }) {
  createScreenshotsDirectory()

  appInstance = capabilities['browserName'] === 'chrome'
    ? 1
    : 2

  emailPort = 1025 + appInstance

  config.baseUrl = 'http://localhost:900' + appInstance

  await setValue(config.baseUrl + '-emailPort', emailPort)
}

async function onBrowserStackPrepare () {
  const appInstance = 1

  await runCommand('npm run clean:server:test -- ' + appInstance)
  app = runServer(appInstance)
}

function onBrowserStackComplete () {
  app.kill()
  app = undefined
}

export {
  afterLocalSuite,
  afterLocalTest,
  beforeLocalSession,
  beforeLocalSuite,
  onBrowserStackComplete,
  onBrowserStackPrepare
}

// ---------------------------------------------------------------------------

function buildConfig (suiteFile: string = undefined) {
  const filename = basename(suiteFile)

  if (filename === 'custom-server-defaults.e2e-spec.ts') {
    return {
      defaults: {
        publish: {
          download_enabled: false,
          comments_policy: 2,
          privacy: 2,
          licence: 4
        },
        p2p: {
          webapp: {
            enabled: false
          },
          embed: {
            enabled: false
          }
        }
      }
    }
  }

  if (filename === 'signup.e2e-spec.ts' || filename === 'user-settings.e2e-spec.ts') {
    return {
      signup: {
        limit: -1
      },
      smtp: {
        hostname: '127.0.0.1',
        port: emailPort
      }
    }
  }

  if (filename === 'segment-validation.e2e-spec.ts') {
    return {
      transcoding: {
        enabled: true,
        resolutions: {
          '0p': false,
          '144p': true,
          '240p': true,
          '360p': false,
          '480p': false,
          '720p': false,
          '1080p': false,
          '1440p': false,
          '2160p': false
        },
        web_videos: {
          enabled: false
        },
        hls: {
          enabled: true
        }
      }
    }
  }

  if (filename === 'video-password.e2e-spec.ts') {
    return {
      signup: {
        enabled: true,
        limit: -1
      }
    }
  }

  if (filename === 'audio-tracks.e2e-spec.ts') {
    return {
      transcoding: {
        enabled: true,
        always_transcode_original_resolution: false,
        resolutions: {
          '240p': true,
          '360p': false,
          '480p': false,
          '720p': false,
          '1080p': false
        },
        web_videos: {
          enabled: false
        },
        hls: {
          enabled: true
        }
      }
    }
  }

  return {}
}
