// Only FreeBSD hosts get these overrides: the packages below have no native build for that platform
//
// sass-embedded ships no native compiler for FreeBSD: install the pure-JS sass package instead
// Other platforms keep sass-embedded untouched
const SASS_EMBEDDED_FALLBACK_SPEC = 'npm:sass@^1.107.1'

// node-datachannel (native WebRTC) fails to build on FreeBSD and breaks the cleanup of the failed install.
// Drop the dependency edge from webrtc-polyfill, which only reaches it as an optional dependency
// of webtorrent. Nothing in the server imports webrtc-polyfill, so the package is never loaded
const FREEBSD_DROP_DEPENDENCIES = {
  'webrtc-polyfill': [ 'node-datachannel' ]
}

module.exports = {
  hooks: {
    readPackage (pkg) {
      if (process.platform !== 'freebsd') return pkg

      for (const field of [ 'dependencies', 'devDependencies', 'optionalDependencies' ]) {
        if (pkg[field]?.['sass-embedded']) {
          pkg[field]['sass-embedded'] = SASS_EMBEDDED_FALLBACK_SPEC
        }
      }

      for (const dep of FREEBSD_DROP_DEPENDENCIES[pkg.name] || []) {
        delete pkg.dependencies?.[dep]
        delete pkg.optionalDependencies?.[dep]
      }

      return pkg
    }
  }
}
