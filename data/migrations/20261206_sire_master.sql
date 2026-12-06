-- 2026-12-06 種牡馬マスター（sire_master）と年ごとのAEI（sire_aei_yearly）を追加
-- 既存のDBに足すためのDDL。何度流しても既存のデータは消えない。
-- 新しく作るときは data/schema.sql（data_reset.js）に同じ定義が入っている。
--
-- 適用: mysql <DB名> < data/migrations/20261206_sire_master.sql
--
--
-- Table structure for table `sire_master`
-- 種牡馬マスター（1頭1行）。主キーは JBIS の馬ID（10桁、例 0001155349 = キタサンブラック）。
-- sire_name は JBIS の表記（国名付き、例 ヘニーヒューズ(USA)）。form_name は出馬表（racing_form.sire）の表記。
-- 生年月日・父・母は JBIS の基本情報ページ（/horse/<jbis_id>/）から取る。
-- 行の作られ方（match_method）:
--   ranking = 種牡馬ランキング取得時に ID と名前だけで作った / search = JBIS 馬名検索で見つけた / manual = 手で直した（上書きしない）
-- 年ごとの成績は sire_aei_yearly。「今の勢い」はそこから計算し、このテーブルには持たない。
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `sire_master` (
  `jbis_id` char(10) NOT NULL,
  `sire_name` varchar(255) NOT NULL,
  `form_name` varchar(64) DEFAULT NULL,
  `birth_date` date DEFAULT NULL,
  `father_name` varchar(255) DEFAULT NULL,
  `father_jbis_id` char(10) DEFAULT NULL,
  `mother_name` varchar(255) DEFAULT NULL,
  `mother_jbis_id` char(10) DEFAULT NULL,
  `match_method` varchar(16) NOT NULL,
  `profile_fetched_at` datetime DEFAULT NULL,
  `aei_fetched_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`jbis_id`),
  UNIQUE KEY `uq_sire_master_form_name` (`form_name`),
  KEY `idx_sire_master_father` (`father_jbis_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sire_aei_yearly`
-- JBIS 種牡馬成績「年代別」（/horse/<jbis_id>/sire/record/）の年ごとの順位と AEI。jbis_id は sire_master と同じ。
-- division: total=サラ総合 / central_total=中央総合 / central_flat=中央平地 / local_flat=地方平地 / central_turf=中央芝 / central_dirt=中央ダート
-- その年の値は年の途中でも更新される（取り直すと上書き）
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `sire_aei_yearly` (
  `jbis_id` char(10) NOT NULL,
  `year` int NOT NULL,
  `division` varchar(16) NOT NULL,
  `rank_position` int DEFAULT NULL,
  `aei` decimal(6,2) NOT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`jbis_id`,`year`,`division`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- 初期データ: 既存の種牡馬ランキングに載っている種牡馬を、JBIS の馬IDと名前だけで作る
-- （ランキング取得時の ensureSireMasterRows と同じ。既にある行は変えない）
--

INSERT IGNORE INTO `sire_master` (`jbis_id`, `sire_name`, `match_method`)
SELECT LPAD(sire_id, 10, '0'), MAX(sire_name), 'ranking'
  FROM (
    SELECT sire_id, sire_name FROM `sire_ranking`
    UNION ALL
    SELECT sire_id, sire_name FROM `juvenile_sire_ranking`
  ) AS r
 GROUP BY sire_id;
