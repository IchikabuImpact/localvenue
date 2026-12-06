-- 競走中止（取止）になったレースを記録するテーブル。
-- 結果バッチ（101-save-result-db.js）が中止を見つけると、ここに記録して
-- そのレースの race_results / race_payouts / prediction_eval / prediction_roi を消す。
-- 何度流してもよい。
CREATE TABLE IF NOT EXISTS `race_cancellations` (
  `race_id` bigint NOT NULL,
  `reason` varchar(16) NOT NULL DEFAULT '取止' COMMENT '中止の理由（結果ページの表記。例: 取止）',
  `detected_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '結果バッチが中止を見つけた日時',
  PRIMARY KEY (`race_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='競走中止（取止）になったレース。結果・評価・回収率の対象外';
