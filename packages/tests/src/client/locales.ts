/* oxlint-disable @typescript-eslint/no-unused-expressions */

import { AVAILABLE_LOCALES, LOCALE_FILES } from '@peertube/peertube-core-utils'
import { HttpStatusCode } from '@peertube/peertube-models'
import { cleanupTests, createSingleServer, makeGetRequest, PeerTubeServer } from '@peertube/peertube-server-commands'
import { expect } from 'chai'

describe('Test client locales', function () {
  let server: PeerTubeServer

  before(async function () {
    this.timeout(120000)

    server = await createSingleServer(1)
  })

  it('Should serve every translation file of every available locale', async function () {
    this.timeout(60000)

    const missing: string[] = []

    for (const locale of AVAILABLE_LOCALES) {
      for (const file of LOCALE_FILES) {
        const path = `/client/locales/${locale}/${file}.json`

        const res = await makeGetRequest({ url: server.url, path, expectedStatus: null })

        if (res.status !== HttpStatusCode.OK_200 || Object.keys(res.body ?? {}).length === 0) {
          missing.push(`${path} (${res.status})`)
        }
      }
    }

    expect(missing).to.deep.equal([])
  })

  it('Should not serve an unknown locale or file', async function () {
    await makeGetRequest({ url: server.url, path: '/client/locales/xx-XX/player.json', expectedStatus: HttpStatusCode.NOT_FOUND_404 })
    await makeGetRequest({ url: server.url, path: '/client/locales/fr-FR/unknown.json', expectedStatus: HttpStatusCode.NOT_FOUND_404 })
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
