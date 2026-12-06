#!/usr/bin/env node
/**
 * fetch-sire-master.js
 * 出馬表に出てくる父（racing_form.sire）を、JBIS の馬ID（10桁）で1頭1行の sire_master にまとめる。
 * あわせて JBIS の種牡馬成績「年代別」AEI を sire_aei_yearly に保存し、
 * 地方平地AEIの「今の勢い」（今年 ÷ 過去3年の平均）を sire_master に入れる。
 *
 * IDの引き方:
 *   1. sire_master に同じ form_name があればそれを使う
 *   2. sire_ranking に同名（または「名前(国名)」）が1頭だけいればその sire_id
 *   3. それでもなければ JBIS の馬名検索（完全一致・「種」タグのある行）
 *
 * Usage:
 *   node scripts/fetch-sire-master.js [--limit=200] [--days=365] [--aei-max-age-days=25] [--max-fetch=N] [--refresh-profile] [--dry-run]
 *
 * 段階的に積み上げる:
 *   - fetch-sire-ranking.js / fetch-juvenile-sire-ranking.js が、sire_master に無い種牡馬を ID と名前だけで作る
 *   - このスクリプトは、生年月日・父・母（1回だけ）と AEI（25日ごと）がまだの馬だけ JBIS に取りに行く
 *   - --max-fetch=N で1回の JBIS アクセスをおよそ N 回までにできる（1頭で最大3回なので少し超えることがある）
 *
 * JBIS へのアクセスは jbis-throttle（7〜9秒に1回）を守る。1頭あたり最大3回（検索・基本情報・成績）。
 */

'use strict';

const mysql = require('mysql2/promise');
const throttle = require('./lib/jbis-throttle');
const { getOpt } = require('./lib/shared/cli-utils');
const { fetchHtml } = require('./lib/ranking/jbis-ranking');
const {
  buildHorseProfileUrl,
  buildHorseSearchUrl,
  buildSireRecordUrl,
  computeAeiMomentum,
  isSameSireName,
  sireBaseName,
  parseHorseProfile,
  parseHorseSearchResult,
  parseSireAeiHistory,
  pickSireFromSearch,
  saveSireAeiHistory,
  toJbisId,
} = require('./lib/ranking/sire-aei');

let jbisRequestCount = 0;

async function fetchJbis(url) {
  jbisRequestCount += 1;
  await throttle.waitForRateLimit();
  try {
    const html = await fetchHtml(url);
    await throttle.logRequest(url, true);
    return html;
  } catch (e) {
    await throttle.logRequest(url, false).catch(() => {});
    throw e;
  }
}

async function listFormSires(conn, { days, limit }) {
  const [rows] = await conn.query(
    `SELECT rf.sire AS form_name, COUNT(*) AS starts
       FROM racing_form rf
      WHERE rf.sire IS NOT NULL AND rf.sire <> ''
        AND rf.race_id >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL ? DAY), '%Y%m%d0000')
      GROUP BY rf.sire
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

async function resolveSire(conn, formName, existing) {
  if (existing) return { jbisId: existing.jbis_id, name: existing.sire_name, method: existing.match_method };
  const ranked = await findInRanking(conn, formName);
  if (ranked) return { ...ranked, method: 'ranking' };
  const html = await fetchJbis(buildHorseSearchUrl(sireBaseName(formName)));
  const hit = pickSireFromSearch(parseHorseSearchResult(html), formName);
  if (hit) return { jbisId: hit.jbisId, name: hit.name, method: 'search' };
  return null;
}

async function main() {
  const limit = Number(getOpt('limit', '200'));
  const days = Number(getOpt('days', '365'));
  const aeiMaxAgeDays = Number(getOpt('aei-max-age-days', '25'));
  const refreshProfile = process.argv.includes('--refresh-profile');
  const dryRun = process.argv.includes('--dry-run');
  const maxFetch = Number(getOpt('max-fetch', 'Infinity'));
  const thisYear = new Date().getFullYear();

  const config = require('../config/config.js');
  const conn = await mysql.createConnection({ ...config.mysql, charset: 'utf8mb4' });
  const stats = { total: 0, resolved: 0, unmatched: [], profile: 0, aei: 0, errors: 0 };

  try {
    const sires = await listFormSires(conn, { days, limit });
    console.log(`[INFO] 対象 ${sires.length} 頭（直近${days}日の出走数順）`);

    for (const { form_name: formName, starts } of sires) {
      if (jbisRequestCount >= maxFetch) {
        console.log(`[INFO] JBIS へのアクセスが ${jbisRequestCount} 回になったので今回はここまで（--max-fetch=${maxFetch}）`);
        break;
      }
      stats.total += 1;
      try {
        const [[existing]] = await conn.query('SELECT * FROM sire_master WHERE form_name = ?', [formName]);
        const sire = await resolveSire(conn, formName, existing);
        if (!sire) {
          stats.unmatched.push(formName);
          console.log(`[MISS] ${formName}（${starts}走）JBISで見つからない`);
          continue;
        }
        stats.resolved += 1;

        const [[row]] = await conn.query('SELECT * FROM sire_master WHERE jbis_id = ?', [sire.jbisId]);
        if (row && row.form_name && row.form_name !== formName) {
          console.log(`[WARN] ${formName} は ${row.form_name} と同じ馬（${sire.jbisId}）。form_name は ${row.form_name} のまま`);
        }
        if (dryRun) {
          console.log(`[DRY] ${formName} → ${sire.jbisId} ${sire.name} (${sire.method})`);
          continue;
        }

        if (!row) {
          await conn.execute(
            'INSERT INTO sire_master (jbis_id, sire_name, form_name, match_method) VALUES (?, ?, ?, ?)',
            [sire.jbisId, sire.name, formName, sire.method]
          );
        } else if (!row.form_name) {
          // ランキング取得で ID と名前だけ作られた行に、出馬表の表記を入れる
          await conn.execute('UPDATE sire_master SET form_name = ? WHERE jbis_id = ? AND form_name IS NULL', [formName, sire.jbisId]);
        }

        if (!row || !row.profile_fetched_at || refreshProfile) {
          const p = parseHorseProfile(await fetchJbis(buildHorseProfileUrl(sire.jbisId)));
          await conn.execute(
            `UPDATE sire_master
                SET sire_name = COALESCE(?, sire_name), birth_date = ?,
                    father_name = ?, father_jbis_id = ?, mother_name = ?, mother_jbis_id = ?,
                    profile_fetched_at = NOW()
              WHERE jbis_id = ?`,
            [p.name, p.birthDate, p.fatherName, p.fatherJbisId, p.motherName, p.motherJbisId, sire.jbisId]
          );
          stats.profile += 1;
        }

        const aeiAgeDays = row && row.aei_fetched_at
          ? (Date.now() - new Date(row.aei_fetched_at).getTime()) / 86400000
          : Infinity;
        if (aeiAgeDays > aeiMaxAgeDays) {
          const history = parseSireAeiHistory(await fetchJbis(buildSireRecordUrl(sire.jbisId)));
          await saveSireAeiHistory(conn, sire.jbisId, history);
          const m = computeAeiMomentum(history, { year: thisYear });
          await conn.execute(
            `UPDATE sire_master
                SET aei_year = ?, local_aei = ?, local_aei_base = ?, local_aei_momentum = ?, aei_fetched_at = NOW()
              WHERE jbis_id = ?`,
            [thisYear, m.current, m.baseAvg, m.ratio, sire.jbisId]
          );
          stats.aei += 1;
          const ratio = m.ratio === null ? '-' : m.ratio.toFixed(2);
          console.log(`[OK] ${formName} → ${sire.jbisId} (${sire.method}) 地方AEI ${m.current ?? '-'} / 過去平均 ${m.baseAvg === null ? '-' : m.baseAvg.toFixed(2)} = 勢い ${ratio}`);
        }
      } catch (e) {
        stats.errors += 1;
        console.error(`[ERROR] ${formName}: ${e.message || e}`);
      }
    }
  } finally {
    await conn.end();
  }

  console.log(`[DONE] 対象 ${stats.total} / ID確定 ${stats.resolved} / 基本情報 ${stats.profile} / AEI ${stats.aei} / エラー ${stats.errors} / JBISアクセス ${jbisRequestCount}`);
  if (stats.unmatched.length) console.log(`[DONE] 見つからない: ${stats.unmatched.join(', ')}`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('[FATAL]', e.message || e);
    process.exit(1);
  });
}

module.exports = { listFormSires, findInRanking, resolveSire };
