/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { RunnerJobTranscriptionPayload } from '@peertube/peertube-models'
import {
  PeerTubeServer,
  cleanupTests,
  createSingleServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'
import { root } from '@peertube/peertube-node-utils'
import { readdir } from 'fs/promises'
import { join } from 'path'

describe('Test runner audio extraction', function () {
  let server: PeerTubeServer
  let runnerToken: string

  before(async function () {
    this.timeout(120_000)

    server = await createSingleServer(1)

    await setAccessTokensToServers([ server ])
    await setDefaultVideoChannel([ server ])

    await server.config.enableTranscription({ remote: true })
    runnerToken = await server.runners.autoRegisterRunner()
  })

  function listAudioCache () {
    return readdir(join(root(), 'test' + server.internalServerNumber, 'cache/runner-audio')).catch(() => [] as string[])
  }

  it('Should serve an audio-only file to transcription runners, extracted in background', async function () {
    this.timeout(240_000)

    const { uuid } = await server.videos.upload({ attributes: { name: 'video', language: undefined } })
    await waitJobs([ server ])

    const video = await server.videos.get({ id: uuid })
    const fullVideoSize = Math.max(...video.files.map(f => f.size))
    expect(fullVideoSize).to.be.above(0)

    const { availableJobs } = await server.runnerJobs.request({ runnerToken })
    const { job } = await server.runnerJobs.accept<RunnerJobTranscriptionPayload>({ runnerToken, jobUUID: availableJobs[0].uuid })
    const fileUrl = job.payload.input.videoFileUrl

    // The first request may fall back to the full video if extraction is slower than the wait period: poll until the audio copy is served
    let audioSize: number | undefined
    for (let i = 0; i < 60 && audioSize === undefined; i++) {
      const { body } = await server.runnerJobs.getJobFile({ url: fileUrl, jobToken: job.jobToken, runnerToken })

      if (body.length < fullVideoSize) audioSize = body.length
      else await new Promise(res => setTimeout(res, 1000))
    }

    expect(audioSize).to.exist
    expect(audioSize).to.be.below(fullVideoSize)

    const cached = await listAudioCache()
    expect(cached.filter(f => f.startsWith(`${uuid}-`))).to.have.lengthOf(1)
    expect(cached.some(f => f.endsWith('.partial'))).to.be.false

    // Cached audio is removed with the video
    await server.videos.remove({ id: uuid })

    // Files of a deleted video are removed in background, after the API call returned
    let remaining: string[] = []
    for (let i = 0; i < 30; i++) {
      remaining = (await listAudioCache()).filter(f => f.startsWith(`${uuid}-`))
      if (remaining.length === 0) break

      await new Promise(res => setTimeout(res, 500))
    }

    expect(remaining).to.have.lengthOf(0)
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
