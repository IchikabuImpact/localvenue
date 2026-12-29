#!/bin/bash
# =============================================================
# horse-master.sh — 競走馬マスター（horse_master）に、その日の馬を JBIS の馬ID 付きで足す
#   使い方: horse-master.sh winners  … 今日の勝ち馬（夜、結果バッチのあと。1日40頭ほど）
#           horse-master.sh entries  … 今日の出走馬（朝、予想バッチで出馬表が入ったあと）
#   登録済みの馬は飛ばし、決まらなかった馬は30日たつまで探し直さないので、何度実行してもよい。
#   出走馬は最初の数週間は1日数百頭、馬が一巡すると初出走の馬など1日十数頭に落ち着く見込み。
#   JBIS へは7〜9秒に1回（jbis-throttle）、100回ごとに5分休む。600頭で約1時間45分。
#   JBIS に止められたしるし（403/429/503・確認ページ）があれば、すぐ止めて24時間すべての JBIS バッチを休ませる
#   （logs/jbis-cooldown.json。早めたいときは消す）。
#
# crontab 設定例:
#   10 23 * * * /home/ichikabu/projects/localvenue/cron/horse-master.sh winners
#   15 8 * * * /home/ichikabu/projects/localvenue/cron/horse-master.sh entries
# =============================================================

PROJECT=/home/ichikabu/projects/localvenue
LOG=$PROJECT/logs/horse-master.log
LOCK=/tmp/localvenue-horse-master.lock
MAX_FETCH=${MAX_FETCH:-600}
MODE=${1:-}
case "$MODE" in
  winners|entries) ;;
  *) echo "usage: $0 winners|entries" >&2; exit 64 ;;
esac
YMD=$(TZ=Asia/Tokyo date '+%Y%m%d')

export HOME=${HOME:-/home/ichikabu}
export USER=${USER:-ichikabu}

mkdir -p "$PROJECT/logs"
exec >> "$LOG" 2>&1

# 前回の実行がまだ終わっていなければ何もしない（二重起動防止）
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] 前回の実行中のためスキップ"
  exit 0
fi

export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"

cd "$PROJECT" || exit 1

echo "[$(date '+%Y-%m-%d %H:%M:%S')] 競走馬マスター 開始 ($MODE $YMD, max-fetch=$MAX_FETCH)"
node scripts/fetch-horse-master.js --"$MODE"="$YMD" --max-fetch="$MAX_FETCH" | grep -v '^\[throttle\]'
EXIT_CODE=${PIPESTATUS[0]}
echo "[$(date '+%Y-%m-%d %H:%M:%S')] 競走馬マスター 終了 (exit=$EXIT_CODE)"
exit "$EXIT_CODE"
