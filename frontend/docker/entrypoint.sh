#!/bin/sh
# Container entrypoint: write the runtime config (/config.js) from the
# environment, then exec Caddy.
set -eu

/usr/local/bin/40-stjorna-config.sh

exec "$@"
