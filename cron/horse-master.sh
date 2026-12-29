#!/bin/bash
# =============================================================
# horse-master.sh — 競走馬マスター（horse_master）に、その日の馬を JBIS の馬ID 付きで足す
#   使い方: horse-master.sh auto     … おまかせ（1時間ごと）。勝ち馬（今日・昨日）→ 前走勝ちの出走馬 → 残りの出走馬
#           horse-master.sh winners  … 今日の勝ち馬だけ
#           horse-master.sh entries  … 今日の出走馬だけ
#   登録済みの馬は飛ばし、決まらなかった馬は30日たつまで探し直さないので、何度実行してもよい。
#   JBIS へは robots.txt（Crawl-delay: 600）に合わせて10〜11分に1回（jbis-throttle）。
#   1回 MAX_FETCH 頭（既定5頭、約1時間）。1日に最大約130頭。
#   JBIS に止められたしるし（403/429/503・確認ページ）があれば、すぐ止めて24時間すべての JBIS バッチを休ませる
#   （logs/jbis-cooldown.json。早めたいときは消す）。
#
# crontab 設定例:
#   5 * * * * /home/ichikabu/projects/localvenue/cron/horse-master.sh auto
# =============================================================

PROJECT=/home/ichikabu/projects/localvenue
LOG=$PROJECT/logs/horse-master.log
LOCK=/tmp/localvenue-horse-master.lock
MAX_FETCH=${MAX_FETCH:-5}
MODE=${1:-}
case "$MODE" in
  auto|winners|entries) ;;
  *) echo "usage: $0 auto|winners|entries" >&2; exit 64 ;;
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
