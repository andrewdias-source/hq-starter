#!/bin/bash
# Builds and installs your HQ on this Mac (name, id and port from hq.config.json):
#   1. builds the UI (dist/)
#   2. draws the icon (macos/icon.swift: the first letter of the app's name → AppIcon.icns)
#   3. compiles the native window app → /Applications/<App name>.app (or ~/Applications)
#   4. installs the server as a LaunchAgent (starts at login, restarts if it crashes)
#   5. adds the app to the Dock (once)
# Safe to re-run after any change.
set -euo pipefail
HQ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HQ"
source macos/names.sh
NODE="$(command -v node)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "→ UI"
npm install --no-audit --no-fund --silent
npx vite build --logLevel error

echo "→ Icon"
swift macos/icon.swift "$APP_NAME" "$WORK/icon.png"
mkdir -p "$WORK/AppIcon.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s "$WORK/icon.png" --out "$WORK/AppIcon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$WORK/icon.png" --out "$WORK/AppIcon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$WORK/AppIcon.iconset" -o "$WORK/AppIcon.icns"
mkdir -p public
sips -z 256 256 "$WORK/icon.png" --out public/icon-256.png >/dev/null
sips -z 512 512 "$WORK/icon.png" --out public/icon-512.png >/dev/null
cp public/icon-*.png dist/

echo "→ App"
DEST="$APP_DIR"; mkdir -p "$DEST"
APP="$DEST/$APP_NAME.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -o "$APP/Contents/MacOS/$APP_NAME" macos/HQ.swift -framework Cocoa -framework WebKit 2>&1 | grep -v "warning:" || true
cc -O2 -o "$APP/Contents/MacOS/hq-server" macos/hq-server.c
cp "$WORK/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleExecutable</key><string>$APP_NAME</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>HQRoot</key><string>$HQ</string>
  <key>HQName</key><string>$APP_NAME</string>
  <key>HQPort</key><string>$HQ_PORT</string>
  <key>HQLabel</key><string>$LABEL</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --deep -s - "$APP" >/dev/null 2>&1 || true
touch "$APP"

echo "→ Server (LaunchAgent)"
mkdir -p "$HQ/data" "$HOME/Library/LaunchAgents"
PL="$HOME/Library/LaunchAgents/$LABEL.plist"
cat > "$PL" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$APP/Contents/MacOS/hq-server</string><string>$NODE</string><string>$HQ/server/index.js</string></array>
  <key>WorkingDirectory</key><string>$HQ</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$(dirname "$NODE"):$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>HOME</key><string>$HOME</string>
  </dict>
  <key>StandardOutPath</key><string>$HQ/data/server.log</string>
  <key>StandardErrorPath</key><string>$HQ/data/server.log</string>
</dict></plist>
PLIST
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
# bootout finishes in the background; wait until it's gone before registering again
for i in 1 2 3 4 5 6 7 8 9 10; do launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || break; sleep 0.5; done
launchctl bootstrap "gui/$(id -u)" "$PL" || { sleep 2; launchctl bootstrap "gui/$(id -u)" "$PL"; }

echo "→ Dock"
if [ -n "${HQ_NO_DOCK:-}" ]; then echo "  skipped (HQ_NO_DOCK)"
elif ! defaults read com.apple.dock persistent-apps 2>/dev/null | grep -q "${APP_NAME// /%20}.app"; then
  defaults write com.apple.dock persistent-apps -array-add "<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>file://${APP// /%20}/</string><key>_CFURLStringType</key><integer>15</integer></dict></dict></dict>"
  killall Dock
  echo "  added to Dock"
else
  echo "  already in Dock"
fi
# Show a new icon right away: re-register the app, clear macOS's icon caches, relaunch the app if it was open.
WAS_OPEN=$(pgrep -f "$APP/Contents/MacOS/" >/dev/null && echo 1 || true)
[ -n "$WAS_OPEN" ] && osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1 && sleep 1
touch "$APP" "$APP/Contents/Info.plist"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"
rm -rf "$(getconf DARWIN_USER_CACHE_DIR)com.apple.dock.iconcache" "$(getconf DARWIN_USER_CACHE_DIR)"com.apple.iconservices* 2>/dev/null || true
killall Dock 2>/dev/null || true
[ -n "$WAS_OPEN" ] && sleep 2 && open "$APP" --args --restore
echo "✓ $APP_NAME installed at $APP (http://localhost:$HQ_PORT)"
