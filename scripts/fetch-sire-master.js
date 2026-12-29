#!/usr/bin/env node
/**
 * fetch-sire-master.js
 * 出馬表に出てくる父（racing_form.sire）を、JBIS の馬ID（10桁）に結びつける（sire_master.form_name）。
 * 結びついた馬は、続けて fetch-sire-details.js と同じ処理で足りない情報（生年月日・父・母・AEI）を埋める。
 *
 * IDの引き方:
 *   1. sire_master に同じ form_name があればそれを使う
 *   2. sire_ranking に同名（または「名前(国名)」）が1頭だけいればその sire_id
 *   3. それでもなければ JBIS の馬名検索（完全一致・「種」タグのある行）
 *
 * Usage:
 *   node scripts/fetch-sire-master.js [--column=sire|broodmare_sire] [--limit=200] [--days=365] [--link-only] [--aei-max-age-days=25] [--max-fetch=N] [--refresh-profile] [--dry-run]
 *     --column     結びつける出馬表の列。sire（父、既定）/ broodmare_sire（母父。続けて BMS成績を取る）
 *     --link-only  ID の結びつけだけ行い、情報は取りに行かない（あとで fetch-sire-details.js で埋める）
 *
 * データの積み上がり方:
 *   - fetch-sire-ranking.js / fetch-juvenile-sire-ranking.js が、sire_master に無い種牡馬を ID と名前だけで作る
 *   - このスクリプトが、出馬表の父名を ID に結びつける
 *   - fetch-sire-details.js が、jbis_id をもとに足りない情報を埋める
 *
 * JBIS へのアクセスは jbis-throttle（10〜11分に1回、robots.txt の Crawl-delay: 600）を守る。1頭あたり最大3回（検索・基本情報・成績）。
 */

'use strict';

const mysql = require('mysql2/promise');
const { getOpt } = require('./lib/shared/cli-utils');
const {
  buildHorseSearchUrl,
  isSameSireName,
  parseHorseSearchResult,
  pickSireFromSearch,
  sireBaseName,
  toJbisId,
} = require('./lib/ranking/sire-aei');
const {
  createJbisFetcher,
  fetchSireDetails,
  formatMomentum,
} = require('./lib/ranking/sire-details');

// 出馬表のどの列の名前を結びつけるか（父 / 母父）。SQL に埋め込むので決まった値だけ許す
const FORM_COLUMNS = { sire: 'sire', broodmare_sire: 'broodmare_sire' };

async function listFormSires(conn, { days, limit, column = 'sire' }) {
  const col = FORM_COLUMNS[column];
  if (!col) throw new Error(`--column は ${Object.keys(FORM_COLUMNS).join(' / ')} のどれか: ${column}`);
  const [rows] = await conn.query(
    `SELECT rf.${col} AS form_name, COUNT(*) AS starts
       FROM racing_form rf
      WHERE rf.${col} IS NOT NULL AND rf.${col} <> ''
        AND rf.race_id >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL ? DAY), '%Y%m%d0000')
      GROUP BY rf.${col}
      ORDER BY starts DESC
      LIMIT ?`,
    [days, limit]
  );
  return rows;
}

async function findInRanking(conn, formName) {
  const [rows] = await conn.query(
    'SELECT DISTINCT sire_id, sire_name FROM sire_ranking WHERE sire_name LIKE ?',
    [`${sireBaseName(formName).replace(/[%_]/g, '\\$&').slice(0, 8)}%`]
  );
  const hits = rows.filter((r) => isSameSireName(r.sire_name, formName));
  const ids = [...new Set(hits.map((r) => toJbisId(r.sire_id)))];
  if (ids.length !== 1) return null;
  return { jbisId: ids[0], name: hits[0].sire_name };
}

async function resolveSire(conn, formName, existing, fetchJbis) {
  if (existing) return { jbisId: existing.jbis_id, name: existing.sire_name, method: existing.match_method };
  const ranked = await findInRanking(conn, formName);
  if (ranked) return { ...ranked, method: 'ranking' };
  const html = await fetchJbis(buildHorseSearchUrl(sireBaseName(formName)));
  const hit = pickSireFromSearch(parseHorseSearchResult(html), formName);
  if (hit) return { jbisId: hit.jbisId, name: hit.name, method: 'search' };
  return null;
}

/**
 * 出馬表の父名を sire_master の行に結びつけ、その行を返す（無ければ作る）。
 */
async function linkFormName(conn, formName, sire) {
  const [[row]] = await conn.query('SELECT * FROM sire_master WHERE jbis_id = ?', [sire.jbisId]);
  if (!row) {
    await conn.execute(
      'INSERT INTO sire_master (jbis_id, sire_name, form_name, match_method) VALUES (?, ?, ?, ?)',
      [sire.jbisId, sire.name, formName, sire.method]
    );
  } else if (!row.form_name) {
    // ランキング取得で ID と名前だけ作られた行に、出馬表の表記を入れる
    await conn.execute('UPDATE sire_master SET form_name = ? WHERE jbis_id = ? AND form_name IS NULL', [formName, sire.jbisId]);
  } else if (row.form_name !== formName) {
    console.log(`[WARN] ${formName} は ${row.form_name} と同じ馬（${sire.jbisId}）。form_name は ${row.form_name} のまま`);
  }
  const [[linked]] = await conn.query('SELECT * FROM sire_master WHERE jbis_id = ?', [sire.jbisId]);
  return linked;
}

async function main() {
  const limit = Number(getOpt('limit', '200'));
  const column = getOpt('column', 'sire');
  const bms = column === 'broodmare_sire';
  const days = Number(getOpt('days', '365'));
  const aeiMaxAgeDays = Number(getOpt('aei-max-age-days', '25'));
  const refreshProfile = process.argv.includes('--refresh-profile');
  const linkOnly = process.argv.includes('--link-only');
  const dryRun = process.argv.includes('--dry-run');
  const maxFetch = Number(getOpt('max-fetch', 'Infinity'));

  const config = require('../config/config.js');
  const conn = await mysql.createConnection({ ...config.mysql, charset: 'utf8mb4' });
  const jbis = createJbisFetcher();
  const stats = { total: 0, resolved: 0, unmatched: [], profile: 0, aei: 0, errors: 0 };

  try {
    const sires = await listFormSires(conn, { days, limit, column });
    console.log(`[INFO] 対象 ${sires.length} 頭（出馬表の ${column}、直近${days}日の出走数順）`);

    for (const { form_name: formName, starts } of sires) {
      if (jbis.count >= maxFetch) {
        console.log(`[INFO] JBIS へのアクセスが ${jbis.count} 回になったので今回はここまで（--max-fetch=${maxFetch}）`);
        break;
      }
      stats.total += 1;
      try {
        const [[existing]] = await conn.query('SELECT * FROM sire_master WHERE form_name = ?', [formName]);
        const sire = await resolveSire(conn, formName, existing, jbis.fetchJbis);
        if (!sire) {
          stats.unmatched.push(formName);
          console.log(`[MISS] ${formName}（${starts}走）JBISで見つからない`);
          continue;
        }
        stats.resolved += 1;
        if (dryRun) {
          console.log(`[DRY] ${formName} → ${sire.jbisId} ${sire.name} (${sire.method})`);
          continue;
        }

        const row = await linkFormName(conn, formName, sire);
        if (linkOnly) continue;

        // 母父の結びつけでは BMS成績を取り、種牡馬成績は取らない
        const r = await fetchSireDetails(conn, row, { fetchJbis: jbis.fetchJbis, aeiMaxAgeDays, refreshProfile, sire: !bms, bms });
        if (r.profile) stats.profile += 1;
        if (r.aei) stats.aei += 1;
        if (r.profile || r.aei || r.bms) {
          const m = [formatMomentum(r.momentum), formatMomentum(r.bmsMomentum, 'BMS地方AEI')].filter(Boolean).join(' / ');
          console.log(`[OK] ${formName} → ${sire.jbisId} (${sire.method}) ${m}`);
        }
      } catch (e) {
        stats.errors += 1;
        console.error(`[ERROR] ${formName}: ${e.message || e}`);
      }
    }
  } finally {
    await conn.end();
  }

  console.log(`[DONE] 対象 ${stats.total} / ID確定 ${stats.resolved} / 基本情報 ${stats.profile} / AEI ${stats.aei} / エラー ${stats.errors} / JBISアクセス ${jbis.count}`);
  if (stats.unmatched.length) console.log(`[DONE] 見つからない: ${stats.unmatched.join(', ')}`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('[FATAL]', e.message || e);
    process.exit(1);
  });
}

module.exports = { listFormSires, findInRanking, resolveSire, linkFormName };
