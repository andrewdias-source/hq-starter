#!/bin/bash
# The app's name, id and port from hq.config.json (sourced by build-app.sh and restart.sh).
HQ_CONFIG="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/hq.config.json"
_cfg() { node -e "let c={};try{c=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))}catch{};const v=process.argv[2].split('.').reduce((o,k)=>o&&o[k],c);process.stdout.write(String(v??process.argv[3]))" "$HQ_CONFIG" "$1" "$2"; }
APP_NAME="$(_cfg appName 'My HQ')"
APP_ID="$(_cfg appId myhq | tr -cd 'a-z0-9' )"; [ -n "$APP_ID" ] || APP_ID=myhq
HQ_PORT="$(_cfg port 4848)"
BUNDLE_ID="com.hqstarter.$APP_ID.app"
LABEL="com.hqstarter.$APP_ID"
APP_DIR="/Applications"; [ -w "$APP_DIR" ] || APP_DIR="$HOME/Applications"
APP="$APP_DIR/$APP_NAME.app"
[ -d "$APP" ] || { [ -d "$HOME/Applications/$APP_NAME.app" ] && APP="$HOME/Applications/$APP_NAME.app"; }
true  # sourced with set -e: never end on a failed test
