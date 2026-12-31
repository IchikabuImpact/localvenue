-- MySQL dump 10.13  Distrib 8.0.44, for Linux (x86_64)
--
-- Host: localhost    Database: localkeiba
-- ------------------------------------------------------
-- Server version	8.0.44-0ubuntu0.24.04.1

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `analysis_runner`
--

DROP TABLE IF EXISTS `analysis_runner`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `analysis_runner` (
  `race_id` bigint NOT NULL,
  `horse_number` int NOT NULL,
  `race_date` date NOT NULL,
  `venue_code` tinyint unsigned NOT NULL,
  `venue` varchar(16) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `race_no` tinyint unsigned NOT NULL,
  `post_time` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '発走時刻',
  `race_title` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `race_class` varchar(16) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'C1/C2/C3/A・B/2歳/2歳新馬/3歳/重賞OP/他',
  `distance_m` int DEFAULT NULL,
  `track_condition` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `weather` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `temp_avg` decimal(4,1) DEFAULT NULL COMMENT '開催日の日平均気温（venue_weather_daily）',
  `temp_max` decimal(4,1) DEFAULT NULL,
  `temp_min` decimal(4,1) DEFAULT NULL,
  `precipitation_mm` decimal(5,1) DEFAULT NULL COMMENT '開催日の日降水量',
  `temp_at_post` decimal(4,1) DEFAULT NULL COMMENT '発走時刻の気温（前後の正時の値から計算）',
  `humidity_at_post` tinyint unsigned DEFAULT NULL COMMENT '発走時刻の湿度',
  `temp_band` varchar(16) COLLATE utf8mb4_unicode_ci GENERATED ALWAYS AS (if((`temp_avg` is null),NULL,concat(lpad((floor((`temp_avg` / 5)) * 5),3,_utf8mb4' '),_utf8mb4'〜',((floor((`temp_avg` / 5)) * 5) + 5),_utf8mb4'℃'))) VIRTUAL COMMENT '日平均気温の帯（5℃刻み）',
  `heads` tinyint unsigned NOT NULL COMMENT '完走頭数',
  `frame_number` int NOT NULL,
  `horse_name` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `dam` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `sire` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `broodmare_sire` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `sire_sire` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '父の父（祖父）',
  `sire_line` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '父の小系統（父と祖父までで判定）',
  `sire_line_major` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '父の大系統',
  `bms_sire` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '母父の父',
  `bms_line` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '母父の小系統',
  `bms_line_major` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '母父の大系統',
  `sex` varchar(2) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `age` tinyint unsigned DEFAULT NULL,
  `trainer_name` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `jockey_name` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '実際に乗った騎手（所属・見習い印つき）',
  `jockey` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属・見習い印を外した騎手名',
  `jockey_affiliation` varchar(16) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `jockey_away` tinyint(1) NOT NULL DEFAULT '0' COMMENT '騎手の所属が開催場と違う',
  `apprentice` tinyint(1) NOT NULL DEFAULT '0',
  `running_style` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `carried_weight` decimal(4,1) DEFAULT NULL,
  `horse_weight` int DEFAULT NULL,
  `horse_weight_diff` int DEFAULT NULL,
  `finish_position` int NOT NULL,
  `win` tinyint(1) NOT NULL,
  `top3` tinyint(1) NOT NULL,
  `win_payout` int NOT NULL DEFAULT '0' COMMENT '単勝払戻（100円あたり、負けは0）',
  `place_payout` int NOT NULL DEFAULT '0' COMMENT '複勝払戻（100円あたり、圏外は0）',
  `win_popularity` int DEFAULT NULL COMMENT '勝ち馬だけ入る',
  `prev_race_id` bigint DEFAULT NULL,
  `prev_finish_position` int DEFAULT NULL,
  `prev_venue_code` tinyint unsigned DEFAULT NULL,
  `prev_distance_m` int DEFAULT NULL,
  `days_since_prev` int DEFAULT NULL,
  `win_streak_before` int NOT NULL DEFAULT '0' COMMENT 'このレースの前までの連勝数',
  PRIMARY KEY (`race_id`,`horse_number`),
  KEY `idx_ar_venue_date` (`venue_code`,`race_date`),
  KEY `idx_ar_sire` (`sire`),
  KEY `idx_ar_bms` (`broodmare_sire`),
  KEY `idx_ar_sire_line` (`sire_line`),
  KEY `idx_ar_bms_line` (`bms_line`),
  KEY `idx_ar_trainer` (`trainer_name`),
  KEY `idx_ar_jockey` (`jockey`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='分析用の派生テーブル。scripts/build-analysis-runner.js で作り直す';
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `baba`
--

DROP TABLE IF EXISTS `baba`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `baba` (
  `baba_code` tinyint NOT NULL DEFAULT '0',
  `baba_name` text COLLATE utf8mb3_unicode_ci,
  `rakuten_baba_code` char(4) COLLATE utf8mb3_unicode_ci DEFAULT NULL COMMENT '楽天競馬のトラック4桁（例：盛岡=1006、金沢=2218、高知=3129）'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `calendar`
--

DROP TABLE IF EXISTS `calendar`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `calendar` (
  `race_date` date NOT NULL,
  `venucode` int NOT NULL,
  `venue` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`race_date`,`venucode`),
  KEY `idx_calendar_race_date` (`race_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `jockey_ranking`
--

DROP TABLE IF EXISTS `jockey_ranking`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `jockey_ranking` (
  `year` int NOT NULL,
  `jockey_name` varchar(255) NOT NULL,
  `score` int NOT NULL,
  PRIMARY KEY (`year`,`jockey_name`),
  KEY `idx_year` (`year`),
  KEY `idx_score` (`score`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `juvenile_sire_ranking`
--

DROP TABLE IF EXISTS `juvenile_sire_ranking`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `juvenile_sire_ranking` (
  `year` int NOT NULL,
  `division` tinyint NOT NULL DEFAULT '3',
  `sire_id` bigint NOT NULL,
  `sire_name` varchar(255) NOT NULL,
  `score` int NOT NULL,
  PRIMARY KEY (`year`,`division`,`sire_id`),
  KEY `idx_juvenile_sire_ranking_name` (`year`,`division`,`sire_name`),
  KEY `idx_juvenile_sire_ranking_score` (`year`,`division`,`score`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `prediction`
--

DROP TABLE IF EXISTS `prediction`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `prediction` (
  `prediction_id` bigint NOT NULL AUTO_INCREMENT,
  `race_id` bigint NOT NULL,
  `model_version` varchar(32) DEFAULT NULL,
  `memo` json NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`prediction_id`),
  UNIQUE KEY `uq_prediction_race_model` (`race_id`,`model_version`),
  KEY `idx_prediction_race` (`race_id`)
) ENGINE=InnoDB AUTO_INCREMENT=71 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `horse_win_pattern_rules`
-- 1頭ごとの勝ちパターンを予想加点ルールとして管理する
--

DROP TABLE IF EXISTS `horse_win_pattern_rules`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `horse_win_pattern_rules` (
  `rule_id` bigint NOT NULL AUTO_INCREMENT,
  `rule_code` varchar(64) NOT NULL,
  `rule_name` varchar(128) NOT NULL,
  `horse_name` varchar(64) NOT NULL,
  `pattern_type` varchar(32) DEFAULT NULL COMMENT '例: TYPE S',
  `baba_code` tinyint DEFAULT NULL COMMENT 'NAR競馬場コード。高知=31',
  `min_frame_number` tinyint DEFAULT NULL,
  `max_frame_number` tinyint DEFAULT NULL,
  `target_running_styles` json DEFAULT NULL COMMENT '例: ["逃げ","先行"]',
  `target_track_conditions` json DEFAULT NULL COMMENT '対象馬場状態。例: ["良","稍重"]',
  `max_escape_count_excluding_self` tinyint DEFAULT NULL COMMENT '自馬以外の逃げ馬上限',
  `max_front_runner_count` tinyint DEFAULT NULL COMMENT '逃げ+先行の頭数上限',
  `min_horse_weight` smallint DEFAULT NULL COMMENT '対象馬体重の下限(kg)',
  `max_horse_weight` smallint DEFAULT NULL COMMENT '対象馬体重の上限(kg)',
  `bonus_pct` decimal(5,2) NOT NULL DEFAULT '0.00',
  `enabled` tinyint(1) NOT NULL DEFAULT '1',
  `active_from_ymd` char(8) DEFAULT NULL,
  `active_to_ymd` char(8) DEFAULT NULL,
  `notes` varchar(255) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`rule_id`),
  UNIQUE KEY `uq_horse_win_pattern_rule_code` (`rule_code`),
  KEY `idx_horse_win_pattern_lookup` (`enabled`,`baba_code`,`horse_name`),
  KEY `idx_horse_win_pattern_active` (`enabled`,`active_from_ymd`,`active_to_ymd`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='1頭ごとの勝ちパターン加点ルール';
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `prediction_eval`
--

DROP TABLE IF EXISTS `prediction_eval`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `prediction_eval` (
  `race_id` char(12) NOT NULL,
  `model_version` varchar(64) NOT NULL,
  `predicted_horse_number` tinyint DEFAULT NULL,
  `win_hit` tinyint(1) NOT NULL DEFAULT '0',
  `win_payout` int DEFAULT NULL,
  `place_hit` tinyint(1) NOT NULL DEFAULT '0',
  `place_payout` int DEFAULT NULL,
  `quinella_hit` tinyint(1) NOT NULL DEFAULT '0',
  `quinella_payout` int DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`race_id`,`model_version`),
  KEY `idx_prediction_eval_model` (`model_version`,`race_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `prediction_roi`
--

DROP TABLE IF EXISTS `prediction_roi`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `prediction_roi` (
  `race_id` char(12) NOT NULL,
  `model_version` varchar(64) NOT NULL,
  `strategy` varchar(32) NOT NULL,
  `stake` int NOT NULL,
  `returned` int NOT NULL,
  `roi_pct` decimal(8,4) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`race_id`,`model_version`,`strategy`),
  KEY `idx_prediction_roi_model` (`model_version`,`race_id`,`strategy`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `prediction_roi_daily`
--

DROP TABLE IF EXISTS `prediction_roi_daily`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `prediction_roi_daily` (
  `ymd` date NOT NULL,
  `model_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `strategy` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `races` int NOT NULL,
  `invest_yen` int NOT NULL,
  `return_yen` int NOT NULL,
  `roi_percent` decimal(7,2) NOT NULL,
  PRIMARY KEY (`ymd`,`model_version`,`strategy`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `prediction_roi_summary`
--

DROP TABLE IF EXISTS `prediction_roi_summary`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `prediction_roi_summary` (
  `summary_ymd` date NOT NULL,
  `period_days` int NOT NULL,
  `model_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `strategy` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `races` int NOT NULL,
  `invest_yen` int NOT NULL,
  `return_yen` int NOT NULL,
  `roi_percent` decimal(7,2) NOT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`summary_ymd`,`period_days`,`model_version`,`strategy`),
  KEY `idx_prediction_roi_summary_latest` (`period_days`,`summary_ymd`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `race_cnt`
--

DROP TABLE IF EXISTS `race_cnt`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `race_cnt` (
  `id` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `cnt` int NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `race_count_by_date`
--

DROP TABLE IF EXISTS `race_count_by_date`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `race_count_by_date` (
  `ymd` char(8) NOT NULL,
  `venue_code` varchar(4) NOT NULL,
  `total_races` int NOT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`ymd`,`venue_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `race_cancellations`
--

DROP TABLE IF EXISTS `race_cancellations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `race_cancellations` (
  `race_id` bigint NOT NULL,
  `reason` varchar(16) NOT NULL DEFAULT '取止' COMMENT '中止の理由（結果ページの表記。例: 取止）',
  `detected_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '結果バッチが中止を見つけた日時',
  PRIMARY KEY (`race_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='競走中止（取止）になったレース。結果・評価・回収率の対象外';
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `race_payouts`
--

DROP TABLE IF EXISTS `race_payouts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `race_payouts` (
  `race_id` bigint NOT NULL,
  `bet_type` enum('WIN','PLACE','QUINELLA') NOT NULL,
  `horse_number` int NOT NULL,
  `payout` int DEFAULT NULL,
  `popularity` int DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`race_id`,`bet_type`,`horse_number`),
  KEY `idx_race_payouts_race` (`race_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `race_results`
--

DROP TABLE IF EXISTS `race_results`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `race_results` (
  `race_result_id` bigint NOT NULL AUTO_INCREMENT,
  `race_id` bigint NOT NULL,
  `frame_number` int NOT NULL,
  `horse_number` int NOT NULL,
  `horse_name` varchar(64) NOT NULL,
  `official_finish_position` int NOT NULL,
  `dead_heat_group` int DEFAULT NULL,
  `dead_heat_order_in_group` int DEFAULT NULL,
  `finish_time` varchar(16) DEFAULT NULL,
  `margin` varchar(16) DEFAULT NULL,
  `jockey_name` varchar(64) DEFAULT NULL,
  `odds_final` decimal(8,2) DEFAULT NULL,
  `prize` int DEFAULT NULL,
  `disqualified` tinyint(1) NOT NULL DEFAULT '0',
  `notes` varchar(255) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`race_result_id`),
  UNIQUE KEY `uq_race_results` (`race_id`,`horse_number`),
  KEY `idx_race_results_race` (`race_id`),
  KEY `idx_race_results_jockey` (`jockey_name`)
) ENGINE=InnoDB AUTO_INCREMENT=222 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `racing_form`
--

DROP TABLE IF EXISTS `racing_form`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `racing_form` (
  `race_id` bigint NOT NULL,
  `frame_number` int NOT NULL,
  `horse_number` int NOT NULL,
  `horse_name` varchar(64) NOT NULL,
  `sex_age` varchar(8) DEFAULT NULL,
  `hair` varchar(8) DEFAULT NULL,
  `birthyear` tinyint unsigned DEFAULT NULL,
  `birthymonth` tinyint unsigned DEFAULT NULL,
  `sire` varchar(64) DEFAULT NULL,
  `dam` varchar(64) DEFAULT NULL,
  `broodmare_sire` varchar(64) DEFAULT NULL,
  `carried_weight` decimal(4,1) DEFAULT NULL,
  `jockey_name` varchar(64) DEFAULT NULL,
  `affiliation` varchar(16) DEFAULT NULL,
  `trainer_name` varchar(64) DEFAULT NULL,
  `owner` varchar(64) DEFAULT NULL,
  `breeder` varchar(64) DEFAULT NULL,
  `odds_morning` decimal(8,2) DEFAULT NULL,
  `horse_weight` int DEFAULT NULL,
  `horse_weight_diff` int DEFAULT NULL,
  `running_style` varchar(8) DEFAULT NULL,
  `agari_3f_1` decimal(4,1) DEFAULT NULL,
  `agari_3f_2` decimal(4,1) DEFAULT NULL,
  `draw_number` int DEFAULT NULL,
  `remarks` varchar(255) DEFAULT NULL,
  `raw_json` json DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`race_id`,`horse_number`),
  KEY `idx_racing_form_race` (`race_id`),
  KEY `idx_racing_form_jockey` (`jockey_name`),
  KEY `idx_racing_form_trainer` (`trainer_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sire_ranking`
--

DROP TABLE IF EXISTS `sire_ranking`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sire_ranking` (
  `distance_m` int NOT NULL,
  `sire_id` bigint NOT NULL,
  `sire_name` varchar(255) NOT NULL,
  `score` int NOT NULL,
  `track_condition` varchar(10) NOT NULL DEFAULT 'all',
  PRIMARY KEY (`distance_m`,`sire_id`,`track_condition`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sire_master`
-- 種牡馬マスター（1頭1行）。主キーは JBIS の馬ID（10桁、例 0001155349 = キタサンブラック）。
-- sire_name は JBIS の表記（国名付き、例 ヘニーヒューズ(USA)）、sire_name_en は JBIS の英語名。
-- form_name は出馬表の表記（父 racing_form.sire と母父 racing_form.broodmare_sire で共通）。
-- BMS（母の父）も種牡馬なので同じ表に入る。
-- 生年月日・父・母は JBIS の基本情報ページ（/horse/<jbis_id>/）から取る。
-- 行の作られ方（match_method）:
--   ranking = 種牡馬ランキング取得時に ID と名前だけで作った / search = JBIS 馬名検索で見つけた / manual = 手で直した（上書きしない）
-- 年ごとの成績は sire_aei_yearly。「今の勢い」はそこから計算し、このテーブルには持たない。
--

DROP TABLE IF EXISTS `sire_master`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sire_master` (
  `jbis_id` char(10) NOT NULL,
  `sire_name` varchar(255) NOT NULL,
  `sire_name_en` varchar(255) DEFAULT NULL,
  `form_name` varchar(64) DEFAULT NULL,
  `birth_date` date DEFAULT NULL,
  `father_name` varchar(255) DEFAULT NULL,
  `father_jbis_id` char(10) DEFAULT NULL,
  `mother_name` varchar(255) DEFAULT NULL,
  `mother_jbis_id` char(10) DEFAULT NULL,
  `match_method` varchar(16) NOT NULL,
  `profile_fetched_at` datetime DEFAULT NULL,
  `aei_fetched_at` datetime DEFAULT NULL,
  `bms_aei_fetched_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`jbis_id`),
  UNIQUE KEY `uq_sire_master_form_name` (`form_name`),
  KEY `idx_sire_master_father` (`father_jbis_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sire_aei_yearly`
-- JBIS の「年代別」の年ごとの順位と AEI。jbis_id は sire_master と同じ。
-- role: sire = 種牡馬成績（/horse/<jbis_id>/sire/record/）、bms = BMS成績（/horse/<jbis_id>/sire/bms/）
-- division: total=サラ総合 / central_total=中央総合 / central_flat=中央平地 / local_flat=地方平地 / central_turf=中央芝 / central_dirt=中央ダート（BMSは芝・ダートなし）
-- その年の値は年の途中でも更新される（取り直すと上書き）
--

DROP TABLE IF EXISTS `sire_aei_yearly`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sire_aei_yearly` (
  `jbis_id` char(10) NOT NULL,
  `role` varchar(8) NOT NULL DEFAULT 'sire',
  `year` int NOT NULL,
  `division` varchar(16) NOT NULL,
  `rank_position` int DEFAULT NULL,
  `aei` decimal(6,2) NOT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`jbis_id`,`role`,`year`,`division`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `horse_master`
-- 競走馬マスター（1頭1行）。主キーは JBIS の馬ID（10桁）。
-- 出馬表（racing_form）とは 馬名＋母名（form_name, form_dam_name）でつなぐ。horse_name / dam_name などは JBIS の表記。
-- 作るのは scripts/fetch-horse-master.js（JBIS 馬名検索の結果の1行から。基本情報ページは取らない）。
-- match_method: search_dam = 生年＋母で決めた / search_sire = 母の表記が違い、生年＋父で決めた / manual = 手で直した（上書きしない）
--

DROP TABLE IF EXISTS `horse_master`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `horse_master` (
  `jbis_id` char(10) NOT NULL,
  `horse_name` varchar(64) NOT NULL,
  `form_name` varchar(64) NOT NULL,
  `form_dam_name` varchar(64) NOT NULL,
  `birth_year` smallint DEFAULT NULL,
  `sex` varchar(4) DEFAULT NULL,
  `sire_name` varchar(255) DEFAULT NULL,
  `dam_name` varchar(255) DEFAULT NULL,
  `trainer_name` varchar(64) DEFAULT NULL,
  `match_method` varchar(16) NOT NULL,
  `fetched_at` datetime NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`jbis_id`),
  UNIQUE KEY `uq_horse_master_form` (`form_name`,`form_dam_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `horse_master_miss`
-- JBIS で1頭に決まらなかった馬。毎回検索し直さないように残し、retry 日数が過ぎたら探し直す。
-- reason: not_found = 該当なし / ambiguous = 複数いて決められない / duplicate_id = 別の表記で同じIDが登録済み
--

DROP TABLE IF EXISTS `horse_master_miss`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `horse_master_miss` (
  `form_name` varchar(64) NOT NULL,
  `form_dam_name` varchar(64) NOT NULL,
  `reason` varchar(16) NOT NULL,
  `candidates` int NOT NULL DEFAULT 0,
  `attempts` int NOT NULL DEFAULT 1,
  `searched_at` datetime NOT NULL,
  PRIMARY KEY (`form_name`,`form_dam_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `trainer_ranking`
--

DROP TABLE IF EXISTS `trainer_ranking`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `trainer_ranking` (
  `year` int NOT NULL,
  `trainer_name` varchar(255) NOT NULL,
  `affiliation` varchar(16) DEFAULT NULL,
  `score` int NOT NULL,
  `rank_position` int DEFAULT NULL,
  `starts` int DEFAULT NULL,
  `wins` int DEFAULT NULL,
  `win_rate` decimal(4,2) DEFAULT NULL,
  `place_rate` decimal(4,2) DEFAULT NULL,
  `prize_man` decimal(10,1) DEFAULT NULL,
  PRIMARY KEY (`year`,`trainer_name`),
  KEY `idx_trainer_ranking_year` (`year`),
  KEY `idx_trainer_ranking_score` (`score`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `trainer_master`
-- 調教師マスター（1人1行）。JBIS のリーディングトレーナーCSVから作る。
-- affiliation は JBIS の表記（大井の調教師は「小林」）、course は所属競馬場（小林→大井、西脇→園田）
--

DROP TABLE IF EXISTS `trainer_master`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `trainer_master` (
  `trainer_id` int NOT NULL AUTO_INCREMENT,
  `full_name` varchar(64) NOT NULL,
  `affiliation` varchar(16) NOT NULL,
  `course` varchar(16) DEFAULT NULL,
  `source` varchar(32) NOT NULL DEFAULT 'jbis_csv',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`trainer_id`),
  UNIQUE KEY `uq_trainer_master_name_aff` (`full_name`,`affiliation`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `trainer_alias`
-- 出馬表の調教師略称（racing_form.trainer_name）と trainer_master の対応。
-- 同じ略称が別の競馬場の別人を指すことがあるので、(short_name, course) で引く
-- match_method: exact / prefix / subsequence / manual（manual は取り込み直しても上書きしない）
--

DROP TABLE IF EXISTS `trainer_alias`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `trainer_alias` (
  `alias_id` int NOT NULL AUTO_INCREMENT,
  `short_name` varchar(32) NOT NULL,
  `trainer_id` int NOT NULL,
  `course` varchar(16) DEFAULT NULL,
  `match_method` varchar(16) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`alias_id`),
  UNIQUE KEY `uq_trainer_alias_short_trainer` (`short_name`,`trainer_id`),
  KEY `idx_trainer_alias_short_course` (`short_name`,`course`),
  KEY `idx_trainer_alias_trainer` (`trainer_id`),
  CONSTRAINT `fk_trainer_alias_trainer` FOREIGN KEY (`trainer_id`) REFERENCES `trainer_master` (`trainer_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `external_request_log`
-- 外部サービスへのHTTPリクエスト履歴（レート制限の監査ログ）
-- 月次バッチ冒頭で当月より古いレコードを削除するため肥大化しない
--

DROP TABLE IF EXISTS `external_request_log`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `external_request_log` (
  `id`           INT          NOT NULL AUTO_INCREMENT,
  `service`      VARCHAR(64)  NOT NULL COMMENT '外部サービス識別子 (例: jbis)',
  `url`          TEXT         NOT NULL COMMENT 'リクエストURL',
  `success`      TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '成功=1 / 失敗=0',
  `requested_at` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_service_time` (`service`, `requested_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='外部APIリクエスト履歴。月次バッチで先月分以前を自動削除。';
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `race_info`
-- keiba.go.jp RaceList から取得する1レース単位の情報（天候・馬場状態・距離等）
--

DROP TABLE IF EXISTS `race_info`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `race_info` (
  `race_id` char(12) NOT NULL,
  `weather` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '天候: 晴/曇/雨/雪 等',
  `track_condition` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '馬場状態: 良/稍重/重/不良',
  `race_title` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `distance_m` int DEFAULT NULL,
  `race_start_time` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`race_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='keiba.go.jp RaceList から取得するレース単位情報。002バッチで更新。';
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `venue_master`
--

DROP TABLE IF EXISTS `venue_master`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `venue_master` (
  `baba_code` int NOT NULL,
  `rakuten_baba_code` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `venue` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  PRIMARY KEY (`baba_code`),
  UNIQUE KEY `uk_rakuten_baba_code` (`rakuten_baba_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `venue_weather_daily`
--

DROP TABLE IF EXISTS `venue_weather_daily`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `venue_weather_daily` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `venue_weather_hourly`
--

DROP TABLE IF EXISTS `venue_weather_hourly`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `venue_weather_hourly` (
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
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping routines for database 'localkeiba'
--
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed
