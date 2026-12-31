/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode, HttpStatusCodeType } from '@peertube/peertube-models'
import {
  cleanupTests,
  createSingleServer,
  makeGetRequest,
  makePostBodyRequest,
  PeerTubeServer,
  PluginsCommand,
  setAccessTokensToServers
} from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test plugin shared state', function () {
  let server: PeerTubeServer

  const npmName = 'peertube-plugin-test-shared-state'

  async function call (path: string, fields: object, expectedStatus: HttpStatusCodeType = HttpStatusCode.OK_200) {
    const res = await makePostBodyRequest({
      url: server.url,
      path: '/plugins/test-shared-state/router' + path,
      fields,
      expectedStatus
    })

    return res.body
  }

  async function get (key: string) {
    const { value } = await call('/get', { key })

    return value
  }

  before(async function () {
    this.timeout(30000)

    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])

    await server.plugins.install({ path: PluginsCommand.getPluginTestPath('-shared-state') })
  })

  describe('Values', function () {
    it('Should return undefined for an unknown key', async function () {
      expect(await get('unknown')).to.be.undefined
    })

    it('Should set and get JSON values', async function () {
      const values = [ 'toto', 42, true, null, [ 'a', 'b' ], { nested: { array: [ 1, 2 ] } } ]

      for (const [ i, value ] of values.entries()) {
        await call('/set', { key: 'value-' + i, value })

        expect(await get('value-' + i)).to.deep.equal(value)
      }
    })

    it('Should overwrite a value', async function () {
      await call('/set', { key: 'overwritten', value: 'first' })
      await call('/set', { key: 'overwritten', value: 'second' })

      expect(await get('overwritten')).to.equal('second')
    })

    it('Should delete a value', async function () {
      await call('/set', { key: 'deleted', value: 'toto' })
      await call('/delete', { key: 'deleted' })

      expect(await get('deleted')).to.be.undefined

      await call('/delete', { key: 'deleted' })
    })

    it('Should expire a value with a TTL', async function () {
      await call('/set', { key: 'expiring', value: 'toto', ttl: 1000 })
      expect(await get('expiring')).to.equal('toto')

      await wait(1500)

      expect(await get('expiring')).to.be.undefined
    })

    it('Should refuse invalid keys and options', async function () {
      {
        const { error } = await call('/set', { key: '', value: 'toto' }, HttpStatusCode.BAD_REQUEST_400)
        expect(error).to.contain('must be a non empty string')
      }

      {
        const { error } = await call('/set', { key: 'a'.repeat(251), value: 'toto' }, HttpStatusCode.BAD_REQUEST_400)
        expect(error).to.contain('at most 250 characters')
      }

      {
        const { error } = await call('/set', { key: 'toto', value: 'toto', ttl: -1 }, HttpStatusCode.BAD_REQUEST_400)
        expect(error).to.contain('TTL must be a positive number')
      }

      {
        const { error } = await call('/set', { key: 'toto', valueSize: 1024 * 1024 }, HttpStatusCode.BAD_REQUEST_400)
        expect(error).to.contain('must not exceed')
      }

      expect(await get('toto')).to.be.undefined
    })
  })

  describe('Locks', function () {
    it('Should run functions holding the same lock one after the other', async function () {
      this.timeout(30000)

      const [ first, second ] = await Promise.all([
        call('/lock', { key: 'lock', duration: 1000 }),
        wait(200).then(() => call('/lock', { key: 'lock', duration: 1000 }))
      ])

      expect(second.finishedAt - first.finishedAt).to.be.at.least(1000)
    })

    it('Should run functions holding different locks at the same time', async function () {
      this.timeout(30000)

      const [ first, second ] = await Promise.all([
        call('/lock', { key: 'lock-1', duration: 1000 }),
        call('/lock', { key: 'lock-2', duration: 1000 })
      ])

      expect(Math.abs(second.finishedAt - first.finishedAt)).to.be.below(1000)
    })

    it('Should reject if the lock cannot be acquired in time', async function () {
      this.timeout(30000)

      const [ , once, timedOut ] = await Promise.all([
        call('/lock', { key: 'lock', duration: 2000 }),

        wait(200).then(() => call('/lock', { key: 'lock', duration: 0, timeout: 0 }, HttpStatusCode.BAD_REQUEST_400)),
        wait(200).then(() => call('/lock', { key: 'lock', duration: 0, timeout: 500 }, HttpStatusCode.BAD_REQUEST_400))
      ])

      expect(once.error).to.contain('Cannot acquire distributed lock')
      expect(timedOut.error).to.contain('Cannot acquire distributed lock')
    })

    it('Should release the lock if the function fails', async function () {
      const { error } = await call('/lock', { key: 'lock', duration: 0, fail: true }, HttpStatusCode.BAD_REQUEST_400)
      expect(error).to.equal('Function holding the lock failed')

      await call('/lock', { key: 'lock', duration: 0, timeout: 0 })
    })
  })

  describe('Broadcast', function () {
    async function getReceived () {
      const res = await makeGetRequest({
        url: server.url,
        path: '/plugins/test-shared-state/router/received',
        expectedStatus: HttpStatusCode.OK_200
      })

      return res.body.received
    }

    it('Should not run the handlers of the sender process by default', async function () {
      await call('/broadcast', { channel: 'test', payload: { from: 'default' } })

      await wait(1000)

      expect(await getReceived()).to.deep.equal([])
    })

    it('Should run the handlers of the sender process with includeSelf', async function () {
      await call('/broadcast', { channel: 'test', payload: { from: 'self' }, includeSelf: true })
      await call('/broadcast', { channel: 'unknown', payload: { from: 'unknown' }, includeSelf: true })

      await wait(1000)

      expect(await getReceived()).to.deep.equal([ { from: 'self' } ])
    })
  })

  describe('Uninstallation', function () {
    it('Should delete the shared state of an uninstalled plugin', async function () {
      this.timeout(60000)

      await call('/set', { key: 'kept', value: 'toto' })

      await server.plugins.update({ path: PluginsCommand.getPluginTestPath('-shared-state') })
      expect(await get('kept')).to.equal('toto')

      await server.plugins.uninstall({ npmName })
      await server.servers.waitUntilLog(`shared state keys of plugin ${npmName}`)

      await server.plugins.install({ path: PluginsCommand.getPluginTestPath('-shared-state') })

      expect(await get('kept')).to.be.undefined
    })
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
