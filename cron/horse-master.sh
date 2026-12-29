#!/bin/bash
# =============================================================
# horse-master.sh — 競走馬マスター（horse_master）を少しずつ埋める夜間バッチ
#   出馬表の馬を JBIS の馬ID に結びつける（scripts/fetch-horse-master.js）。
#   登録済みの馬は飛ばし、決まらなかった馬は30日たつまで探し直さないので、何度実行してもよい。
#   JBIS へは7〜9秒に1回（jbis-throttle）、100回ごとに5分休む。600頭で約1時間45分。
#   JBIS に止められたしるし（403/429/503・確認ページ）があれば、すぐ止めて24時間すべての JBIS バッチを休ませる
#   （logs/jbis-cooldown.json。早めたいときは消す）。
#
# crontab 設定例（結果バッチが終わった後の夜間）:
#   10 23 * * * /home/ichikabu/projects/localvenue/cron/horse-master.sh
# =============================================================

PROJECT=/home/ichikabu/projects/localvenue
LOG=$PROJECT/logs/horse-master.log
LOCK=/tmp/localvenue-horse-master.lock
MAX_FETCH=${MAX_FETCH:-600}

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

echo "[$(date '+%Y-%m-%d %H:%M:%S')] 競走馬マスター 開始 (max-fetch=$MAX_FETCH)"
node scripts/fetch-horse-master.js --max-fetch="$MAX_FETCH" | grep -v '^\[throttle\]'
EXIT_CODE=${PIPESTATUS[0]}
echo "[$(date '+%Y-%m-%d %H:%M:%S')] 競走馬マスター 終了 (exit=$EXIT_CODE)"
exit "$EXIT_CODE"
