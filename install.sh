#!/bin/bash
# Installs HQ on this Mac. Safe to run again any time (it rebuilds and reinstalls).
#   bash install.sh --check   what's missing (Xcode tools, Homebrew, Node 24, ffmpeg, Python 3)
#   bash install.sh --tools   install Node 24 and ffmpeg with Homebrew (no password needed)
#   bash install.sh           build and install the app (needs hq.config.json: see SETUP.md step 4)
set -uo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
for b in /opt/homebrew/bin /usr/local/bin; do [ -d "$b" ] && PATH="$b:$PATH"; done
[ -d /opt/homebrew/opt/node@24/bin ] && PATH="/opt/homebrew/opt/node@24/bin:$PATH"
[ -d /usr/local/opt/node@24/bin ] && PATH="/usr/local/opt/node@24/bin:$PATH"
export PATH

ok() { printf '  ✓ %s\n' "$1"; }
no() { printf '  ✗ %s\n' "$1"; MISSING=1; }

check() {
  MISSING=0
  echo "Checking this Mac"
  [ "$(uname -s)" = Darwin ] && ok "a Mac (macOS $(sw_vers -productVersion))" || no "this is not a Mac"
  xcode-select -p >/dev/null 2>&1 && ok "Xcode command line tools" || no "Xcode command line tools (run: xcode-select --install, then click Install)"
  if command -v brew >/dev/null 2>&1; then ok "Homebrew"; else HAVE_BREW=0; fi
  NODE_MAJOR="$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/')"
  [ -n "$NODE_MAJOR" ] && [ "$NODE_MAJOR" -ge 24 ] && ok "Node $(node -v)" || no "Node 24 or newer (bash install.sh --tools)"
  command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 && ok "ffmpeg" || no "ffmpeg (bash install.sh --tools)"
  command -v python3 >/dev/null 2>&1 && ok "Python 3" || no "Python 3 (comes with the Xcode tools)"
  command -v swiftc >/dev/null 2>&1 && ok "Swift (builds the Mac window)" || no "Swift (comes with the Xcode tools)"
  # Homebrew is only needed to install what is missing.
  [ "${HAVE_BREW:-1}" = 0 ] && [ "$MISSING" = 1 ] && no "Homebrew, to install the missing parts (SETUP.md step 2)"
  [ -f hq.config.json ] && ok "hq.config.json (your settings)" || echo "  · hq.config.json not written yet (SETUP.md step 4)"
  return $MISSING
}

case "${1:-}" in
  --check) check; exit $? ;;
  --tools)
    command -v brew >/dev/null 2>&1 || { echo "Homebrew is missing: see SETUP.md step 2"; exit 3; }
    NODE_MAJOR="$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/')"
    if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt 24 ]; then brew install node@24 && brew link --overwrite --force node@24 || true; fi
    command -v ffmpeg >/dev/null 2>&1 || brew install ffmpeg
    command -v yt-dlp >/dev/null 2>&1 || brew install yt-dlp   # plays swipe-file reels inside HQ (optional)
    check; exit $? ;;
esac

check || { echo; echo "Fix the ✗ lines first (SETUP.md step 2)."; exit 1; }
[ -f hq.config.json ] || { echo "Write hq.config.json first (SETUP.md step 4)."; exit 1; }

echo
echo "→ Installing the app's parts"
cd "$ROOT/app/hq"
npm install --no-audit --no-fund --silent || { echo "✗ npm install failed"; exit 1; }
mkdir -p data
bash macos/build-app.sh || { echo "✗ The app build failed (see above)"; exit 1; }

echo "→ The hq command"
mkdir -p "$HOME/.local/bin"
if [ -n "${HQ_NO_CLI:-}" ]; then echo "  skipped (HQ_NO_CLI)"; else ln -sfn "$ROOT/app/hq/bin/hq.mjs" "$HOME/.local/bin/hq"; fi
chmod +x "$ROOT/app/hq/bin/hq.mjs"
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *)
  grep -q '.local/bin' "$HOME/.zprofile" 2>/dev/null || echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.zprofile" ;;
esac
echo "  hq → $ROOT/app/hq/bin/hq.mjs"

source "$ROOT/app/hq/macos/names.sh"
for i in $(seq 1 40); do curl -sf -o /dev/null --max-time 2 "http://127.0.0.1:$HQ_PORT/api/config" && break; sleep 0.5; done
if curl -sf -o /dev/null --max-time 2 "http://127.0.0.1:$HQ_PORT/api/config"; then
  echo "✓ $APP_NAME is running at http://localhost:$HQ_PORT"
  [ -n "${HQ_NO_OPEN:-}" ] || open "$APP"
else
  echo "✗ The server isn't answering yet. Look at app/hq/data/server.log"
  exit 1
fi
