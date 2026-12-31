#!/bin/bash
# =============================================================
# venue-weather.sh — 会場ごとの日別気温・降水量（気象庁「過去の気象データ」）を venue_weather_daily に入れる
#   日別: 先月と今月を取り直す（15会場×2か月＝30アクセス、5〜8秒おき、約3分）。前日までの値が入る。
#   時別: 直近3日の開催のあった会場×日のうち、まだ無いものだけ（1日5〜8アクセス）。発走時刻の気温に使う。
#   analysis_runner への反映は、結果バッチの最後の作り直しで行う。
#
# crontab 設定例:
#   40 6 * * * /home/ichikabu/projects/localvenue/cron/venue-weather.sh
# =============================================================

PROJECT=/home/ichikabu/projects/localvenue
LOG=$PROJECT/logs/venue-weather.log
LOCK=/tmp/localvenue-venue-weather.lock

export HOME=${HOME:-/home/ichikabu}
export USER=${USER:-ichikabu}

mkdir -p "$PROJECT/logs"
exec >> "$LOG" 2>&1

exec 9>"$LOCK"
if ! flock -n 9; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] 前回の実行中のためスキップ"
  exit 0
fi

export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"

cd "$PROJECT" || exit 1

echo "[$(date '+%Y-%m-%d %H:%M:%S')] 会場の気温 開始"
node scripts/fetch-venue-weather.js
EXIT_CODE=$?
node scripts/fetch-venue-weather.js --hourly
HOURLY_EXIT=$?
[ $EXIT_CODE -eq 0 ] && EXIT_CODE=$HOURLY_EXIT
echo "[$(date '+%Y-%m-%d %H:%M:%S')] 会場の気温 終了 (exit=$EXIT_CODE)"
exit "$EXIT_CODE"
