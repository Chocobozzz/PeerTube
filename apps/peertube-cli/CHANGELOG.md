# Changelog

## v1.3.0

  * Send the user password when installing/updating plugins (required by PeerTube >= 9.0)
  * Add `--ai-usage`, `--commercial-content` and `--recommendation-scope` upload options (PeerTube >= 9.0)

## v1.2.1

  * Fix adding/removing instances:
	  * Correctly reset the default instance
	  * Remove only the selected instance


## v1.2.0

  * Use default server values if not provided by CLI

## v1.1.0

  * Remove `previewfile` option (deprecated in PeerTube 8.1)
  * Migrate to `tsdown` to build the runner. The peertube-cli filename is now `peertube.mjs`

## v1.0.3

  * Fix `util.isArray` deprecation warning
