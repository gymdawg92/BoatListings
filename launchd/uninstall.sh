#!/bin/bash
set -euo pipefail

LABEL="com.boatlistings.watcher"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [ -f "$PLIST_DST" ]; then
  launchctl unload "$PLIST_DST" 2>/dev/null || true
  rm -f "$PLIST_DST"
  echo "Removed $LABEL"
else
  echo "$LABEL is not installed"
fi
