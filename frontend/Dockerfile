# BuildKit auto-injects these from the `platforms:` list in release.yml.
# BUILDPLATFORM is the runner's native arch (always linux/amd64); TARGETPLATFORM
# is the arch of the image leg being produced (amd64 or arm64).
ARG BUILDPLATFORM
ARG TARGETPLATFORM

# Stage 1: Build.
#
# Pinned to BUILDPLATFORM (amd64) so the node toolchain — `npm ci`, tsc,
# esbuild and `vite build` — always runs NATIVELY and exactly once. The JS
# bundle in dist/ is arch-independent, so there is nothing to gain from
# running it per-target; before this pin the arm64 leg ran the whole build
# under QEMU user-mode emulation, which stretched this single step to ~9
# minutes per release.
FROM --platform=$BUILDPLATFORM docker.io/node:24-alpine AS builder

# Optional build args used by scripts/generate-version.mjs to stamp
# public/version.json with the release tag. Defaults are safe for
# local `docker build` (no args → falls back to git describe, which
# also works in this stage because we install git below).
ARG STJORNA_VERSION=dev
ARG STJORNA_COMMIT=local
# git is needed by the version script's `git describe` fallback.
# Install it explicitly so the script doesn't crash on a clean tree
# where the only signal is the build arg.
RUN apk add --no-cache git

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN STJORNA_VERSION=${STJORNA_VERSION} STJORNA_COMMIT=${STJORNA_COMMIT} npm run build

# Stage 2: Serve with Caddy (single Go binary on Alpine; non-root, port 8080).
# Built for the target platform so amd64 and arm64 each get a native base
# image; the arch-independent dist/ is copied straight in from the builder.
FROM --platform=$TARGETPLATFORM docker.io/library/caddy:2.11-alpine

# The published image lags the Alpine package index, so an image that is only a
# few weeks old still ships known-vulnerable packages (e.g. brotli, curl,
# openssl). Upgrade the base packages at build time so every release picks up
# the current security patches. Root is required for apk; drop back afterwards.
USER root
RUN apk upgrade --no-cache
USER 65532:65532

COPY --from=builder /app/dist /usr/share/caddy/html
COPY Caddyfile /etc/caddy/Caddyfile
# Writes /tmp/stjorna/config.js (served as /config.js) from PB_URL at start.
COPY --chmod=755 docker/40-stjorna-config.sh /usr/local/bin/40-stjorna-config.sh
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh
# Keep Caddy's state under writable /tmp (no cert storage is used anyway) so
# the container runs cleanly with a read-only root filesystem.
ENV XDG_DATA_HOME=/tmp/caddy-data XDG_CONFIG_HOME=/tmp/caddy-config

EXPOSE 8080

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]