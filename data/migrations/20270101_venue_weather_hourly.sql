-- 会場ごと・1時間ごとの気温・湿度・降水量（気象庁「過去の気象データ」の時別値。開催のあった日だけ）。
-- 取得は scripts/fetch-venue-weather.js --hourly。hour は 1〜24（24 は翌0時）。
CREATE TABLE IF NOT EXISTS `venue_weather_hourly` (
  `venue_code` tinyint unsigned NOT NULL COMMENT 'venue_master.baba_code',
  `obs_date` date NOT NULL,
  `hour` tinyint unsigned NOT NULL COMMENT '1〜24（その時刻の値。降水量は前の1時間）',
  `station_name` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `temp` decimal(4,1) DEFAULT NULL COMMENT '気温（℃）',
  `humidity` tinyint unsigned DEFAULT NULL COMMENT '湿度（％）',
  `precipitation_mm` decimal(5,1) DEFAULT NULL COMMENT '前1時間の降水量（mm）',
  `fetched_at` datetime NOT NULL,
  PRIMARY KEY (`venue_code`,`obs_date`,`hour`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='会場ごとの時別気温（気象庁の観測所の値、開催日のみ）';

ALTER TABLE `analysis_runner`
  ADD COLUMN `post_time` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '発走時刻' AFTER `race_no`,
  ADD COLUMN `temp_at_post` decimal(4,1) DEFAULT NULL COMMENT '発走時刻の気温（前後の正時の値から計算）' AFTER `precipitation_mm`,
  ADD COLUMN `humidity_at_post` tinyint unsigned DEFAULT NULL COMMENT '発走時刻の湿度' AFTER `temp_at_post`;
