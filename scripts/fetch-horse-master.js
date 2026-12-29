#!/usr/bin/env node
/**
 * fetch-horse-master.js
 * 出馬表の馬（racing_form の 馬名＋母名）を、JBIS の馬ID（10桁）に結びつけて horse_master に入れる。
 *
 * やり方:
 *   1. horse_master にまだ無い馬を、最後に走った日が新しい順に並べる（今日の出走馬が先）
 *   2. JBIS の馬名検索（完全一致）を1回だけ取り、結果の行から 生年＋母（だめなら 生年＋父）で1頭に決める
 *   3. 決まらなかった馬は horse_master_miss に残し、--retry-days 日が過ぎるまで探し直さない
 *
 * Usage:
 *   node scripts/fetch-horse-master.js [--max-fetch=300] [--retry-days=30] [--dry-run]
 *     --max-fetch   1回の実行で JBIS にアクセスする上限（1頭1回）。cron で毎晩少しずつ進める
 *     --retry-days  決まらなかった馬を探し直すまでの日数
 *     --dry-run     DB に書かない
 *
 * JBIS へのアクセスは jbis-throttle（7〜9秒に1回）を守る。300頭で約40分。
 * 3回続けて取得に失敗したら、相手に負担をかけないようにその回は止める。
 */

'use strict';

const mysql = require('mysql2/promise');
const { getOpt } = require('./lib/shared/cli-utils');
const { buildHorseSearchUrl } = require('./lib/ranking/sire-aei');
const { createJbisFetcher } = require('./lib/ranking/sire-details');
const { parseRacehorseSearch, pickRacehorse, toBirthYear } = require('./lib/horse/horse-master');

const MAX_CONSECUTIVE_ERRORS = 3;

/**
 * まだ horse_master に無く、探し直す時期になった馬を、最後に走った日が新しい順に返す。
 */
async function listTargets(conn, { limit, retryDays }) {
  const [rows] = await conn.query(
    `SELECT rf.horse_name, rf.dam, MAX(rf.birthyear) AS birthyear, MAX(rf.sire) AS sire, MAX(rf.race_id) AS last_race_id
       FROM racing_form rf
       LEFT JOIN horse_master hm ON hm.form_name = rf.horse_name AND hm.form_dam_name = rf.dam
       LEFT JOIN horse_master_miss mm ON mm.form_name = rf.horse_name AND mm.form_dam_name = rf.dam
      WHERE hm.jbis_id IS NULL
        AND rf.horse_name <> '' AND rf.dam IS NOT NULL AND rf.dam <> ''
        AND (mm.form_name IS NULL OR mm.searched_at < DATE_SUB(NOW(), INTERVAL ? DAY))
      GROUP BY rf.horse_name, rf.dam
      ORDER BY last_race_id DESC
      LIMIT ?`,
    [retryDays, limit]
  );
  return rows;
}

async function countRemaining(conn) {
  const [[r]] = await conn.query(
    `SELECT COUNT(*) AS n FROM (
       SELECT rf.horse_name, rf.dam FROM racing_form rf
         LEFT JOIN horse_master hm ON hm.form_name = rf.horse_name AND hm.form_dam_name = rf.dam
        WHERE hm.jbis_id IS NULL AND rf.dam IS NOT NULL AND rf.dam <> ''
        GROUP BY rf.horse_name, rf.dam) t`
  );
  return Number(r.n);
}

async function saveHit(conn, target, hit, method) {
  const [[dup]] = await conn.query('SELECT form_name, form_dam_name FROM horse_master WHERE jbis_id = ?', [hit.jbisId]);
  if (dup) {
    console.log(`[WARN] ${target.horse_name}（母 ${target.dam}）は ${dup.form_name}（母 ${dup.form_dam_name}）と同じID ${hit.jbisId}`);
    await saveMiss(conn, target, 'duplicate_id', 1);
    return false;
  }
  await conn.execute(
    `INSERT INTO horse_master
       (jbis_id, horse_name, form_name, form_dam_name, birth_year, sex, sire_name, dam_name, trainer_name, match_method, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [hit.jbisId, hit.name, target.horse_name, target.dam, hit.birthYear, hit.sex, hit.sireName, hit.damName, hit.trainerName, method]
  );
  await conn.execute('DELETE FROM horse_master_miss WHERE form_name = ? AND form_dam_name = ?', [target.horse_name, target.dam]);
  return true;
}

async function saveMiss(conn, target, reason, candidates) {
  await conn.execute(
    `INSERT INTO horse_master_miss (form_name, form_dam_name, reason, candidates, attempts, searched_at)
     VALUES (?, ?, ?, ?, 1, NOW())
     ON DUPLICATE KEY UPDATE reason = VALUES(reason), candidates = VALUES(candidates),
                             attempts = attempts + 1, searched_at = NOW()`,
    [target.horse_name, target.dam, reason, candidates]
  );
}

async function main() {
  const maxFetch = Number(getOpt('max-fetch', '300'));
  const retryDays = Number(getOpt('retry-days', '30'));
  const dryRun = process.argv.includes('--dry-run');

  const config = require('../config/config.js');
  const conn = await mysql.createConnection({ ...config.mysql, charset: 'utf8mb4' });
  const jbis = createJbisFetcher();
  const stats = { found: 0, bySire: 0, miss: 0, errors: 0 };
  let consecutiveErrors = 0;

  try {
    const targets = await listTargets(conn, { limit: maxFetch, retryDays });
    console.log(`[INFO] 今回の対象 ${targets.length} 頭（未登録 ${await countRemaining(conn)} 頭、最後に走った日が新しい順）`);

    for (const t of targets) {
      const horse = { horseName: t.horse_name, birthYear: toBirthYear(t.birthyear), damName: t.dam, sireName: t.sire };
      let rows;
      try {
        rows = parseRacehorseSearch(await jbis.fetchJbis(buildHorseSearchUrl(t.horse_name)));
        consecutiveErrors = 0;
      } catch (e) {
        stats.errors += 1;
        consecutiveErrors += 1;
        console.error(`[ERROR] ${t.horse_name}: ${e.message || e}`);
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          console.error(`[STOP] ${MAX_CONSECUTIVE_ERRORS}回続けて失敗したので今回はここまで`);
          break;
        }
        continue;
      }

      const { hit, method, reason, candidates } = pickRacehorse(rows, horse);
      if (!hit) {
        stats.miss += 1;
        console.log(`[MISS] ${t.horse_name}（${horse.birthYear}年 母 ${t.dam}）${reason} 候補${candidates}`);
        if (!dryRun) await saveMiss(conn, t, reason, candidates);
        continue;
      }
      if (dryRun) {
        console.log(`[DRY] ${t.horse_name} → ${hit.jbisId} (${method}) ${hit.birthYear} ${hit.sex} 母 ${hit.damName}`);
        stats.found += 1;
        continue;
      }
      if (await saveHit(conn, t, hit, method)) {
        stats.found += 1;
        if (method === 'search_sire') {
          stats.bySire += 1;
          console.log(`[OK] ${t.horse_name} → ${hit.jbisId}（父で決定。母 出馬表 ${t.dam} / JBIS ${hit.damName}）`);
        }
      } else {
        stats.miss += 1;
      }
    }
  } finally {
    const remaining = dryRun ? null : await countRemaining(conn).catch(() => null);
    await conn.end();
    console.log(`[DONE] 登録 ${stats.found}（うち父で決定 ${stats.bySire}）/ 決まらず ${stats.miss} / エラー ${stats.errors} / JBISアクセス ${jbis.count}` +
      (remaining == null ? '' : ` / 残り ${remaining} 頭`));
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('[FATAL]', e.message || e);
    process.exit(1);
  });
}

module.exports = { listTargets, saveHit, saveMiss };
