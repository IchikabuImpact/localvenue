# 予想ロジックのシーケンス図

> このファイルは `node scripts/gen-sequence-diagram.js`（`npm run docs:diagram`）でソースコードから自動生成しています。手で編集しないでください。
> 予想のコードを変えたら生成し直してください（`npm test` で古いままだと失敗します）。

スコアの中身（各ファクターの点数・条件）は [PREDICTION_SCORING.md](../PREDICTION_SCORING.md) を見てください。

## 図の読み方

| 記号 | 意味 |
| --- | --- |
| `->>` 実線の矢印 | 呼び出し |
| `-->>` 点線の矢印 | 戻り値（受け取る変数名）・終了・例外 |
| `par` / `and` | 同時に実行（`Promise.all`） |
| `alt` / `else` | 条件分岐（`if`） |
| `opt` | 条件を満たすときだけ・コールバック・`finally` |
| `loop` | 繰り返し（レースごと・馬ごと） |

ソースに書かれた順に並べています。コードを静的に読んだ結果なので、実行時にしか決まらない分岐（どの馬が加点されるか等）は描いていません。

## ① 朝の予想バッチ全体

`cron/yosou.sh` から `daily-yosou-batch.js` を通って、レースごとに出馬表の取り込み（004）と予想（005）を実行するまで。

```mermaid
sequenceDiagram
  autonumber
  actor cron_yosou_sh as cron/yosou.sh
  participant daily_yosou_batch_js as daily-yosou-batch.js
  participant _001_save_monthly_calendar_js as 001-save-monthly-calendar.js
  participant _002_save_race_count_by_date_js as 002-save-race-count-by-date.js
  participant _003_list_race_ids_js as 003-list-race-ids.js
  participant _004_racing_form_to_db_js as 004-racing-form-to-db.js
  participant _005_predict_race_js as 005-predict-race.js
  participant generate_daily_pages_js as generate-daily-pages.js
  participant ops_daily_health_check_js as ops/daily-health-check.js
  participant ops_recover_daily_js as ops/recover-daily.js
  participant cron_autoupdate_sh as cron/autoupdate.sh
  cron_yosou_sh->>daily_yosou_batch_js: node daily-yosou-batch.js
  daily_yosou_batch_js->>_001_save_monthly_calendar_js: runNode([ymd])
  daily_yosou_batch_js->>_002_save_race_count_by_date_js: runNode([ymd])
  daily_yosou_batch_js->>_003_list_race_ids_js: listRaceIds(runCaptureNode, ymd)
  _003_list_race_ids_js-->>daily_yosou_batch_js: raceIds
  alt raceIds.length === 0
    daily_yosou_batch_js-->>cron_yosou_sh: 終了（return）
  end
  loop raceIds ごと（同時に PARALLEL 件まで）
    daily_yosou_batch_js->>_004_racing_form_to_db_js: runNodeWithCode([raceId])
    _004_racing_form_to_db_js-->>daily_yosou_batch_js: formCode
    alt formCode !== 0
      Note over daily_yosou_batch_js: この回は終了して次へ（return）
    end
    daily_yosou_batch_js->>_005_predict_race_js: runNodeWithCode([raceId])
    Note over _005_predict_race_js: 1レースの予想。中身は ② の図
    _005_predict_race_js-->>daily_yosou_batch_js: predCode
    alt predCode === 4
      Note over daily_yosou_batch_js: この回は終了して次へ（return）
    end
    alt predCode !== 0
      Note over daily_yosou_batch_js: この回は終了して次へ（return）
    end
  end
  daily_yosou_batch_js-->>cron_yosou_sh: 終了コード
  cron_yosou_sh->>generate_daily_pages_js: node generate-daily-pages.js
  generate_daily_pages_js-->>cron_yosou_sh: 終了コード
  cron_yosou_sh->>ops_daily_health_check_js: node ops/daily-health-check.js
  ops_daily_health_check_js-->>cron_yosou_sh: 終了コード
  alt daily-health-check.js が失敗したとき
    cron_yosou_sh->>ops_recover_daily_js: node ops/recover-daily.js
    ops_recover_daily_js-->>cron_yosou_sh: 終了コード
  end
  cron_yosou_sh->>cron_autoupdate_sh: bash cron/autoupdate.sh（git push で公開）
```

## ② 1レースの予想

`005-predict-race.js` が `PredictRaceUseCase.execute()` を呼んでから、予想を DB に保存するまで。

```mermaid
sequenceDiagram
  autonumber
  participant _005_predict_race_js as 005-predict-race.js
  participant PredictRaceUseCase as PredictRaceUseCase
  participant MySqlPredictionRepository as MySqlPredictionRepository
  participant MySqlRacingFormRepository as MySqlRacingFormRepository
  participant MySqlRankingRepository as MySqlRankingRepository
  participant scoring as scoring
  participant satellites_improvement_factor as satellites/improvement-factor
  participant satellites_wet_track_factor as satellites/wet-track-factor
  participant satellites_distance_factor as satellites/distance-factor
  participant satellites_class_jump_factor as satellites/class-jump-factor
  participant satellites_last_kick_factor as satellites/last-kick-factor
  participant satellites_pace_factor as satellites/pace-factor
  participant satellites_venue_loader as satellites/venue/loader
  participant horse_pattern_factor as horse-pattern-factor
  _005_predict_race_js->>PredictRaceUseCase: execute({ raceId, year })
  par 同時に実行（Promise.all）
    PredictRaceUseCase->>MySqlPredictionRepository: connect()
  and
    PredictRaceUseCase->>MySqlRacingFormRepository: connect()
  and
    PredictRaceUseCase->>MySqlRankingRepository: connect()
  end
  PredictRaceUseCase->>MySqlPredictionRepository: findRaceInfo(raceId)
  MySqlPredictionRepository-->>PredictRaceUseCase: raceInfo
  alt !this.debug
    PredictRaceUseCase->>PredictRaceUseCase: computeDeadline(raceId, startTimeStr)
    alt deadline && this.now() >= deadline
      PredictRaceUseCase-->>_005_predict_race_js: throw PredictionSkippedError
    end
  end
  par 同時に実行（Promise.all）
    PredictRaceUseCase->>MySqlRacingFormRepository: findByRaceId(raceId)
    MySqlRacingFormRepository-->>PredictRaceUseCase: racingFormRows
  and jockeyRows
    PredictRaceUseCase->>MySqlRankingRepository: findJockeyScores(year)
    MySqlRankingRepository-->>PredictRaceUseCase: jockeyRows
  and trainerRows
    PredictRaceUseCase->>MySqlRankingRepository: findTrainerScores(year)
    MySqlRankingRepository-->>PredictRaceUseCase: trainerRows
  and sireRows
    PredictRaceUseCase->>MySqlRankingRepository: findSireScores(trackCondition)
    MySqlRankingRepository-->>PredictRaceUseCase: sireRows
  and condSireRows
    opt isWet
      PredictRaceUseCase->>MySqlRankingRepository: findSireRawScores(trackCondition)
      MySqlRankingRepository-->>PredictRaceUseCase: condSireRows
    end
  and allSireRows
    opt isWet
      PredictRaceUseCase->>MySqlRankingRepository: findSireRawScores('all')
      MySqlRankingRepository-->>PredictRaceUseCase: allSireRows
    end
  and juvenileSireRows
    opt メソッドがあるときだけ
      PredictRaceUseCase->>MySqlRankingRepository: findJuvenileSireScores(year, 3)
      MySqlRankingRepository-->>PredictRaceUseCase: juvenileSireRows
    end
  and horsePatternRules
    opt メソッドがあるときだけ
      PredictRaceUseCase->>MySqlPredictionRepository: findActiveHorsePatternRules(raceId)
      MySqlPredictionRepository-->>PredictRaceUseCase: horsePatternRules
    end
  end
  alt !racingFormRows.length
    PredictRaceUseCase-->>_005_predict_race_js: throw Error
  end
  PredictRaceUseCase->>scoring: parseRaceClassLevel(raceTitle)
  scoring-->>PredictRaceUseCase: currentClass
  par 同時に実行（Promise.all）
    PredictRaceUseCase->>satellites_improvement_factor: computeImprovementBonuses(racingFormRows, raceId, callback)
    loop racingFormRows の要素ごとにコールバック
      satellites_improvement_factor->>MySqlPredictionRepository: findRecentResultsByHorseName(horseName, beforeRaceId)
    end
    satellites_improvement_factor-->>PredictRaceUseCase: improvementBonuses
  and wetTrack
    PredictRaceUseCase->>satellites_wet_track_factor: computeWetTrackBonuses(racingFormRows, trackCondition, condSireRows, allSireRows)
    satellites_wet_track_factor-->>PredictRaceUseCase: wetTrack
  and distanceFactor
    PredictRaceUseCase->>satellites_distance_factor: computeDistanceBonuses(racingFormRows, distanceM, callback, raceId)
    loop racingFormRows の要素ごとにコールバック
      satellites_distance_factor->>MySqlPredictionRepository: findResultsWithDistanceByHorseName(horseName, beforeRaceId)
    end
    satellites_distance_factor-->>PredictRaceUseCase: distanceFactor
  and classJump
    PredictRaceUseCase->>satellites_class_jump_factor: computeClassJumpBonuses(racingFormRows, currentClass, callback, raceId)
    loop racingFormRows の要素ごとにコールバック
      satellites_class_jump_factor->>MySqlPredictionRepository: findLastRaceTitleByHorseName(horseName, beforeRaceId)
    end
    satellites_class_jump_factor-->>PredictRaceUseCase: classJump
  and lastKick
    PredictRaceUseCase->>satellites_last_kick_factor: computeLastKickBonuses(racingFormRows)
    satellites_last_kick_factor-->>PredictRaceUseCase: lastKick
  and pace
    PredictRaceUseCase->>satellites_pace_factor: computePaceBonuses(racingFormRows)
    satellites_pace_factor-->>PredictRaceUseCase: pace
  end
  PredictRaceUseCase->>satellites_venue_loader: loadVenueSatellites(babaCode, racingFormRows, venueContext)
  Note over satellites_venue_loader: ./<babaCode>/index.js を読み込む。今あるのは 31=高知、32=佐賀。無い会場は何も足さない
  satellites_venue_loader-->>PredictRaceUseCase: venueFactors
  PredictRaceUseCase->>scoring: buildDefaultScoringFactors(this.scoringConfig || undefined)
  PredictRaceUseCase->>horse_pattern_factor: buildHorsePatternScoringFactor(horsePatternRules)
  PredictRaceUseCase->>scoring: calculatePrediction({ raceId, racingFormRows, jockeyRows, trainerRows, … })
  Note over scoring: 中身は ③ の図
  scoring-->>PredictRaceUseCase: memo
  PredictRaceUseCase->>MySqlPredictionRepository: savePrediction({ raceId, modelVersion, memo })
  PredictRaceUseCase-->>_005_predict_race_js: memo
  opt 最後に必ず実行（finally）
    par 同時に実行（Promise.allSettled）
      PredictRaceUseCase->>MySqlPredictionRepository: close()
    and
      PredictRaceUseCase->>MySqlRacingFormRepository: close()
    and
      PredictRaceUseCase->>MySqlRankingRepository: close()
    end
  end
```

## ③ スコア計算

`scoring.js` の `calculatePrediction()` の中。出走馬1頭ずつコアスコアを出し、加点（期間限定・馬別ルール）とサテライトを足して並べ替える。

```mermaid
sequenceDiagram
  autonumber
  participant PredictRaceUseCase as PredictRaceUseCase
  participant scoring as scoring
  PredictRaceUseCase->>scoring: calculatePrediction({ racingFormRows, satellites, scoringFactors, ... })
  scoring->>scoring: buildPrefixMaxScore(jockeyRows, 'jockey_name')
  scoring->>scoring: buildPrefixMaxScore(trainerRows, 'trainer_name')
  scoring->>scoring: buildSireRows(sireRows)
  scoring->>scoring: buildSireRows(juvenileSireRows)
  scoring->>scoring: parseRaceClassLevel(raceTitle)
  scoring->>scoring: trainerFallbackScore(classLevel)
  scoring->>scoring: trainerClassMultiplier(classLevel)
  scoring->>scoring: buildDefaultScoringFactors(scoringConfig)
  scoring->>scoring: isYoungRace(racingFormRows, raceTitle, scoringConfig)
  loop racingFormRows の要素ごと
    scoring->>scoring: findSireScore(normalizedSireRows, row.sire)
    scoring->>scoring: customScore({ horse_number, sex_age })
    opt youngRace
      scoring->>scoring: findSireScore(juvenileSireScores, row.sire)
    end
    Note over scoring: coreScore = 騎手 + 調教師 + 種牡馬 + カスタム + 若駒レース補正
    Note over scoring: scoringFactors（期間限定ボーナス4種と馬別ルール）を1つずつ compute して足す
    scoring->>scoring: applyScoringFactors({ factors, row, coreScore, raceContext })
    Note over scoring: satellites のボーナスを足す（capPct があれば coreScore の%で上限）
    scoring->>scoring: summerBodyWeightMultiplier({ raceId, sexAge, horseWeightDiff })
  end
  Note over scoring: スコアの高い順に並べ、先頭を best（◎）にする
  scoring-->>PredictRaceUseCase: { model, race_id, items, best, weather, trackCondition, … }
```
