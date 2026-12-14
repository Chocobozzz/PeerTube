/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { expect } from 'chai'
import {
  cleanupTests,
  createSingleServer,
  makeHTMLRequest,
  PeerTubeServer,
  PluginsCommand,
  setAccessTokensToServers
} from '@peertube/peertube-server-commands'

describe('Test plugins HTML injection', function () {
  let server: PeerTubeServer = null
  let command: PluginsCommand

  before(async function () {
    this.timeout(30000)

    server = await createSingleServer(1)
    await setAccessTokensToServers([ server ])

    command = server.plugins
  })

  it('Should not inject global css file in HTML', async function () {
    {
      const text = await command.getCSS()
      expect(text).to.be.empty
    }

    for (const path of [ '/', '/videos/embed/1', '/video-playlists/embed/1' ]) {
      const res = await makeHTMLRequest(server.url, path)
      expect(res.text).to.not.include('link rel="stylesheet" href="/plugins/global.css')
    }
  })

  it('Should install a plugin and a theme', async function () {
    this.timeout(30000)

    await command.install({ npmName: 'peertube-plugin-hello-world' })
  })

  it('Should have the correct global css', async function () {
    {
      const text = await command.getCSS()
      expect(text).to.contain('background-color: red')
    }

    for (const path of [ '/', '/videos/embed/1', '/video-playlists/embed/1' ]) {
      const res = await makeHTMLRequest(server.url, path)
      expect(res.text).to.include('link rel="stylesheet" href="/plugins/global.css')
    }
  })

  it('Should preload client scripts of the common scope in HTML', async function () {
    {
      const res = await makeHTMLRequest(server.url, '/')

      expect(res.text).to.match(
        /<link rel="modulepreload" href="\/plugins\/hello-world\/[^/]+\/client-scripts\/client\/common-client-plugin.js" \/>/
      )
      expect(res.text).to.not.include('client-scripts/client/video-watch-client-plugin.js')
    }

    for (const path of [ '/videos/embed/1', '/video-playlists/embed/1' ]) {
      const res = await makeHTMLRequest(server.url, path)
      expect(res.text).to.not.include('<link rel="modulepreload" href="/plugins/')
    }
  })

  it('Should strip sourcemap comments from global css', async function () {
    await command.install({ path: PluginsCommand.getPluginTestPath('-css-sourcemap') })

    const text = await command.getCSS()
    expect(text).to.contain('.css-sourcemap-fixture')
    expect(text).to.not.contain('sourceMappingURL')
    expect(text).to.not.contain('style.css.map')
  })

  it('Should have an empty global css on uninstall', async function () {
    await command.uninstall({ npmName: 'peertube-plugin-test-css-sourcemap' })
    await command.uninstall({ npmName: 'peertube-plugin-hello-world' })

    {
      const text = await command.getCSS()
      expect(text).to.be.empty
    }

    for (const path of [ '/', '/videos/embed/1', '/video-playlists/embed/1' ]) {
      const res = await makeHTMLRequest(server.url, path)
      expect(res.text).to.not.include('link rel="stylesheet" href="/plugins/global.css')
      expect(res.text).to.not.include('<link rel="modulepreload" href="/plugins/')
    }
  })

  after(async function () {
    await cleanupTests([ server ])
  })
})
