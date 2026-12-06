-- 2026-12-06 BMS（母の父）としての成績を入れられるようにする
--   sire_aei_yearly.role : sire = 種牡馬成績（/sire/record/）、bms = BMS成績（/sire/bms/）
--   sire_master.sire_name_en : JBIS の英語名（例 Henny Hughes(USA)）。出馬表の英語表記との照合用
--   sire_master.bms_aei_fetched_at : BMS成績を最後に取った日時
-- 20261206_sire_master.sql の後に1回だけ流す（列の追加なので2回目はエラーになる）。
-- 新しく作るときは data/schema.sql に同じ定義が入っている。
--
-- 適用: mysql <DB名> < data/migrations/20261206_sire_bms.sql

ALTER TABLE `sire_aei_yearly`
  ADD COLUMN `role` varchar(8) NOT NULL DEFAULT 'sire' AFTER `jbis_id`,
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (`jbis_id`,`role`,`year`,`division`);

ALTER TABLE `sire_master`
  ADD COLUMN `sire_name_en` varchar(255) DEFAULT NULL AFTER `sire_name`,
  ADD COLUMN `bms_aei_fetched_at` datetime DEFAULT NULL AFTER `aei_fetched_at`;
