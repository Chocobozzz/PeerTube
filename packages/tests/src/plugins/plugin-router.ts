/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { HttpStatusCode } from '@peertube/peertube-models'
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

describe('Test plugin helpers', function () {
  let server: PeerTubeServer
  const basePaths = [
    '/plugins/test-five/router/',
    '/plugins/test-five/0.0.1/router/'
  ]

  before(async function () {
    this.timeout(30000)

    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])

    await server.plugins.install({ path: PluginsCommand.getPluginTestPath('-five') })
  })

  it('Should answer "pong"', async function () {
    for (const path of basePaths) {
      const res = await makeGetRequest({
        url: server.url,
        path: path + 'ping',
        expectedStatus: HttpStatusCode.OK_200
      })

      expect(res.body.message).to.equal('pong')
    }
  })

  it('Should check if authenticated', async function () {
    for (const path of basePaths) {
      const res = await makeGetRequest({
        url: server.url,
        path: path + 'is-authenticated',
        token: server.accessToken,
        expectedStatus: 200
      })

      expect(res.body.isAuthenticated).to.equal(true)

      const secRes = await makeGetRequest({
        url: server.url,
        path: path + 'is-authenticated',
        expectedStatus: 200
      })

      expect(secRes.body.isAuthenticated).to.equal(false)
    }
  })

  it('Should mirror post body', async function () {
    const body = {
      hello: 'world',
      riri: 'fifi',
      loulou: 'picsou'
    }

    for (const path of basePaths) {
      const res = await makePostBodyRequest({
        url: server.url,
        path: path + 'form/post/mirror',
        fields: body,
        expectedStatus: HttpStatusCode.OK_200
      })

      expect(res.body).to.deep.equal(body)
    }
  })

  it('Should mirror the raw post body', async function () {
    const body = {
      torso: 'arms',
      legs: 'feet'
    }

    for (const path of basePaths) {
      const res = await makePostBodyRequest({
        url: server.url,
        path: path + 'form/post/mirror-raw-body',
        fields: body,
        expectedStatus: HttpStatusCode.OK_200
      })

      expect(res.body).to.deep.equal(body)
    }
  })

  it('Should not change an URL in the path', async function () {
    for (const path of basePaths) {
      const res = await makeGetRequest({
        url: server.url,
        path: path + 'proxy/https://example.com//a',
        expectedStatus: HttpStatusCode.OK_200
      })

      expect(res.body.url).to.equal('https://example.com//a')
    }
  })

  it('Should support wildcard routes', async function () {
    for (const path of basePaths) {
      const res = await makeGetRequest({ url: server.url, path: path + 'wildcard/a/b%20c', expectedStatus: HttpStatusCode.OK_200 })

      expect(res.body.path).to.deep.equal([ 'a', 'b c' ])
    }
  })

  it('Should be able to update the query and parse array params', async function () {
    for (const path of basePaths) {
      const res = await makeGetRequest({
        url: server.url,
        path: path + 'update-query?a[]=1&a[]=2&b[c]=3',
        expectedStatus: HttpStatusCode.OK_200
      })

      expect(res.body.query).to.deep.equal({ a: [ '1', '2' ], b: { c: '3' }, added: 'value' })
    }
  })

  it('Should parse big arrays in the query', async function () {
    const ids = Array.from({ length: 25 }, (_, i) => i + '')

    for (const path of basePaths) {
      for (const key of [ 'ids', 'ids[]' ]) {
        const res = await makeGetRequest({
          url: server.url,
          path: path + 'update-query?' + ids.map(id => `${key}=${id}`).join('&'),
          expectedStatus: HttpStatusCode.OK_200
        })

        expect(res.body.query.ids).to.deep.equal(ids)
      }
    }
  })

  it('Should have a default body and not parse the body twice', async function () {
    for (const path of basePaths) {
      const { body } = await makeGetRequest({ url: server.url, path: path + 'default-body', expectedStatus: HttpStatusCode.OK_200 })
      expect(body).to.deep.equal({ body: {} })

      const res = await makePostBodyRequest({
        url: server.url,
        path: path + 'already-parsed-body',
        fields: { hello: 'world' },
        expectedStatus: HttpStatusCode.OK_200
      })
      expect(res.body.alreadyParsed).to.be.true
    }
  })

  it('Should answer an error if a route throws', async function () {
    for (const path of basePaths) {
      for (const route of [ 'async-error', 'invalid-error-status' ]) {
        const res = await makeGetRequest({ url: server.url, path: path + route, expectedStatus: HttpStatusCode.INTERNAL_SERVER_ERROR_500 })

        expect(res.body.status).to.equal(HttpStatusCode.INTERNAL_SERVER_ERROR_500)
      }
    }
  })

  it('Should serve static files but not the static directory', async function () {
    const base = '/plugins/test-five/0.0.1/static/files'

    await makeGetRequest({ url: server.url, path: base + '/file.txt', expectedStatus: HttpStatusCode.OK_200 })

    for (const path of [ base, base + '/', base + '//' ]) {
      await makeGetRequest({ url: server.url, path, expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    }
  })

  it('Should serve client scripts that are in a dot directory', async function () {
    const base = '/plugins/test-five/0.0.1/client-scripts/.client'

    await makeGetRequest({ url: server.url, path: base + '/common-client-plugin.js', expectedStatus: HttpStatusCode.OK_200 })
    await makeGetRequest({ url: server.url, path: base + '/unknown.js', expectedStatus: HttpStatusCode.NOT_FOUND_404 })
  })

  it('Should remove the plugin and remove the routes', async function () {
    await server.plugins.uninstall({ npmName: 'peertube-plugin-test-five' })

    for (const path of basePaths) {
      await makeGetRequest({
        url: server.url,
        path: path + 'ping',
        expectedStatus: HttpStatusCode.NOT_FOUND_404
      })

      await makePostBodyRequest({
        url: server.url,
        path: path + 'ping',
        fields: {},
        expectedStatus: HttpStatusCode.NOT_FOUND_404
      })
    }
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
