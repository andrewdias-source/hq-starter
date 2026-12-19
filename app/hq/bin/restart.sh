#!/bin/bash
# Restart HQ so the newest changes show: the app's menu item (<App> → Restart <App>, ⌥⌘R)
# and `hq restart`, which Claude runs after every HQ change, so you never have to quit and reopen it.
#   1. The Mac app's own code changed (macos/*.swift, hq-server.c) → macos/build-app.sh reinstalls everything.
#   2. The screens changed (src/, index.html, public/; not the icons build-app.sh writes) since the last build → rebuild the UI.
#   3. Quit the app window if it is open, restart the server, wait until it answers, open the app again on the
#      page you were on (--open opens it even if it was closed).
set -uo pipefail
HQ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HQ"
source macos/names.sh
PL="$HOME/Library/LaunchAgents/$LABEL.plist"
NODE="$(/usr/libexec/PlistBuddy -c 'Print :ProgramArguments:1' "$PL" 2>/dev/null || command -v node)"
export PATH="$(dirname "$NODE"):$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
BIN="$APP/Contents/MacOS/$APP_NAME"
OPEN=""; [ "${1:-}" = "--open" ] && OPEN=1
echo "$(date '+%F %T') restart${OPEN:+ (--open)}"

if [ ! -x "$BIN" ] || [ macos/HQ.swift -nt "$BIN" ] || [ macos/hq-server.c -nt "$APP/Contents/MacOS/hq-server" ]; then
  echo "→ Mac app changed: reinstalling"
  exec bash macos/build-app.sh
fi

if [ ! -f dist/index.html ] || [ -n "$(find src index.html vite.config.js public -type f ! -name 'icon-*.png' -newer dist/index.html 2>/dev/null | head -1)" ]; then
  echo "→ Building the screens"
  npx vite build --logLevel error || { echo "✗ UI build failed: HQ keeps the last good build"; exit 1; }
fi

WAS_OPEN=""; pgrep -f "$BIN" >/dev/null && WAS_OPEN=1
if [ -n "$WAS_OPEN" ]; then
  osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1
  for i in $(seq 1 20); do pgrep -f "$BIN" >/dev/null || break; sleep 0.25; done
  pkill -f "$BIN" 2>/dev/null || true
fi

echo "→ Server"
launchctl kickstart -k "gui/$(id -u)/$LABEL"
for i in $(seq 1 60); do curl -sf -o /dev/null --max-time 2 http://127.0.0.1:$HQ_PORT/api/dashboard && break; sleep 0.5; done
curl -sf -o /dev/null --max-time 2 http://127.0.0.1:$HQ_PORT/api/dashboard && echo "  answering" || echo "✗ server not answering yet (see data/server.log)"

if [ -n "$WAS_OPEN$OPEN" ]; then
  open "$APP" --args --restore
  echo "✓ $APP_NAME restarted"
else
  echo "✓ Server restarted (the app was closed; it shows the changes when you open it)"
fi
