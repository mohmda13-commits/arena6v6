#!/usr/bin/env bash
# Builds release/arena6v6-online/: a complete, self-contained online package (no npm install needed on the host).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=release/arena6v6-online
npm run build
mkdir -p "$OUT"
rm -rf "$OUT/public"
cp -r dist "$OUT/public"
npx esbuild server/prod-node.ts --bundle --platform=node --target=node18 --format=cjs --minify-syntax --legal-comments=none \
  --external:bufferutil --external:utf-8-validate --outfile="$OUT/server.cjs" --log-level=warning
cp tools/online/Dockerfile tools/online/package.json tools/online/render.yaml tools/online/Procfile tools/online/.dockerignore tools/online/README.md "$OUT/"
(cd release && rm -f arena6v6-online.zip && zip -qr arena6v6-online.zip arena6v6-online)
du -sh "$OUT" release/arena6v6-online.zip
