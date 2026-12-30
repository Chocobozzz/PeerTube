import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode, HttpStatusCodeType } from '@peertube/peertube-models'
import {
  cleanupTests,
  createMultipleServers,
  PeerTubeServer,
  setAccessTokensToServers,
  setDefaultVideoChannel,
  waitJobs
} from '@peertube/peertube-server-commands'
import { getPort, randomListen, terminateServer } from '@tests/shared/mock-servers/shared.js'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'
import express from 'express'
import { Server } from 'http'

describe('Test ActivityPub deliveries refused by the remote server', function () {
  let servers: PeerTubeServer[]
  let sqlCommand: SQLCommand

  let mockServer: Server
  let mockUrl: string
  let status: HttpStatusCodeType
  let received = 0

  let videoUUID: string

  async function getScore () {
    const { data } = await servers[0].follows.getFollowers({ start: 0, count: 5, sort: 'createdAt' })

    return data.find(f => f.follower.host === servers[1].host).score
  }

  async function sendAndGetScore (newStatus: HttpStatusCodeType) {
    status = newStatus

    const previousReceived = received
    await servers[0].comments.createThread({ videoId: videoUUID, text: 'comment' })
    await waitJobs(servers[0])

    expect(received).to.equal(previousReceived + 1)

    // Scores are updated every second
    await wait(2500)

    return getScore()
  }

  async function countUnicasts () {
    const { data } = await servers[0].jobs.list({ jobType: 'activitypub-http-unicast', count: 100 })

    return data.filter(j => j.data.uri === mockUrl).length
  }

  before(async function () {
    this.timeout(120000)

    servers = await createMultipleServers(2)

    await setAccessTokensToServers(servers)
    await setDefaultVideoChannel(servers)

    const app = express()
    app.post('/inbox', (_req, res) => {
      received++
      res.sendStatus(status)
    })
    mockServer = await randomListen(app)
    mockUrl = `http://127.0.0.1:${getPort(mockServer)}/inbox`

    videoUUID = (await servers[0].videos.quickUpload({ name: 'video' })).uuid
    await waitJobs(servers)

    await servers[1].follows.follow({ hosts: [ servers[0].url ] })
    await waitJobs(servers)

    sqlCommand = new SQLCommand(servers[0])
    await sqlCommand.setActorField(servers[1].url + '/accounts/peertube', 'sharedInboxUrl', mockUrl)
    await sqlCommand.setActorFollowScores(5000)
  })

  it('Should not decrease the score of a follower that refuses the payload', async function () {
    this.timeout(60000)

    expect(await sendAndGetScore(HttpStatusCode.BAD_REQUEST_400)).to.equal(5000)
    expect(await countUnicasts()).to.equal(0)
  })

  it('Should decrease the score of a follower that has an error or that rejects us', async function () {
    this.timeout(60000)

    expect(await sendAndGetScore(HttpStatusCode.INTERNAL_SERVER_ERROR_500)).to.equal(4000)
    expect(await sendAndGetScore(HttpStatusCode.FORBIDDEN_403)).to.equal(3000)

    // The first one was sent by a broadcast job, before we knew it was a bad inbox
    expect(await countUnicasts()).to.equal(1)
  })

  it('Should not use a dedicated job anymore when the follower answers again, even if it refuses the payload', async function () {
    this.timeout(60000)

    expect(await sendAndGetScore(HttpStatusCode.BAD_REQUEST_400)).to.equal(3000)
    expect(await countUnicasts()).to.equal(2)

    expect(await sendAndGetScore(HttpStatusCode.BAD_REQUEST_400)).to.equal(3000)
    expect(await countUnicasts()).to.equal(2)
  })

  after(async function () {
    if (sqlCommand) await sqlCommand.cleanup()
    if (mockServer) await terminateServer(mockServer)

    await cleanupTests(servers)
  })
})
