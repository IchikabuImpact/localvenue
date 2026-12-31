-- analysis_runner に開催日の気温・降水量（venue_weather_daily から）を足す
ALTER TABLE `analysis_runner`
  ADD COLUMN `temp_avg` decimal(4,1) DEFAULT NULL COMMENT '開催日の日平均気温（venue_weather_daily）' AFTER `weather`,
  ADD COLUMN `temp_max` decimal(4,1) DEFAULT NULL AFTER `temp_avg`,
  ADD COLUMN `temp_min` decimal(4,1) DEFAULT NULL AFTER `temp_max`,
  ADD COLUMN `precipitation_mm` decimal(5,1) DEFAULT NULL COMMENT '開催日の日降水量' AFTER `temp_min`,
  ADD COLUMN `temp_band` varchar(16) GENERATED ALWAYS AS (IF(`temp_avg` IS NULL, NULL, CONCAT(LPAD(FLOOR(`temp_avg` / 5) * 5, 3, ' '), '〜', FLOOR(`temp_avg` / 5) * 5 + 5, '℃'))) VIRTUAL COMMENT '日平均気温の帯（5℃刻み）' AFTER `precipitation_mm`;
