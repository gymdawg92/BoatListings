#!/bin/bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="com.boatlistings.watcher"
PLIST_SRC="$PROJECT_DIR/launchd/com.boatlistings.watcher.plist"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"

chmod +x "$PROJECT_DIR/launchd/run-watcher.sh"

mkdir -p "$HOME/Library/LaunchAgents"

# Substitute placeholders, then write to LaunchAgents.
sed -e "s|__PROJECT_DIR__|$PROJECT_DIR|g" \
    -e "s|__HOME__|$HOME|g" \
    "$PLIST_SRC" > "$PLIST_DST"

# Unload if already loaded (ignore errors if not present).
launchctl unload "$PLIST_DST" 2>/dev/null || true

launchctl load "$PLIST_DST"

echo "Installed $LABEL"
echo "  plist:    $PLIST_DST"
echo "  interval: every 45 minutes (RunAtLoad=true so it fires immediately)"
echo "  logs:     $PROJECT_DIR/launchd.out.log"
echo "            $PROJECT_DIR/launchd.err.log"
echo "            $PROJECT_DIR/matches.log"
echo ""
echo "Status: launchctl list | grep $LABEL"
echo "Stop:   $PROJECT_DIR/launchd/uninstall.sh"
