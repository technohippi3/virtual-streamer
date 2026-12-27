#!/bin/sh
set -eu
export PORT=${CHECK_PORT:-4318}
if [ -z "${CHROMIUM:-}" ]; then
  CHROMIUM=$(find "$HOME/.cache/ms-playwright" -name chrome-headless-shell -type f | sort -V | tail -1)
  export CHROMIUM
fi
mkdir -p evidence
node service.ts &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for i in $(seq 1 300); do
  kill -0 "$server" || exit 1
  if curl -sf "http://127.0.0.1:$PORT/" >/dev/null; then break; fi
  sleep 0.2
done
node scripts/proof.mjs "$@"
