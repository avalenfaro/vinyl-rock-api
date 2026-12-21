#!/bin/sh
set -eu

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

cp package.json package-lock.json "$stage/"

npm run build -- --outDir "$stage"

npm ci --prefix "$stage" \
  --omit=dev \
  --ignore-scripts \
  --no-audit \
  --no-fund

(cd "$stage" && zip -qr api.zip . -x api.zip package-lock.json)

mv "$stage/api.zip" vinyl-rock-api.zip
