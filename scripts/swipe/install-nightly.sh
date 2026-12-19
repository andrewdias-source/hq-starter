#!/bin/bash
# Turn on the swipe file's nightly refresh: a LaunchAgent that runs scripts/swipe/daily.sh at 4:30 every morning
# (while the Mac is asleep it runs at the next wake), writing to app/hq/data/swipe/daily.log.
# Safe to run again: it replaces the old job with the current one. Uses this HQ folder wherever it lives, so move the
# folder first and run this again after.
#
#     bash scripts/swipe/install-nightly.sh              # install or update
#     bash scripts/swipe/install-nightly.sh --dry-run    # print the job, change nothing
#     bash scripts/swipe/install-nightly.sh --uninstall  # turn it off
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP_ID=$(python3 - "$ROOT" <<'PY'
import json, os, re, sys
try:
    c = json.load(open(os.path.join(sys.argv[1], "hq.config.json")))
except (OSError, ValueError):
    c = {}
print(re.sub(r"[^A-Za-z0-9-]", "", str(c.get("appId") or "myhq")).lower() or "myhq")
PY
)
LABEL="com.hqstarter.${APP_ID}.swipe"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
LOG="$ROOT/app/hq/data/swipe/daily.log"
DOMAIN="gui/$(id -u)"

unload() { launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || launchctl unload "$PLIST" 2>/dev/null || true; }

if [ "${1:-}" = "--uninstall" ]; then
  unload
  rm -f "$PLIST"
  echo "Nightly swipe refresh is off ($LABEL removed)."
  exit 0
fi

esc() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' <<<"$1"; }
JOB=$(cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$(esc "$ROOT/scripts/swipe/daily.sh")</string>
  </array>
  <key>WorkingDirectory</key><string>$(esc "$ROOT")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>PYTHONUNBUFFERED</key><string>1</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>4</integer>
    <key>Minute</key><integer>30</integer>
  </dict>
  <key>StandardOutPath</key><string>$(esc "$LOG")</string>
  <key>StandardErrorPath</key><string>$(esc "$LOG")</string>
  <key>RunAtLoad</key><false/>
</dict>
</plist>
EOF
)

if [ "${1:-}" = "--dry-run" ]; then
  echo "Would write $PLIST:"
  echo "$JOB"
  exit 0
fi

mkdir -p "$HOME/Library/LaunchAgents" "$(dirname "$LOG")"
chmod +x "$ROOT/scripts/swipe/daily.sh"
unload
printf '%s\n' "$JOB" > "$PLIST"
plutil -lint "$PLIST" >/dev/null
launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null || launchctl load "$PLIST"
echo "Nightly swipe refresh is on: $LABEL runs scripts/swipe/daily.sh every day at 4:30."
echo "Log: $LOG"
echo "Run it now with: launchctl kickstart $DOMAIN/$LABEL   (or press Refresh now in HQ → Swipe file)"
case "$ROOT" in
  "$HOME/Desktop"*|"$HOME/Documents"*|"$HOME/Downloads"*)
    echo "Note: this HQ folder is inside Desktop, Documents or Downloads. macOS may block the nightly job there;"
    echo "if the log stays empty, move the folder (e.g. to ~/Projects) and run this script again." ;;
esac
