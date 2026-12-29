#!/usr/bin/env node
/**
 * fetch-sire-details.js
 * sire_master の jbis_id をもとに、JBIS から足りない情報を取って埋める。
 *   - 基本情報（名前・生年月日・父・母）がまだの行
 *   - 年ごとの AEI（sire_aei_yearly）がまだ、または --aei-max-age-days より古い行
 * 出馬表に出てくる馬（form_name あり）から先に埋める。
 *
 * 行そのものは、種牡馬ランキングの取得（ID と名前だけ）や fetch-sire-master.js（出馬表の父名から）で作られる。
 *
 * Usage:
 *   node scripts/fetch-sire-details.js [--limit=50] [--aei-max-age-days=25] [--max-fetch=N] [--refresh-profile] [--dry-run]
 *   node scripts/fetch-sire-details.js --id=0001155349[,0001028940]   # 指定した馬だけ（期限に関係なく取る）
 *   node scripts/fetch-sire-details.js --bms [--bms-days=365]         # 出馬表に母父として出てくる馬の BMS成績を取る
 *     （--bms のときは種牡馬成績は取らない。基本情報が無ければそれも取る。--id と一緒に使うと、その馬の BMS成績も取る）
 *
 * JBIS へのアクセスは jbis-throttle（10〜11分に1回、robots.txt の Crawl-delay: 600）を守る。1頭あたり最大2回（基本情報・成績）。
 */

'use strict';

const mysql = require('mysql2/promise');
const { getOpt } = require('./lib/shared/cli-utils');
const { toJbisId } = require('./lib/ranking/sire-aei');
const {
  createJbisFetcher,
  detailsNeeded,
  fetchSireDetails,
  formatMomentum,
  listSiresNeedingDetails,
} = require('./lib/ranking/sire-details');

async function main() {
  const limit = Number(getOpt('limit', '50'));
  const maxFetch = Number(getOpt('max-fetch', 'Infinity'));
  const dryRun = process.argv.includes('--dry-run');
  const idOpt = getOpt('id', '');
  const jbisIds = idOpt ? idOpt.split(',').map(toJbisId).filter(Boolean) : null;
  // --id 指定のときは期限に関係なく取り直す
  const refreshProfile = process.argv.includes('--refresh-profile') || Boolean(jbisIds);
  const aeiMaxAgeDays = jbisIds ? -1 : Number(getOpt('aei-max-age-days', '25'));
  const bms = process.argv.includes('--bms');
  const bmsDays = Number(getOpt('bms-days', '365'));
  // --bms だけなら種牡馬成績は取らない。--id 指定なら両方取る
  const sire = !bms || Boolean(jbisIds);

  const config = require('../config/config.js');
  const conn = await mysql.createConnection({ ...config.mysql, charset: 'utf8mb4' });
  const jbis = createJbisFetcher();
  const stats = { total: 0, profile: 0, aei: 0, bms: 0, errors: 0 };

  try {
    const rows = await listSiresNeedingDetails(conn, { limit, aeiMaxAgeDays, refreshProfile, jbisIds, bms, bmsDays });
    console.log(`[INFO] 対象 ${rows.length} 頭`);

    for (const row of rows) {
      if (jbis.count >= maxFetch) {
        console.log(`[INFO] JBIS へのアクセスが ${jbis.count} 回になったので今回はここまで（--max-fetch=${maxFetch}）`);
        break;
      }
      stats.total += 1;
      const label = `${row.jbis_id} ${row.sire_name}`;
      if (dryRun) {
        const need = detailsNeeded(row, { aeiMaxAgeDays, refreshProfile, sire, bms });
        console.log(`[DRY] ${label} 基本情報:${need.profile ? '取る' : '-'} AEI:${need.aei ? '取る' : '-'} BMS:${need.bms ? '取る' : '-'}`);
        continue;
      }
      try {
        const r = await fetchSireDetails(conn, row, { fetchJbis: jbis.fetchJbis, aeiMaxAgeDays, refreshProfile, sire, bms });
        if (r.profile) stats.profile += 1;
        if (r.aei) stats.aei += 1;
        if (r.bms) stats.bms += 1;
        console.log(`[OK] ${label} ${[formatMomentum(r.momentum), formatMomentum(r.bmsMomentum, 'BMS地方AEI')].filter(Boolean).join(' / ')}`);
      } catch (e) {
        stats.errors += 1;
        console.error(`[ERROR] ${label}: ${e.message || e}`);
      }
    }
  } finally {
    await conn.end();
  }

  console.log(`[DONE] 対象 ${stats.total} / 基本情報 ${stats.profile} / AEI ${stats.aei} / BMS ${stats.bms} / エラー ${stats.errors} / JBISアクセス ${jbis.count}`);
  if (stats.errors) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((e) => {
    console.error('[FATAL]', e.message || e);
    process.exit(1);
  });
}
