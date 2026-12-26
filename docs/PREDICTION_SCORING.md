# 予想スコアリング設計書

最終更新: 2026-12-26

---

## 1. モデル名

`yosou-v1`（`MODEL_VERSION` 定数、`scripts/lib/prediction/scoring.js`）

---

## 2. 処理の流れ

呼び出しの順番はシーケンス図にまとめている → [diagrams/prediction-sequence.md](diagrams/prediction-sequence.md)（ソースから自動生成。`npm run docs:diagram`）

1. `daily-yosou-batch.js` がレースごとに `004-racing-form-to-db.js`（出馬表の取り込み）→ `005-predict-race.js`（予想）を子プロセスで実行する（同時に2レースまで）
2. `005-predict-race.js` は `PredictRaceUseCase.execute()` を呼ぶ
   - `race_info` から天候・馬場状態・開始時刻・距離・レース名を読む（馬場状態が無ければ「良」とみなす）
   - `debug: false` のとき、発走2分前を過ぎていたら予想しない（終了コード4。バッチ側はスキップとして扱う）
   - 出馬表・騎手/調教師/種牡馬のランキング・2歳種牡馬ランキング・馬別ルールを同時に読む
   - サテライトファクター（共通6種＋会場別）を計算する
   - `calculatePrediction()` で全馬のスコアを出し、`prediction` に保存する

---

## 3. スコア構成

計算順序（`calculatePrediction`、出走馬1頭ずつ）:

```
coreScore = 騎手 + 調教師 + 種牡馬 + カスタム + 若駒レース補正
total     = coreScore
          + scoringFactors（期間限定ボーナス4種 + 馬別ルール。coreScore の%で加点、上限なし）
          + サテライト（capPct があれば coreScore の%で上限）
          （total が 0 のときは馬番を足す）
score     = round(total × 夏季馬体重倍率)
```

スコアの高い順に並べ（同点は馬番の若い順）、先頭を `best`（◎）にする。

### コアファクター

| ファクター | ソース | 取得方法 | スコアレンジ |
|-----------|--------|---------|------------|
| 騎手スコア（jockey） | `jockey_ranking`（その年） | 名前の頭3文字で照合（同じ3文字の中で最大値） | 1〜100 |
| 調教師スコア（trainer） | `trainer_ranking`（その年、`score > 0` の行） | 名前の頭3文字で照合 + クラス乗数（4章） | 実質0〜100 |
| 種牡馬スコア（sire） | `sire_ranking` | 名前の前方一致（長い名前から先に照合）。馬場状態別（5章） | 0〜100 |
| カスタム（custom） | 馬番・年齢 | 偶数馬番=馬番値加算、年齢2歳+40/3歳+30/4歳+20 | 0〜60 |
| 若駒レース補正（youngSireBoost / juvenileSireRankingBonus） | `sire_ranking`, `juvenile_sire_ranking`（その年・division=3） | 若駒レースのみ、種牡馬スコアの30% + 2歳種牡馬スコアの15% | 可変 |

若駒レースは「出走馬の6割以上が3歳以下」またはレース名に `2歳` / `3歳` / `新馬` を含むレース。割合は `config/scoring/default.json` の `youngRace` で設定する。

### 期間限定ボーナス（設定ファイル）

`config/scoring/default.json`（`version: summer-2026`）の `summerBonus` で定義し、`startYmd`〜`endYmd` のレースだけ、コアスコアの%を加算する。設定は `scoring.js` の `DEFAULT_SCORING_CONFIG` に上書きマージされ、ファイルが読めない場合や検証に失敗した場合はエラーで停止する（`config.scoringConfigPath` で読み込み先を変更可）。

| ファクター | 条件 |
|-----------|------|
| summerSire | 父が対象血統（良/稍重と重/不良で別リスト） |
| summerBroodmareSire | 母父が対象血統（良/稍重と重/不良で別リスト） |
| summerDamFamily | 母が対象牝系 |
| summerWeightAllowance | 斤量がレース最大より2kg以上軽く、馬体重450kg以下の牝馬または3歳牝馬（3%） |

期間は 2026-07-01〜2026-09-30 のため、2026-12-26 時点では無効（`breakdown` には 0 が入る）。来年も使う場合は期間の更新が必要。

### 馬別ルール（DB）

`horse_win_pattern_rules` のうち、有効（`enabled = 1`）で、会場（`baba_code`）と期間（`active_from_ymd`〜`active_to_ymd`）が合うルールを読み、条件に一致した馬に `bonus_pct`（coreScore の%）を加点する。複数一致したら%を合計する。`breakdown` のキーは `horsePattern`。詳細は [HORSE_PATTERN_RULES.md](HORSE_PATTERN_RULES.md)。2026-12-26 時点で48件（すべて有効）。

### サテライトファクター（プラグイン型）

ファイルは `scripts/lib/prediction/satellites/` に置く。
各ファイルは `{ bonuses: Map<horse_number, score>, capPct? }`（ImprovementFactor だけは Map そのもの）を返す関数を export する。
共通ファクターの ON/OFF は `predict-race-use-case.js` の `satellites` 配列への追加・削除で制御する。

| ファクター | ファイル | ボーナス | capPct | 条件 |
|-----------|---------|---------|--------|------|
| ImprovementFactor | `satellites/improvement-factor.js` | +15 | なし | 直近2走で着順が良くなった（前走 < 前々走） |
| WetTrackFactor    | `satellites/wet-track-factor.js`   | 条件別 sire スコア − all スコアの差分 | 10% | 馬場状態が重または不良のとき、差分がプラスの馬 |
| DistanceFactor    | `satellites/distance-factor.js`    | +20 | 10% | 今走と同距離で1着の実績あり |
| ClassJumpFactor   | `satellites/class-jump-factor.js`  | +20 | 10% | 前走より1段階以上クラス上昇 |
| LastKickFactor    | `satellites/last-kick-factor.js`   | +15 | 10% | 直近2走で上がり3Fが速くなった（`agari_3f_1 < agari_3f_2`） |
| PaceFactor        | `satellites/pace-factor.js`        | 脚質ごとに0〜15（下表） | 10% | 出走馬の脚質構成から推定したペースに応じて優遇脚質を変える |
| kochi_running_style | `satellites/venue/31/running-style-factor.js` | 距離・脚質別 + ペース圧補正 + 不良馬場の逃げ（下表） | 12% | 高知（baba_code=31）のみ |
| saga_running_style  | `satellites/venue/32/running-style-factor.js` | 距離・脚質別（下表） | 10% | 佐賀（baba_code=32）のみ |

過去の成績（ImprovementFactor / DistanceFactor / ClassJumpFactor）は `race_results` から、今のレースより前・失格なしのものを馬名で引く。

会場別サテライトは `satellites/venue/loader.js` が `venue/<baba_code>/index.js` を読み込み、その `computeAll()` の結果を足す。該当ディレクトリが無い会場では何も加算しない（2026-12-26 時点で 31=高知、32=佐賀 の2会場）。

### PaceFactor（ペース想定）

出走全馬の `running_style`（逃げ/先行/差し/追込。過去レースの通過順位比率から推定）を集計し、
「逃げ+先行」の頭数（`frontCount`）でレース展開を3区分に分類する。

| 区分 | 条件 | 想定 | ボーナス（逃げ/先行/差し/追込） |
|------|------|------|------------------------------|
| ハイペース | frontCount ≥ 4 | 前が競り合って垂れやすい | 0 / 0 / +15 / +12 |
| スローペース | frontCount ≤ 1 | 楽な逃げになりやすい | +15 / +10 / 0 / 0 |
| ミドルペース | 上記以外 | 小幅に逃げ・差し寄り | +5 / +5 / +8 / +3 |

会場を問わず全レースで適用（`predict-race-use-case.js` に直接組み込み、会場別ではない）。
会場別の `kochi_running_style` / `saga_running_style` とは独立して加算される。判定したペース（`high` / `middle` / `slow`）は `memo.paceType` に保存する。

### 会場別の脚質ボーナス

**高知（kochi_running_style、上限 coreScore の12%）** — 次の3つを足す。

1. 距離別の基本ボーナス（逃げ/先行/差し/追込）

   | 距離 | 逃げ | 先行 | 差し | 追込 |
   |------|------|------|------|------|
   | 800m | 8 | 8 | 6 | 0 |
   | 1300m | 14 | 14 | 4 | 0 |
   | 1400m | 12 | 10 | 6 | 2 |
   | 1600m | 8 | 8 | 6 | 4 |
   | 上記以外 | 12 | 10 | 4 | 0 |

2. ペース圧補正: 逃げ+先行が3頭以上のとき、上がりを使える差し・追込（直近2走の上がり3Fの速い方が 800/1300m は42.0秒以内、1400/1600m は41.5秒以内）に 差し+10 / 追込+4
3. 不良馬場の逃げ: 馬場が不良で、逃げ馬が1頭以下のとき 逃げ+18 / 先行+6

**佐賀（saga_running_style、上限 coreScore の10%）** — 距離別の基本ボーナスだけ。

| 距離 | 逃げ | 先行 | 差し | 追込 |
|------|------|------|------|------|
| 900m | 10 | 8 | 10 | 0 |
| 1300m | 14 | 12 | 8 | 3 |
| 1400m | 10 | 8 | 12 | 3 |
| 1750m | 8 | 6 | 10 | 4 |
| 上記以外 | 10 | 8 | 8 | 3 |

### SummerBodyWeight の補正

7月から9月のレースだけ（年を問わない。設定ファイルの期間とは独立）、コア+加点+サテライト合計後の最終スコアに倍率補正をかける。

| 条件 | 補正 |
|------|------|
| 牝馬2〜4歳、馬体重 +5kg〜+15kg | 5%ボーナス（×1.05） |
| 牝馬5歳以上、馬体重 +5kg〜+7kg | 5%ボーナス（×1.05） |
| 牝馬、馬体重 -7kg以下 | 5%割引（×0.95） |
| 牡馬、馬体重 -10kg以下 | 5%割引（×0.95） |
| 上記以外、または7〜9月以外 | 補正なし（×1.0） |

2〜4歳牝馬は成長分を考慮して増加許容幅を広めに取り、5歳以上牝馬は太め残りを避けるため狭めに評価する。

---

## 4. 調教師スコアの補正ロジック

```
tRaw = (JBIS登録あり) ? trainer_ranking.score : trainerFallback
tScore = Math.round(tRaw × trainerClassMultiplier)
```

`trainer_ranking` は `scripts/fetch-trainer-ranking.js` で JBIS のリーディングトレーナー（地方）の CSV から作る（手動実行。cron には入っていない）。

- 全調教師（約560人）の所属（`affiliation`）・出走回数・勝利数・勝率・複勝率・収得賞金を保存する
- 予想に使う `score` は、地方の調教師を収得賞金の順に並べた上位100人だけに付ける（1位=100 … 100位=1）。それより下と中央の調教師は `score = 0`
- 予想側（`findTrainerScores`）は `score > 0` の行だけを読む。`score = 0` の調教師は「JBIS登録なし」と同じ扱いでフォールバックになる
- CSV は URL の並び順の指定に関係なく勝利数の順で返るので、スクリプトの中で賞金順に並べ直している
- 2026-11-07 に列を追加したとき、`score` は追加前の値（旧方式で取得した102人分）に戻した。2026-12-26 時点でもスコアが付いているのはこの102人で、取得スクリプトはまだ再実行していない。次に実行すると、上記の方式でスコアが入れ替わる

**クラスレベル（レース名から判定、`parseRaceClassLevel`）：**

| レベル | 条件 | 乗数 | フォールバック |
|--------|------|------|-------------|
| 5（重賞） | 重賞/グランプリ/ダービー/オークス/GI/Jpn1等 | 1.0 | 40 |
| 4（A/B1） | A1〜A4/B1 | 1.0 | 20 |
| 3（B2/B3） | B2/B3 | 0.8 | 10 |
| 2（C1/C2） | C1/C2 | 0.6 | 10 |
| 1（C3/新馬） | C3/C4/新馬/未格付/2歳/3歳新 | 0.4 | **20**（試験運用中、通常10） |
| null（不明） | 解析できない場合 | 0.7 | 10 |

> **試験運用（判断待ち）**: 2026-08-23 から1週間の予定で、Lv1（C3/C4/新馬）だけ無名調教師（JBIS未登録）のフォールバックスコアを10→20に引き上げた。同クラス帯は無名調教師の馬が大穴を出す傾向が観測されたため、ペナルティを緩めて穴馬を拾いやすくする狙い。2026-12-26 時点でも20のまま。`scripts/lib/prediction/scoring.js` の `trainerFallbackScore()` を参照。的中率・ROIを見て本採用か10に戻すか判断する。

### 既知の問題（2026-12-26 時点、未修正）

- **クラス判定の誤爆**: `parseRaceClassLevel()` の `/A[1-4]?/` は数字なしの `A` にも一致する。`JRA交流 C2` のように英字 `A` を含むレース名は Lv4 と判定される。ClassJumpFactor も同じ関数を使うため、前走・今走のクラス比較にも影響する。
- **`scoring.js` のコメントが実装と不一致**: `trainerFallbackScore()` のコメントは Lv5→60 / Lv4→40 / Lv3→20 と書いているが、実際の値は上の表のとおり（「1段階下」の値を引くため）。コメントの意図が正しい場合は実装側の不具合になるため、確認が必要。

---

## 5. 種牡馬スコアの取得ロジック

```sql
-- trackCondition（例: '重'）が指定された場合
SELECT sire_name,
  COALESCE(
    MAX(CASE WHEN track_condition = '重' THEN score END),
    MAX(CASE WHEN track_condition = 'all' THEN score END),
    MAX(score)
  ) AS score
FROM sire_ranking GROUP BY sire_name
```

`sire_ranking` の `track_condition` は `all` / `良` / `稍重` / `重` / `不良` の5種。
距離別（`distance_m`）データもあるが、現在は全距離のMAXをGROUP BYで取得している。

WetTrackFactor 用には、別に「指定した馬場状態だけ」と「all だけ」のスコアを読む（`findSireRawScores`、フォールバックなし）。重・不良以外のレースでは読まない。

---

## 6. prediction.memo の JSON 構造

```json
{
  "model": "yosou-v1",
  "race_id": "202612191132",
  "items": [
    {
      "horse_number": 2,
      "horse_name": "（馬名）",
      "score": 287,
      "breakdown": {
        "jockey": 94,
        "trainer": 43,
        "trainerJbis": 43,
        "trainerMultiplier": 1,
        "sire": 95,
        "custom": 2,
        "youngRace": false,
        "youngSireBoost": 0,
        "juvenileSireRank": 0,
        "juvenileSireRankingBonus": 0,
        "summerSire": 0,
        "summerBroodmareSire": 0,
        "summerDamFamily": 0,
        "summerWeightAllowance": 0,
        "horsePattern": 0,
        "improvement": 0,
        "wettrack": 0,
        "distance": 0,
        "classjump": 20,
        "lastkick": 15,
        "pace": 10,
        "saga_running_style": 8,
        "bodyweightMultiplier": 1,
        "bodyweightAdjustment": 0,
        "horseWeightDiff": null
      }
    }
  ],
  "best": { "horse_number": 2, "horse_name": "...", "score": 287, "breakdown": {...} },
  "weather": "晴",
  "trackCondition": "良",
  "raceClass": 2,
  "paceType": "slow",
  "generatedAt": "2026-12-19T00:03:55.000Z"
}
```

- `items` はスコア降順。`best = items[0]`
- `breakdown` のキーはファクターの追加に合わせて増えるため、古いレコードには無いキーがある（例: 2026-05-23以前は `trainerJbis` / `trainerMultiplier` / `improvement` なし）
- 会場別サテライトのキー（`kochi_running_style` / `saga_running_style`）は、その会場のレースだけに入る。`horsePattern` は全レースに入る（一致しなければ 0）
- 旧レコードに `trainer: 4294967287` が存在する場合は `>>> 0` バグ由来（表示上の問題のみ、運用に影響なし）

---

## 7. 現在のデータ規模（2026-12-26 時点）

| テーブル | 件数 | 補足 |
|---------|------|------|
| prediction | 8,509 | 2026-05-23〜運用中 |
| race_results | 87,546 | 約8,400レース分（ImprovementFactor などの過去データ） |
| racing_form | 83,137 | 出馬表 |
| race_info | 8,245 | 馬場状態・距離・レース名 |
| jockey_ranking | 113 | 2026年分 |
| trainer_ranking | 560 | 2026年分。予想に使う（`score > 0`）のは102人 |
| sire_ranking | 9,026 | 距離別×馬場状態別（all/良/稍重/重/不良） |
| juvenile_sire_ranking | 122 | 2026年・division=3 |
| horse_win_pattern_rules | 48 | すべて有効 |

---

## 8. 今後のサテライトファクター候補

| 優先度 | ファクター | 必要データ | 状態 |
|--------|-----------|-----------|------|
| ① | ImprovementFactor（着順上昇度） | race_results | **実装済み** |
| ② | WetTrackFactor（重・不良専用サイアー） | sire_ranking（track_condition別） | **実装済み** |
| ③ | VenueFactor（会場別補正） | prediction_roi / racing_form | 高知・佐賀の脚質ボーナスは**実装済み**。他会場は未実装 |
| ④ | DistanceFactor（距離適性） | race_results | **実装済み** |
| ⑤ | ClassJumpFactor（クラス上昇） | race_info | **実装済み** |
| ⑥ | LastKickFactor（上3F末脚トレンド） | racing_form（agari_3f_1/2） | **実装済み** |
| ⑦ | PaceFactor（ペース想定） | racing_form（running_style） | **実装済み** |

---

## 9. サテライトファクターの追加手順

**全会場に効かせる場合**

1. `scripts/lib/prediction/satellites/xxx-factor.js` を作成
   - export: `function computeXxxBonuses(racingFormRows, ...) => { bonuses: Map<horse_number, bonus>, capPct }`（DB を読むなら async にして、読む関数を引数でもらう）
2. `predict-race-use-case.js` で計算して `satellites` 配列に追加
   ```js
   const xxx = await computeXxxBonuses(racingFormRows, ...);
   const satellites = [
     // ...
     { name: 'xxx', bonuses: xxx.bonuses, capPct: xxx.capPct },
   ];
   ```
3. `scoring.js` の変更は不要（`satellites` パラメータで自動展開される）
4. `npm run docs:diagram` でシーケンス図を生成し直す

**特定の会場だけに効かせる場合**

1. `scripts/lib/prediction/satellites/venue/<baba_code>/` に `index.js`（`computeAll(racingFormRows, context)` を export）とファクターのファイルを置く
2. ファクターは `{ name, bonuses, capPct }` を返す。`predict-race-use-case.js` の変更は不要（loader が自動で読み込む）
3. `npm run docs:diagram` でシーケンス図を生成し直す（会場の一覧が更新される）
