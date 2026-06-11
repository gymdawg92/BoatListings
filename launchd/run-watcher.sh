#!/bin/bash
# Wrapper invoked by launchd. Single-run watcher tick.
# We cd to /tmp (always accessible) before invoking node, because macOS
# TCC may block node from reading its cwd if launchd spawns it inside
# ~/Documents. State/logs are still written to the project dir via DATA_DIR.
set -u

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# Find a node binary from common installs (nvm, Homebrew, Volta)
NODE_BIN=""
for candidate in \
  "$HOME/.nvm/versions/node"/*/bin/node \
  "/opt/homebrew/bin/node" \
  "/usr/local/bin/node" \
  "$HOME/.volta/bin/node"
do
  if [ -x "$candidate" ]; then
    NODE_BIN="$candidate"
    break
  fi
done

if [ -z "$NODE_BIN" ]; then
  echo "$(date -u +%FT%TZ) ERROR: no node binary found" >&2
  exit 127
fi

export PATH="$(dirname "$NODE_BIN"):$PATH"

# Anchor cwd to /tmp so node's startup process.cwd() is always allowed.
# Tell the app where the actual project lives via DATA_DIR.
cd /tmp
export DATA_DIR="$PROJECT_DIR"

exec "$NODE_BIN" "$PROJECT_DIR/src/watcher.js"
