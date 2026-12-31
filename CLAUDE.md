# CLAUDE.md — localvenue public-safe project context

このファイルは、公開リポジトリに置ける範囲の作業メモです。個人情報、実ドメイン、サーバー名、ユーザー名、絶対パス、パスワード、DBダンプの内容は書かないでください。

## プロジェクト概要

- NAR（日本地方競馬）の開催情報、出馬表、レース結果を取得し、予想・評価・ROI集計を行う Node.js ベースのバッチシステムです。
- 公開面は `public/` 配下に生成される静的HTMLです。
- DB接続情報は `config/config.js` にローカル作成し、リポジトリにはコミットしません。

## 主要ディレクトリ

| パス | 役割 |
| --- | --- |
| `config/` | `config.sample.js` とローカル専用設定ファイル |
| `data/` | スキーマ、シード、初期化スクリプト |
| `docs/` | 公開しても問題ない設計・仕様ドキュメント（予想スコア設計は `docs/PREDICTION_SCORING.md`、予想の処理の流れ（シーケンス図、`npm run docs:diagram` で自動生成）は `docs/diagrams/prediction-sequence.md`、馬別加点ルールは `docs/HORSE_PATTERN_RULES.md`、月ごとの傾向メモは `docs/analysis/`） |
| `scripts/` | Node.js バッチ・ライブラリ |
| `cron/` | 運用ラッパースクリプト |
| `public/` | 静的HTML生成先 |
| `tests/` | 単体テスト・疎通テスト |

## 呼び方

チャットでは次の短い呼び方を使います。

| 呼び方 | 指すもの |
| --- | --- |
| 馬別ルール | 1頭ごとの加点ルール。テーブル `horse_win_pattern_rules`、予想の内訳では `horsePattern`。説明は `docs/HORSE_PATTERN_RULES.md` |
| 調教師マスター | `trainer_master`（調教師1人1行）と `trainer_alias`（出馬表の略称との対応）。作るのは `scripts/import-trainer-master.js`。ブログ・分析用で、予想には使わない |
| 調教師ランキング | `trainer_ranking`。予想の調教師スコアに使う。取得は `scripts/fetch-trainer-ranking.js`（手動） |
| 競走馬マスター | `horse_master`（1頭1行、主キーは JBIS の馬ID）。出馬表とは馬名＋母名でつなぐ。作るのは `scripts/fetch-horse-master.js`（cron は `cron/horse-master.sh auto`、1時間ごとに5頭。勝ち馬（直近7日）→ 前走勝ちの出走馬 → 残りの出走馬 → その他の未登録馬。登録済みは飛ばす）。決まらなかった馬は `horse_master_miss` |
| 回収率ランキング | 分析用テーブル `analysis_runner`（1頭1行。出馬表・結果・単複払戻・前走・連勝・父と母父の系統（祖父まで、`scripts/lib/sire-line.js`））から集計。作り直しは `scripts/build-analysis-runner.js`（結果バッチの最後に自動）。CLI は `scripts/roi-ranking.js --by=sire --from=YYYYMMDD`、MCP は `scripts/mcp-analysis-server.js`（stdio、ツール `roi_ranking`） |
| 予想バッチ | `scripts/daily-yosou-batch.js`（cron は `cron/yosou.sh`） |
| 結果バッチ | `scripts/daily-result-batch.js`（cron は `cron/result.sh`）。結果の取得から回収率の集計まで |
| 出馬表API | `scripts/api-server.js`。LAN内から curl で呼び、出馬表をローカルモデル向けの文章で返す。設定は `config/api.config.js`（開発用DB） |
| レースID変換 | 12桁ID・楽天18桁・各サイトのURLを相互変換。本体は `public/js/race-id-converter.js`（ブラウザと共用）。Webは `public/race-id.html`、APIは出馬表APIの `/convert`、MCPは `scripts/mcp-server.js`（stdio）。公開サーバー用の変換だけのサーバーは `scripts/convert-server.js`（DB不要、説明は `docs/CONVERT_SERVER.md`） |

## 日次バッチ

```bash
node scripts/daily-yosou-batch.js [YYYYMMDD]
node scripts/daily-result-batch.js [YYYYMMDD]
node scripts/generate-daily-pages.js [YYYYMMDD]
```

- 日付未指定時は当日分を処理します。
- 生成物は `public/` と `public/daily/YYYYMMDD/` に出力されます。
- 環境固有の cron 設定、実サーバーのパス、デプロイ先は公開ドキュメントに書かず、各環境で管理してください。
- 公開の流れ: バッチ実行環境で静的HTMLを生成して push し、VPS は `git pull` で更新するだけです。VPS では動的なプログラムを動かしていません。作業は `main` で行い、そのまま push して構いません。

## DB と設定

```javascript
// config/config.js（gitignore済み・要手動作成）
module.exports = {
  mysql: {
    host: 'localhost',
    user: 'localvenue',
    password: 'YOUR_PASSWORD',
    database: 'localvenue',
    port: 3306
  },
  htmlRetentionDays: 30
};
```

- スキーマ共有は `data/schema.sql` を使ってください。
- DBダンプや実データの出力はローカル専用とし、`data/dumps/` はコミット対象外です。

## よく使うコマンド

```bash
npm test
npm run serve
node data/data_reset.js
node scripts/daily-yosou-batch.js 20260523
node scripts/daily-result-batch.js 20260523
```

## 公開前チェック

- `git status --short` で DBダンプ、ログ、`.env`、`config/config.js` が含まれていないこと。
- `rg -n "(password|secret|token|api[_-]?key|\.env|data/dumps|実ドメイン|メールアドレス)"` などで公開不可情報が残っていないこと。
- 脆弱性診断メモは `README.md` に公開可能な要約のみを残してください。
