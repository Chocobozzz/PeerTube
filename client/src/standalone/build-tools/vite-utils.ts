import { resolve } from 'node:path'
import { defaultClientConditions, type Plugin } from 'vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

// Shared by the player library build (consumed by the Angular client)
// and the embed build (that bundles the player from its sources)

export function getCSSConfig (root: string) {
  return {
    preprocessorOptions: {
      scss: {
        api: 'modern-compiler' as const,
        loadPaths: [ resolve(root, './src/sass/include') ],
        // FIXME: Wait for bootstrap upgrade that fixes deprecated sass utils
        silenceDeprecations: [ 'import', 'color-functions', 'global-builtin', 'if-function' ] as const
      }
    }
  }
}

export function getAliasConfig (root: string) {
  return [
    { find: /^video.js$/, replacement: resolve(root, './node_modules/video.js/core.js') },
    { find: '@root-helpers', replacement: resolve(root, './src/root-helpers') }
  ]
}

export function getResolveConditions () {
  return [ ...defaultClientConditions ]
}

export function getDefineConfig () {
  return {
    __P2PML_DIAGNOSTICS__: 'false'
  }
}

// Inline player SVG icons in the CSS
export function shouldInlineAsset (filePath: string): boolean | undefined {
  if (filePath.endsWith('.svg')) return true

  return undefined
}

// See https://github.com/davidmyersdev/vite-plugin-node-polyfills/issues/81
// Remove when upstream bug is fixed
export function getNodePolyfillsPlugin (root: string): Plugin {
  const origPlugin = nodePolyfills()

  return {
    ...origPlugin,

    resolveId (source, importer, opts) {
      const m = /^vite-plugin-node-polyfills\/shims\/(buffer|global|process)$/.exec(source)
      if (m) {
        return resolve(root, `node_modules/vite-plugin-node-polyfills/shims/${m[1]}/dist/index.cjs`)
      }

      if (typeof origPlugin.resolveId === 'function') {
        return origPlugin.resolveId.call(this, source, importer, opts)
      }
    }
  }
}
