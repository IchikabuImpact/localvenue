-- 2026-12-29 競走馬マスター（horse_master）と、決まらなかった馬の記録（horse_master_miss）を追加
-- 既存のDBに足すためのDDL。何度流しても既存のデータは消えない。
-- 新しく作るときは data/schema.sql（data_reset.js）に同じ定義が入っている。
-- 中身は入れない。scripts/fetch-horse-master.js で行が積み上がる。
--
-- 適用: mysql <DB名> < data/migrations/20261229_horse_master.sql
--
-- Table structure for table `horse_master`
-- 競走馬マスター（1頭1行）。主キーは JBIS の馬ID（10桁）。
-- 出馬表（racing_form）とは 馬名＋母名（form_name, form_dam_name）でつなぐ。horse_name / dam_name などは JBIS の表記。
-- 作るのは scripts/fetch-horse-master.js（JBIS 馬名検索の結果の1行から。基本情報ページは取らない）。
-- match_method: search_dam = 生年＋母で決めた / search_sire = 母の表記が違い、生年＋父で決めた / manual = 手で直した（上書きしない）
--

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `horse_master` (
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

/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `horse_master_miss` (
  `form_name` varchar(64) NOT NULL,
  `form_dam_name` varchar(64) NOT NULL,
  `reason` varchar(16) NOT NULL,
  `candidates` int NOT NULL DEFAULT 0,
  `attempts` int NOT NULL DEFAULT 1,
  `searched_at` datetime NOT NULL,
  PRIMARY KEY (`form_name`,`form_dam_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
