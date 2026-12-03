// Thanks: https://github.com/dwyl/decache
// We reuse this file to also uncache plugin base path

import { CONFIG } from '@server/initializers/config.js'
import { realpathSync } from 'fs'
import { Module } from 'module'
import { extname, join, sep } from 'path'

export function decachePlugin (require: NodeJS.Require, pluginPath: string, libraryPath: string) {
  // Node caches modules and resolutions using real paths, that may be outside the plugins directory (symlinks)
  const pluginRealPath = getRealPath(pluginPath)

  // Always invalidate resolved paths, even if the plugin module is not in require.cache anymore
  // An update may move files so cached resolutions could point to files that don't exist anymore
  removeCachedPath(join(CONFIG.STORAGE.PLUGINS_DIR, 'node_modules'))
  removeCachedPath(pluginRealPath)

  const moduleName = find(require, libraryPath)

  if (moduleName) {
    searchCache(require, moduleName, function (mod) {
      delete require.cache[mod.id]

      removeCachedPath(mod.path)
    })
  }

  // The plugin may have removed some of its modules from require.cache so we can't find the other ones by walking the main module children
  removeCachedModules(require, pluginRealPath)
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

function find (require: NodeJS.Require, moduleName: string) {
  try {
    return require.resolve(moduleName)
  } catch {
    return ''
  }
}

function getRealPath (path: string) {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

function searchCache (require: NodeJS.Require, moduleName: string, callback: (current: NodeJS.Module) => void) {
  const resolvedModule = require.resolve(moduleName)
  let mod: NodeJS.Module
  const visited = {}

  if (resolvedModule && ((mod = require.cache[resolvedModule]) !== undefined)) {
    // Recursively go over the results
    ;(function run (current) {
      visited[current.id] = true

      current.children.forEach(function (child) {
        if (extname(child.filename) !== '.node' && !visited[child.id]) {
          run(child)
        }
      })

      // Call the specified callback providing the
      // found module
      callback(current)
    })(mod)
  }
}

function removeCachedModules (require: NodeJS.Require, dirPath: string) {
  const prefix = dirPath.endsWith(sep) ? dirPath : dirPath + sep

  for (const id of Object.keys(require.cache)) {
    if (id.startsWith(prefix)) {
      delete require.cache[id]
    }
  }
}

function removeCachedPath (pluginPath: string) {
  const pathCache = (Module as any)._pathCache as { [id: string]: string[] }

  Object.keys(pathCache).forEach(function (cacheKey) {
    if (cacheKey.includes(pluginPath)) {
      delete pathCache[cacheKey]
    }
  })
}
