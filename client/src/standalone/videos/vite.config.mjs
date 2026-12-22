import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { defineConfig } from 'vite'
import checker from 'vite-plugin-checker'

import {
  getAliasConfig,
  getCSSConfig,
  getDefineConfig,
  getNodePolyfillsPlugin,
  getResolveConditions,
  shouldInlineAsset
} from '../build-tools/vite-utils.js'

const nodeConfig = process.env.NODE_CONFIG
  ? JSON.parse(process.env.NODE_CONFIG)
  : undefined

const hostname = nodeConfig?.webserver?.hostname || 'localhost'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '../../../')

export default defineConfig(({ mode }) => {
  return {
    base:  mode === 'development'
      ? ''
      : '/client/standalone/videos/',

    root: resolve(root, 'src', 'standalone', 'videos'),

    server: {
      host: hostname,

      proxy: {
        '^/(videos|video-playlists)/(test-)?embed/[^\/\.]+$': {
          target: 'http://' + hostname + ':5173',
          rewrite: (path) => {
            return path.replace('/videos/embed/', 'embed.html?videoId=')
              .replace('/videos/test-embed/', 'test-embed.html?')
              .replace('/video-playlists/embed/', 'embed.html?videoPlaylistId=')
              .replace('/video-playlists/test-embed/', 'test-embed.html?videoPlaylistId=')
          }
        },
        '^/(videos|video-playlists)/(test-)?embed/.*': {
          target: 'http://' + hostname + ':5173',
          rewrite: (path) => {
            return path.replace(/\/(videos|video-playlists)\/(test-)?embed\//, '')
          }
        },
        '^/lazy-static': {
          target: 'http://' + hostname + ':9000'
        }
      }
    },

    resolve: {
      alias: [
        ...getAliasConfig(root),

        // Bundle the player from its sources, built files are only used by Angular
        { find: /^@peertube\/player$/, replacement: resolve(root, 'src', 'standalone', 'player', 'src', 'index.ts') }
      ],

      conditions: getResolveConditions()
    },

    css: getCSSConfig(root),

    define: getDefineConfig(),

    build: {
      outDir: resolve(root, 'dist', 'standalone', 'videos'),
      emptyOutDir: true,
      sourcemap: mode === 'development',

      target: [ 'firefox78', 'ios14' ],

      assetsInlineLimit: shouldInlineAsset,

      rolldownOptions: {
        input: {
          embed: resolve(root, 'src', 'standalone', 'videos', 'embed.html'),
          'test-embed': resolve(root, 'src', 'standalone', 'videos', 'test-embed.html')
        },
      },
    },

    plugins: [
      checker({
        typescript: {
          tsconfigPath: resolve(root, 'src', 'standalone', 'videos', 'tsconfig.json')
        }
      }),

      getNodePolyfillsPlugin(root),

      preloadPlayerPlugin()
    ]
  }
})

function preloadPlayerPlugin () {
  let base

  return {
    name: 'peertube-embed-preload-player',
    apply: 'build',

    configResolved (config) {
      base = config.base
    },

    transformIndexHtml: {
      order: 'post',
      handler (_html, ctx) {
        if (!ctx.bundle || !ctx.filename.endsWith('embed.html') || ctx.filename.endsWith('test-embed.html')) return

        const playerChunk = Object.values(ctx.bundle)
          .find(c => c.type === 'chunk' && c.isDynamicEntry && c.facadeModuleId?.endsWith('/standalone/player/src/index.ts'))

        if (!playerChunk) throw new Error('Cannot find player chunk to preload in embed')

        return [
          {
            tag: 'link',
            attrs: { rel: 'modulepreload', crossorigin: true, href: base + playerChunk.fileName },
            injectTo: 'head'
          }
        ]
      }
    }
  }
}
