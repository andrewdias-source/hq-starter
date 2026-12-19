#!/bin/bash
# Nightly swipe refresh (4:30 am once scripts/swipe/install-nightly.sh has run; HQ's Refresh now button runs it too):
# your own accounts + every account in swipe/watchlist.md through treg, whatever is waiting in the inbox, then the
# scoring, the plain-text exports and today's page. Each step that has nothing to work with is skipped, so a new HQ
# with an empty watchlist runs clean.
# Cost: about 2 treg calls per watched account (~$0.005 an account a night; accounts under a "(weekly)" heading only
# on Mondays). The log is app/hq/data/swipe/daily.log.
set -uo pipefail
cd "$(dirname "$0")/../.."
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
S="python3 scripts/swipe/swipe.py"
echo "=== swipe daily $(date '+%Y-%m-%d %H:%M') ==="
$S watchlist
$S own
# Watchlist through treg: each account's newest 12 posts + 12 reels. No covers: HQ streams every cover from Instagram.
# treg_pull.py stops with a clear note (shown in HQ) when treg isn't installed or the balance is empty.
WATCHED=$(python3 -c "import sqlite3,sys; c=sqlite3.connect('app/hq/data/swipe.db'); print(c.execute(\"SELECT COUNT(*) FROM accounts WHERE on_watchlist=1 OR grp='own'\").fetchone()[0])" 2>/dev/null || echo 0)
if [ "$WATCHED" = "0" ]; then
  echo "watchlist: no accounts yet (add some to swipe/watchlist.md); skipping the treg pull"
else
  FIT=()
  [ -f swipe/fit.json ] && FIT=(--fit swipe/fit.json)
  python3 scripts/swipe/treg_pull.py --pages 1 --reel-pages 1 --covers 0 "${FIT[@]+"${FIT[@]}"}" || echo "watchlist: treg pull stopped (see above); carrying on"
fi
# Optional extra collectors, only when the script and its token are both there.
if [ -f scripts/swipe/meta_pull.py ] && grep -q '^SWIPE_IG_TOKEN=' app/hq/.env .env 2>/dev/null; then python3 scripts/swipe/meta_pull.py "$@" || echo "watchlist: Meta pull refused; carrying on"; fi
if [ -f scripts/swipe/apify_pull.py ] && grep -q '^APIFY_TOKEN=' app/hq/.env .env 2>/dev/null; then python3 scripts/swipe/apify_pull.py || true; fi
$S ingest
if ls swipe/breakdowns/*.json >/dev/null 2>&1; then $S breakdown; fi
$S analyse
$S export
$S daily
$S status
