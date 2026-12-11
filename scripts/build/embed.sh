#!/bin/bash

set -eu

bash ./scripts/build/client-packages.sh

cd client && ./node_modules/.bin/vite -c ./src/standalone/videos/vite.config.mjs build --mode=production
