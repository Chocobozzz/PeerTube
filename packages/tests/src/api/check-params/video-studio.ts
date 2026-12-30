/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { HttpStatusCode, HttpStatusCodeType, VideoStudioTask } from '@peertube/peertube-models'
import { buildAbsoluteFixturePath } from '@peertube/peertube-node-utils'
import {
  cleanupTests,
  createSingleServer,
  makeUploadRequest,
  PeerTubeServer,
  setAccessTokensToServers,
  VideoStudioCommand,
  waitJobs
} from '@peertube/peertube-server-commands'
import { waitUntilAssertionsPass } from '@tests/shared/checks.js'
import { checkTmpIsEmpty } from '@tests/shared/directories.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'

describe('Test video studio API validator', function () {
  let server: PeerTubeServer
  let command: VideoStudioCommand
  let sqlCommand: SQLCommand

  let userAccessToken: string
  let editorToken: string

  let videoUUID: string

  // ---------------------------------------------------------------

  before(async function () {
    this.timeout(120_000)

    server = await createSingleServer(1)
    sqlCommand = new SQLCommand(server)

    await setAccessTokensToServers([ server ])
    userAccessToken = await server.users.generateUserAndToken('user1')
    editorToken = await server.channelCollaborators.createEditor('editor', 'root_channel')

    await server.config.enableMinimumTranscoding()

    const { uuid } = await server.videos.quickUpload({ name: 'video' })
    videoUUID = uuid

    command = server.videoStudio

    await waitJobs([ server ])
  })

  describe('Task creation', function () {
    describe('Config settings', function () {
      it('Should fail if studio is disabled', async function () {
        await server.config.updateExistingConfig({
          newConfig: {
            videoStudio: {
              enabled: false
            }
          }
        })

        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: VideoStudioCommand.getComplexTask(),
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      })

      it('Should fail to enable studio if transcoding is disabled', async function () {
        await server.config.updateExistingConfig({
          newConfig: {
            videoStudio: {
              enabled: true
            },
            transcoding: {
              enabled: false
            }
          },
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      })

      it('Should succeed to enable video studio', async function () {
        await server.config.updateExistingConfig({
          newConfig: {
            videoStudio: {
              enabled: true
            },
            transcoding: {
              enabled: true
            }
          }
        })
      })
    })

    describe('Common tasks', function () {
      it('Should fail without token', async function () {
        await command.createEditionTasks({
          token: null,
          videoId: videoUUID,
          tasks: VideoStudioCommand.getComplexTask(),
          expectedStatus: HttpStatusCode.UNAUTHORIZED_401
        })
      })

      it('Should fail with another user token', async function () {
        await command.createEditionTasks({
          token: userAccessToken,
          videoId: videoUUID,
          tasks: VideoStudioCommand.getComplexTask(),
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })
      })

      it('Should fail with an invalid video', async function () {
        await command.createEditionTasks({
          videoId: 'tintin',
          tasks: VideoStudioCommand.getComplexTask(),
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      })

      it('Should fail with an unknown video', async function () {
        await command.createEditionTasks({
          videoId: 42,
          tasks: VideoStudioCommand.getComplexTask(),
          expectedStatus: HttpStatusCode.NOT_FOUND_404
        })
      })

      it('Should fail with an already in transcoding state video', async function () {
        this.timeout(60000)

        const { uuid } = await server.videos.quickUpload({ name: 'transcoded video' })
        await waitJobs([ server ])

        await server.jobs.pauseJobQueue()
        await server.videos.runTranscoding({ videoId: uuid, transcodingType: 'hls' })

        await command.createEditionTasks({
          videoId: uuid,
          tasks: VideoStudioCommand.getComplexTask(),
          expectedStatus: HttpStatusCode.CONFLICT_409
        })

        await server.jobs.resumeJobQueue()
      })

      it('Should fail with a bad complex task', async function () {
        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: [
            {
              name: 'cut',
              options: {
                start: 1,
                end: 2
              }
            },
            {
              name: 'hadock',
              options: {
                start: 1,
                end: 2
              }
            }
          ] as any,
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      })

      it('Should fail without task', async function () {
        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: [],
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      })

      it('Should fail with a task file and tasks that are not an array, without crashing the server', async function () {
        for (const tasks of [ 'not an array', '' ]) {
          await makeUploadRequest({
            url: server.url,
            path: '/api/v1/videos/' + videoUUID + '/studio/edit',
            token: server.accessToken,
            fields: { tasks },
            attaches: { 'tasks[0][options][file]': buildAbsoluteFixturePath('video_short.mp4') },
            expectedStatus: HttpStatusCode.BAD_REQUEST_400
          })
        }

        // Still alive
        await server.videos.get({ id: videoUUID })
      })

      it('Should fail with too many tasks', async function () {
        const tasks: VideoStudioTask[] = []

        for (let i = 0; i < 110; i++) {
          tasks.push({
            name: 'cut',
            options: {
              start: 1
            }
          })
        }

        await command.createEditionTasks({
          videoId: videoUUID,
          tasks,
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      })

      it('Should fail with an invalid saveAsNewVideo', async function () {
        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: [ { name: 'cut', options: { start: 1 } } ],
          saveAsNewVideo: 'hello' as any,
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      })

      it('Should fail to save a blocked video as a new video unless the user can manage blocks', async function () {
        this.timeout(120_000)

        const { uuid } = await server.videos.quickUpload({ token: userAccessToken, name: 'blocked video' })
        await waitJobs([ server ])

        await server.blacklist.add({ videoId: uuid })

        const tasks: VideoStudioTask[] = [ { name: 'cut', options: { start: 1 } } ]

        await command.createEditionTasks({
          videoId: uuid,
          token: userAccessToken,
          tasks,
          saveAsNewVideo: true,
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })

        // The edited video stays blocked
        await command.createEditionTasks({ videoId: uuid, token: userAccessToken, tasks, expectedStatus: HttpStatusCode.NO_CONTENT_204 })
        await waitJobs([ server ])

        {
          const video = await server.videos.getWithToken({ id: uuid })
          expect(video.blacklisted).to.be.true
        }

        const { video: copy } = await command.createEditionTasks({ videoId: uuid, tasks, saveAsNewVideo: true })
        await waitJobs([ server ])

        // The copy is blocked like its source
        for (const id of [ uuid, copy.uuid ]) {
          const video = await server.videos.getWithToken({ id })
          expect(video.blacklisted).to.be.true
        }
      })

      it('Should fail to save a video without files as a new video', async function () {
        this.timeout(120_000)

        const { uuid } = await server.videos.quickUpload({ name: 'video without files' })
        await waitJobs([ server ])

        await sqlCommand.removeVideoFilesOf(uuid)

        await command.createEditionTasks({
          videoId: uuid,
          tasks: [ { name: 'cut', options: { start: 1 } } ],
          saveAsNewVideo: true,
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })
      })

      it('Should succeed with correct parameters and editor token', async function () {
        await server.jobs.pauseJobQueue()

        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: VideoStudioCommand.getComplexTask(),
          token: editorToken,
          expectedStatus: HttpStatusCode.NO_CONTENT_204
        })
      })

      it('Should fail with a video that is already waiting for edition', async function () {
        this.timeout(360000)

        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: VideoStudioCommand.getComplexTask(),
          expectedStatus: HttpStatusCode.CONFLICT_409
        })

        await server.jobs.resumeJobQueue()

        await waitJobs([ server ])
      })
    })

    describe('Cut task', function () {
      async function cut (start: number, end: number, expectedStatus: HttpStatusCodeType = HttpStatusCode.BAD_REQUEST_400) {
        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: [
            {
              name: 'cut',
              options: {
                start,
                end
              }
            }
          ],
          expectedStatus
        })
      }

      it('Should fail with bad start/end', async function () {
        const invalid = [
          'tintin',
          -1,
          undefined
        ]

        for (const value of invalid) {
          await cut(value as any, undefined)
          await cut(undefined, value as any)
        }
      })

      it('Should fail with the same start/end', async function () {
        await cut(2, 2)
      })

      it('Should fail with inconsistent start/end', async function () {
        await cut(2, 1)
      })

      it('Should fail without start and end', async function () {
        await cut(undefined, undefined)
      })

      it('Should fail with a bad end', async function () {
        await cut(undefined, 0)
      })

      it('Should succeed with the correct params', async function () {
        this.timeout(360000)

        await cut(0, 2, HttpStatusCode.NO_CONTENT_204)

        await waitJobs([ server ])
      })
    })

    describe('Watermark task', function () {
      async function addWatermark (file: string, expectedStatus: HttpStatusCodeType = HttpStatusCode.BAD_REQUEST_400) {
        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: [
            {
              name: 'add-watermark',
              options: {
                file
              }
            }
          ],
          expectedStatus
        })
      }

      it('Should fail without waterkmark', async function () {
        await addWatermark(undefined)
      })

      it('Should fail with an invalid watermark', async function () {
        await addWatermark('video_short.mp4')
      })

      it('Should succeed with the correct params', async function () {
        this.timeout(360000)

        await addWatermark('custom-thumbnail-280x157.jpg', HttpStatusCode.NO_CONTENT_204)

        await waitJobs([ server ])
      })
    })

    describe('Intro/Outro task', function () {
      async function addIntroOutro (
        type: 'add-intro' | 'add-outro',
        file: string,
        expectedStatus: HttpStatusCodeType = HttpStatusCode.BAD_REQUEST_400
      ) {
        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: [
            {
              name: type,
              options: {
                file
              }
            }
          ],
          expectedStatus
        })
      }

      it('Should fail without file', async function () {
        await addIntroOutro('add-intro', undefined)
        await addIntroOutro('add-outro', undefined)
      })

      it('Should fail with an invalid file', async function () {
        await addIntroOutro('add-intro', 'custom-thumbnail-280x157.jpg')
        await addIntroOutro('add-outro', 'custom-thumbnail-280x157.jpg')
      })

      it('Should fail with a file that does not contain video stream', async function () {
        await addIntroOutro('add-intro', 'sample.ogg')
        await addIntroOutro('add-outro', 'sample.ogg')
      })

      it('Should fail with a file that cannot be probed, without keeping it', async function () {
        await addIntroOutro('add-intro', 'video_short_fake.webm')
        await addIntroOutro('add-outro', 'video_short_fake.webm')

        // Files of a rejected request are removed in the background
        await waitUntilAssertionsPass(() => checkTmpIsEmpty(server))
      })

      it('Should check rights before probing the file', async function () {
        await command.createEditionTasks({
          token: userAccessToken,
          videoId: videoUUID,
          tasks: [ { name: 'add-intro', options: { file: 'video_short_fake.webm' } } ],
          expectedStatus: HttpStatusCode.FORBIDDEN_403
        })

        // Files of a rejected request are removed in the background
        await waitUntilAssertionsPass(() => checkTmpIsEmpty(server))
      })

      it('Should refuse several files for the same task, without keeping them', async function () {
        const fieldname = 'tasks[0][options][file]'

        const req = makeUploadRequest({
          url: server.url,
          path: '/api/v1/videos/' + videoUUID + '/studio/edit',
          token: server.accessToken,
          fields: { tasks: [ { name: 'add-intro' } ] },
          attaches: { [fieldname]: 'video_very_short_240p.mp4' },
          expectedStatus: HttpStatusCode.BAD_REQUEST_400
        })

        await req.attach(fieldname, buildAbsoluteFixturePath('video_very_short_240p.mp4'))

        // Files of a rejected request are removed in the background
        await waitUntilAssertionsPass(() => checkTmpIsEmpty(server))
      })

      it('Should succeed with the correct params', async function () {
        this.timeout(360000)

        await addIntroOutro('add-intro', 'video_very_short_240p.mp4', HttpStatusCode.NO_CONTENT_204)
        await waitJobs([ server ])

        await addIntroOutro('add-outro', 'video_very_short_240p.mp4', HttpStatusCode.NO_CONTENT_204)
        await waitJobs([ server ])
      })

      it('Should check total quota when creating the task', async function () {
        this.timeout(360000)

        const user = await server.users.create({ username: 'user_quota_1' })
        const userToken = await server.login.getAccessToken('user_quota_1')
        const editorToken = await server.channelCollaborators.createEditor('editor_quota_1', 'user_quota_1_channel')

        const { uuid } = await server.videos.quickUpload({ token: userToken, name: 'video_quota_1', fixture: 'video_short.mp4' })

        const addIntroOutroByUser = (type: 'add-intro' | 'add-outro', token: string, expectedStatus: HttpStatusCodeType) => {
          return command.createEditionTasks({
            token,
            videoId: uuid,
            tasks: [
              {
                name: type,
                options: {
                  file: 'video_short.mp4'
                }
              }
            ],
            expectedStatus
          })
        }

        await waitJobs([ server ])

        const { videoQuotaUsed } = await server.users.getMyQuotaUsed({ token: userToken })
        await server.users.update({ userId: user.id, videoQuota: Math.round(videoQuotaUsed * 2.5) })

        // Still valid
        await addIntroOutroByUser('add-intro', userToken, HttpStatusCode.NO_CONTENT_204)

        await waitJobs([ server ])

        // Too much quota
        for (const token of [ userToken, editorToken ]) {
          await addIntroOutroByUser('add-intro', token, HttpStatusCode.PAYLOAD_TOO_LARGE_413)
          await addIntroOutroByUser('add-outro', token, HttpStatusCode.PAYLOAD_TOO_LARGE_413)
        }
      })

      it('Should check quota of the source video size when saving as a new video', async function () {
        this.timeout(360000)

        const user = await server.users.create({ username: 'user_quota_2' })
        const userToken = await server.login.getAccessToken('user_quota_2')
        const editorToken = await server.channelCollaborators.createEditor('editor_quota_2', 'user_quota_2_channel')

        const { uuid } = await server.videos.quickUpload({ token: userToken, name: 'video_quota_2', fixture: 'video_short.mp4' })
        await waitJobs([ server ])

        const cut = (token: string, saveAsNewVideo: boolean, expectedStatus: HttpStatusCodeType) => {
          return command.createEditionTasks({
            token,
            videoId: uuid,
            tasks: [ { name: 'cut', options: { start: 1 } } ],
            saveAsNewVideo,
            expectedStatus
          })
        }

        // Enough quota to edit the video in place, but not to duplicate it
        const { videoQuotaUsed } = await server.users.getMyQuotaUsed({ token: userToken })
        await server.users.update({ userId: user.id, videoQuota: Math.round(videoQuotaUsed * 1.5) })

        for (const token of [ userToken, editorToken ]) {
          await cut(token, true, HttpStatusCode.PAYLOAD_TOO_LARGE_413)
        }

        await cut(userToken, false, HttpStatusCode.NO_CONTENT_204)
        await waitJobs([ server ])
      })
    })

    describe('Remove segments task', function () {
      async function removeSegments (
        segments: { start: number, end: number }[],
        expectedStatus: HttpStatusCodeType = HttpStatusCode.BAD_REQUEST_400
      ) {
        await command.createEditionTasks({
          videoId: videoUUID,
          tasks: [
            {
              name: 'remove-segments',
              options: { segments }
            }
          ],
          expectedStatus
        })
      }

      it('Should fail with empty segments', async function () {
        await removeSegments([])
      })

      it('Should fail with invalid segment start', async function () {
        const invalidStarts = [ 'tintin', -1, undefined ] as any[]

        for (const start of invalidStarts) {
          await removeSegments([ { start, end: 5 } ])
        }
      })

      it('Should fail with invalid segment end', async function () {
        await removeSegments([ { start: 1, end: 0 } ])
        await removeSegments([ { start: 1, end: -1 } ])
        await removeSegments([ { start: 1, end: 'tintin' } ] as any)
      })

      it('Should fail when start equals end', async function () {
        await removeSegments([ { start: 3, end: 3 } ])
      })

      it('Should fail when start is greater than end', async function () {
        await removeSegments([ { start: 5, end: 2 } ])
      })

      it('Should fail with overlapping segments', async function () {
        await removeSegments([ { start: 1, end: 5 }, { start: 3, end: 7 } ])
      })

      it('Should fail with unordered overlapping segments', async function () {
        await removeSegments([ { start: 5, end: 8 }, { start: 1, end: 6 } ])
      })

      it('Should succeed with a single valid segment', async function () {
        this.timeout(360000)

        await removeSegments([ { start: 1, end: 3 } ], HttpStatusCode.NO_CONTENT_204)

        await waitJobs([ server ])
      })

      it('Should succeed with multiple valid non-overlapping segments', async function () {
        this.timeout(360000)

        await removeSegments([ { start: 1, end: 3 }, { start: 5, end: 7 } ], HttpStatusCode.NO_CONTENT_204)

        await waitJobs([ server ])
      })
    })
  })

  after(async function () {
    await sqlCommand.cleanup()
    await cleanupTests([ server ])
  })
})
