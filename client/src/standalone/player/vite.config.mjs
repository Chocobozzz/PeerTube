import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { defineConfig } from 'vite'
import checker from 'vite-plugin-checker'

import { getAliasConfig, getCSSConfig, getDefineConfig, getNodePolyfillsPlugin, getResolveConditions } from '../build-tools/vite-utils.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '../../../')

export default defineConfig(({ mode }) => {
  return {
    build: {
      outDir: resolve(__dirname, 'build'),
      emptyOutDir: false,
      minify: false,
      sourcemap: mode === 'dev',
      lib: {
        formats: [ 'es' ],
        entry: {
          'peertube-player': resolve(__dirname, './src/bundle-entry.ts'),

          // So the web app can use local storage helpers without loading the whole player
          'peertube-player-local-storage': resolve(__dirname, './src/peertube-player-local-storage.ts')
        },
        name: 'PeerTubePlayer',
        fileName: (_format, entryName) => `${entryName}.js`,
        cssFileName: 'peertube-player'
      }
    },

    devtools: {
      enabled: process.env.DEVTOOLS === 'true'
    },

    css: getCSSConfig(root),

    define: getDefineConfig(),

    resolve: {
      alias: getAliasConfig(root),
      conditions: getResolveConditions()
    },

    plugins: [
      checker({
        typescript: {
          tsconfigPath: resolve(__dirname, 'tsconfig.json')
        }
      }),

      getNodePolyfillsPlugin(root)
    ]
  }
})
