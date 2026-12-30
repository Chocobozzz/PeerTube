import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode, RunnerJobState, RunnerJobStateType } from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import {
  cleanupTests,
  createSingleServer,
  killallServers,
  PeerTubeServer,
  setAccessTokensToServers
} from '@peertube/peertube-server-commands'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'

describe('Test database cleanup', function () {
  let server: PeerTubeServer
  let sqlCommand: SQLCommand

  const tokens: Record<'valid' | 'recentlyExpired' | 'longExpired' | 'validAccess', string> = {} as any

  const oldNotifications = [ daysAgo(370), daysAgo(400) ]
  const recentNotifications = [ daysAgo(300), daysAgo(1) ]

  const removedJobs: string[] = []
  const keptJobs: string[] = []

  function daysAgo (days: number) {
    return new Date(Date.now() - days * 1000 * 3600 * 24).toISOString()
  }

  // Schedulers run every 5 seconds
  function waitSchedulers () {
    return wait(8000)
  }

  async function rerunAndWaitSchedulers (config: object = {}) {
    await killallServers([ server ])
    await server.run(config)
    await waitSchedulers()
  }

  // ---------------------------------------------------------------------------

  async function expireTokens () {
    await sqlCommand.setTokenField(tokens.recentlyExpired, 'accessTokenExpiresAt', daysAgo(60))
    await sqlCommand.setTokenField(tokens.recentlyExpired, 'refreshTokenExpiresAt', daysAgo(30))

    await sqlCommand.setTokenField(tokens.longExpired, 'accessTokenExpiresAt', daysAgo(300))
    await sqlCommand.setTokenField(tokens.longExpired, 'refreshTokenExpiresAt', daysAgo(270))

    await sqlCommand.setTokenField(tokens.validAccess, 'refreshTokenExpiresAt', daysAgo(270))
  }

  async function listTokens () {
    const rows = await sqlCommand.selectQuery<{ accessToken: string }>(`SELECT "accessToken" FROM "oAuthToken"`)

    return rows.map(r => r.accessToken)
  }

  // ---------------------------------------------------------------------------

  async function createNotification (options: { read: boolean, createdAt: string }) {
    await sqlCommand.updateQuery(
      `INSERT INTO "userNotification" ("type", "read", "userId", "createdAt", "updatedAt") ` +
        `VALUES (1, ${options.read}, (SELECT "id" FROM "user" WHERE "username" = 'root'), :createdAt, :createdAt)`,
      { createdAt: options.createdAt }
    )
  }

  async function createNotifications () {
    for (const [ readDate, unreadDate ] of [ oldNotifications, recentNotifications ]) {
      await createNotification({ read: true, createdAt: readDate })
      await createNotification({ read: false, createdAt: unreadDate })
    }
  }

  async function listNotificationDates () {
    const rows = await sqlCommand.selectQuery<{ createdAt: Date }>(`SELECT "createdAt" FROM "userNotification"`)

    return rows.map(r => new Date(r.createdAt).toISOString())
  }

  // ---------------------------------------------------------------------------

  async function createJob (options: { state: RunnerJobStateType, days: number, parent?: string }) {
    const uuid = buildUUID()

    await sqlCommand.updateQuery(
      `INSERT INTO "runnerJob" ` +
        `("uuid", "type", "payload", "privatePayload", "state", "priority", "dependsOnRunnerJobId", "createdAt", "updatedAt") ` +
        `VALUES (:uuid, 'vod-hls-transcoding', '{}', '{}', :state, 1, ` +
        `(SELECT "id" FROM "runnerJob" WHERE "uuid"::text = :parent), :date, :date)`,
      { uuid, state: options.state, parent: options.parent ?? '', date: daysAgo(options.days) }
    )

    return uuid
  }

  async function createJobs () {
    const { COMPLETED, ERRORED, CANCELLED, PARENT_ERRORED, PARENT_CANCELLED, PENDING, WAITING_FOR_PARENT_JOB } = RunnerJobState

    for (const state of [ COMPLETED, ERRORED, CANCELLED, PARENT_ERRORED, PARENT_CANCELLED ]) {
      removedJobs.push(await createJob({ state, days: 40 }))
      keptJobs.push(await createJob({ state, days: 20 }))
    }

    keptJobs.push(await createJob({ state: PENDING, days: 40 }))

    // Entirely finished chain
    {
      const parent = await createJob({ state: COMPLETED, days: 40 })
      const child = await createJob({ state: COMPLETED, days: 40, parent })
      const grandchild = await createJob({ state: ERRORED, days: 40, parent: child })

      removedJobs.push(parent, child, grandchild)
    }

    // The last jobs of the chain are not finished
    {
      const parent = await createJob({ state: COMPLETED, days: 40 })
      const child = await createJob({ state: COMPLETED, days: 40, parent })
      const grandchild = await createJob({ state: PENDING, days: 40, parent: child })
      const lastChild = await createJob({ state: WAITING_FOR_PARENT_JOB, days: 40, parent: grandchild })

      keptJobs.push(parent, child, grandchild, lastChild)
    }
  }

  async function listJobs () {
    const { data } = await server.runnerJobs.list({ count: 100 })

    return data.map(j => j.uuid)
  }

  // ---------------------------------------------------------------------------

  before(async function () {
    this.timeout(120000)

    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])

    sqlCommand = new SQLCommand(server)

    for (const key of [ 'valid', 'recentlyExpired', 'longExpired', 'validAccess' ] as const) {
      tokens[key] = await server.login.getAccessToken()
    }

    // Don't let the schedulers remove the rows before the first test
    await killallServers([ server ])

    await expireTokens()
    await createNotifications()
    await createJobs()
  })

  describe('Without max age', function () {
    before(async function () {
      this.timeout(60000)

      await rerunAndWaitSchedulers({
        oauth2: { expired_tokens: { max_age: -1 } },
        user: { notifications: { max_age: -1 } },
        remote_runners: { finished_jobs: { max_age: -1 } }
      })
    })

    it('Should not remove expired tokens', async function () {
      expect(await listTokens()).to.include.members(Object.values(tokens))
    })

    it('Should not remove old notifications', async function () {
      expect(await listNotificationDates()).to.include.members([ ...oldNotifications, ...recentNotifications ])
    })

    it('Should not remove finished runner jobs', async function () {
      expect(await listJobs()).to.have.members([ ...keptJobs, ...removedJobs ])
    })
  })

  describe('With the default configuration', function () {
    before(async function () {
      this.timeout(60000)

      await rerunAndWaitSchedulers()
    })

    it('Should only remove tokens expired for a long time', async function () {
      const result = await listTokens()

      expect(result).to.include.members([ tokens.valid, tokens.recentlyExpired, tokens.validAccess ])
      expect(result).to.not.include(tokens.longExpired)
    })

    it('Should remove old notifications, read or not', async function () {
      const result = await listNotificationDates()

      expect(result).to.include.members(recentNotifications)

      for (const date of oldNotifications) {
        expect(result).to.not.include(date)
      }
    })

    it('Should only remove old finished runner jobs, and keep the parents of the other ones', async function () {
      expect(await listJobs()).to.have.members(keptJobs)
    })
  })

  describe('With a max age of 0 for expired tokens', function () {
    before(async function () {
      this.timeout(60000)

      await rerunAndWaitSchedulers({ oauth2: { expired_tokens: { max_age: 0 } } })
    })

    it('Should never remove valid tokens', async function () {
      const result = await listTokens()

      expect(result).to.include.members([ server.accessToken, tokens.valid, tokens.validAccess ])
      expect(result).to.not.include(tokens.recentlyExpired)

      await server.users.getMyInfo({ token: tokens.valid })
      await server.users.getMyInfo({ token: tokens.validAccess })
      await server.users.getMyInfo({ token: tokens.recentlyExpired, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })
    })
  })

  describe('Unused tags', function () {
    async function listTags () {
      const rows = await sqlCommand.selectQuery<{ name: string }>(`SELECT "name" FROM "tag"`)

      return rows.map(r => r.name)
    }

    it('Should remove tags that are not used by a video anymore', async function () {
      this.timeout(60000)

      const { uuid } = await server.videos.upload({ attributes: { name: 'video 1', tags: [ 'shared', 'only1' ] } })
      const { uuid: uuid2 } = await server.videos.upload({ attributes: { name: 'video 2', tags: [ 'shared', 'only2' ] } })

      await waitSchedulers()
      expect(await listTags()).to.have.members([ 'shared', 'only1', 'only2' ])

      await server.videos.update({ id: uuid, attributes: { tags: [ 'shared' ] } })
      await server.videos.remove({ id: uuid2 })

      await waitSchedulers()
      expect(await listTags()).to.have.members([ 'shared' ])
    })

    it('Should be able to use a removed tag again', async function () {
      this.timeout(60000)

      const { uuid } = await server.videos.upload({ attributes: { name: 'video 3', tags: [ 'only2' ] } })
      await waitSchedulers()

      const { tags } = await server.videos.get({ id: uuid })
      expect(tags).to.deep.equal([ 'only2' ])
    })
  })

  after(async function () {
    await sqlCommand?.cleanup()
    await cleanupTests([ server ])
  })
})
