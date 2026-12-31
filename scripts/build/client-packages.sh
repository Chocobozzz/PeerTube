#!/bin/bash

set -euo pipefail

packages=$(
  ./node_modules/.bin/tsc -p client/tsconfig.json --showConfig |
    node -e '
      const { join } = require("node:path")
      const config = JSON.parse(require("node:fs").readFileSync(0, "utf8"))

      for (const { path } of config.references ?? []) console.log(join("client", path))
    '
)

if [ -z "$packages" ]; then
  echo "Cannot find project references in client/tsconfig.json" >&2
  exit 1
fi

mapfile -t packages <<< "$packages"

./node_modules/.bin/tsc -b "${packages[@]}"
