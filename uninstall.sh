#!/bin/bash
# Removes the HQ app from this Mac: the app, its background server, its Dock icon, the nightly swipe run and the hq
# command (if it points here). Your files, settings, database and content folder stay untouched.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
source "$ROOT/app/hq/macos/names.sh"
U="gui/$(id -u)"
for L in "$LABEL" "$LABEL.swipe"; do
  launchctl bootout "$U/$L" 2>/dev/null || true
  rm -f "$HOME/Library/LaunchAgents/$L.plist"
done
osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1 || true
rm -rf "$APP"
# The Dock icon: remove the entry that points at this app.
python3 - "$APP" <<'PY'
import plistlib, subprocess, sys, urllib.parse
app = sys.argv[1].rstrip('/')
raw = subprocess.run(['defaults', 'export', 'com.apple.dock', '-'], capture_output=True).stdout
d = plistlib.loads(raw)
keep = [t for t in d.get('persistent-apps', []) if urllib.parse.unquote(t.get('tile-data', {}).get('file-data', {}).get('_CFURLString', '')).rstrip('/') != 'file://' + app]
if len(keep) != len(d.get('persistent-apps', [])):
    d['persistent-apps'] = keep
    subprocess.run(['defaults', 'import', 'com.apple.dock', '-'], input=plistlib.dumps(d))
    subprocess.run(['killall', 'Dock'])
    print('  Dock icon removed')
PY
[ "$(readlink "$HOME/.local/bin/hq" 2>/dev/null)" = "$ROOT/app/hq/bin/hq.mjs" ] && rm -f "$HOME/.local/bin/hq"
echo "✓ $APP_NAME removed. Your files in $ROOT and your content folder are still here."
