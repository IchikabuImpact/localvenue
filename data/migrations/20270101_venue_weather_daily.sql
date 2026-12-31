-- 会場ごと・日ごとの気温と降水量（気象庁「過去の気象データ」の、会場に近い観測所の日別値）。
-- 取得は scripts/fetch-venue-weather.js。
CREATE TABLE IF NOT EXISTS `venue_weather_daily` (
  `venue_code` tinyint unsigned NOT NULL COMMENT 'venue_master.baba_code',
  `obs_date` date NOT NULL,
  `station_name` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '気象庁の観測所名',
  `temp_avg` decimal(4,1) DEFAULT NULL COMMENT '日平均気温（℃）',
  `temp_max` decimal(4,1) DEFAULT NULL COMMENT '日最高気温（℃）',
  `temp_min` decimal(4,1) DEFAULT NULL COMMENT '日最低気温（℃）',
  `precipitation_mm` decimal(5,1) DEFAULT NULL COMMENT '日降水量（mm）',
  `fetched_at` datetime NOT NULL,
  PRIMARY KEY (`venue_code`,`obs_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='会場ごとの日別気温（気象庁の観測所の値）';
