#!/bin/bash

set -eu

# Build the client workspace packages first: the client and server builds below run concurrently
bash ./scripts/build/client-packages.sh

npm run concurrently -- -k \
  "sh scripts/dev/client.sh --skip-server ${1:-}" \
  "ANGULAR_CLIENT_ENABLED=true sh scripts/dev/server.sh --skip-client"
