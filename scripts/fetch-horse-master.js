#!/usr/bin/env node
/**
 * fetch-horse-master.js
 * 出馬表の馬（racing_form の 馬名＋母名）を、JBIS の馬ID（10桁）に結びつけて horse_master に入れる。
 *
 * 対象（どれか1つ）:
 *   --auto=YYYYMMDD     おまかせ（cron: 1時間ごと）。次の順に取る
 *                         1. その日と前日の勝ち馬
 *                         2. その日の出走馬のうち、前走を勝っている馬（活性期の候補）
 *                         3. その日の出走馬の残り
 *   --winners=YYYYMMDD  その日の勝ち馬
 *   --entries=YYYYMMDD  その日の出走馬
 *   --all               出馬表にいる全頭（最後に走った日が新しい順）
 * どれでも horse_master に登録済みの馬は飛ばすので、何度実行してもよい。
 *
 * やり方:
 *   1. 対象のうち horse_master にまだ無い馬を選ぶ
 *   2. JBIS の馬名検索（完全一致）を1回だけ取り、結果の行から 生年＋母（だめなら 生年＋父）で1頭に決める
 *   3. 決まらなかった馬は horse_master_miss に残し、--retry-days 日が過ぎるまで探し直さない
 *
 * Usage:
 *   node scripts/fetch-horse-master.js (--auto=YYYYMMDD | --winners=YYYYMMDD | --entries=YYYYMMDD | --all) [--max-fetch=5] [--retry-days=30] [--dry-run]
 *     --max-fetch   1回の実行で JBIS にアクセスする上限（1頭1回）
 *     --retry-days  決まらなかった馬を探し直すまでの日数
 *     --dry-run     DB に書かない
 *
 * WAF に止められないための決まり:
 *   - jbis-throttle を守る（robots.txt の Crawl-delay: 600 に合わせて10〜11分に1回。1日に最大約130頭）
 *   - 403 / 429 / 503、または検索結果でないページ（確認ページなど）が返ったら、すぐ止めて
 *     jbis-throttle の休み（24時間）を入れる。休み中は JBIS を使う全バッチがアクセスしない
 *   - それ以外の失敗（タイムアウトなど）が3回続いたら、その回は止める
 */

'use strict';

const mysql = require('mysql2/promise');
const { getOpt } = require('./lib/shared/cli-utils');
const { buildHorseSearchUrl } = require('./lib/ranking/sire-aei');
const { createJbisFetcher } = require('./lib/ranking/sire-details');
const throttle = require('./lib/jbis-throttle');
const { parseRacehorseSearch, pickRacehorse, toBirthYear } = require('./lib/horse/horse-master');

const MAX_CONSECUTIVE_ERRORS = 3;

/**
 * 馬名検索の結果ページらしいか。WAF の確認ページなどは 200 で返ることがあるので中身で見る。
 */
function looksLikeSearchResult(html) {
  return typeof html === 'string' && html.includes('JBISサーチ') && html.includes('検索結果');
}

function isBlockError(e) {
  return Boolean(e && (e.blocked || e.code === 'JBIS_COOLDOWN'));
}


/**
 * 対象の絞り込み。date はその日のレース（race_id の先頭8桁）。
 */
function targetFilter(mode, date, fromDate) {
  if (mode === 'all') return { join: '', where: '', params: [] };
  if (!/^\d{8}$/.test(String(date || ''))) throw new Error(`日付は YYYYMMDD: ${date}`);
  if (fromDate != null && !/^\d{8}$/.test(String(fromDate))) throw new Error(`日付は YYYYMMDD: ${fromDate}`);
  // fromDate があれば fromDate〜date の範囲（勝ち馬の振り返り用）
  const range = [`${fromDate || date}0000`, `${date}9999`];
  if (mode === 'entries') return { join: '', where: 'AND rf.race_id BETWEEN ? AND ?', params: range };
  if (mode === 'entries_won_last') {
    // その日の出走馬のうち、その日より前の最後のレースで1着だった馬
    return {
      join: '',
      where: `AND rf.race_id BETWEEN ? AND ?
        AND (SELECT rr2.official_finish_position FROM racing_form rf2
               JOIN race_results rr2 ON rr2.race_id = rf2.race_id AND rr2.horse_number = rf2.horse_number
              WHERE rf2.horse_name = rf.horse_name AND rf2.dam = rf.dam AND rf2.race_id < ?
              ORDER BY rf2.race_id DESC LIMIT 1) = 1`,
      params: [...range, range[0]],
    };
  }
  if (mode === 'winners') {
    return {
      join: `JOIN race_results rr ON rr.race_id = rf.race_id AND rr.horse_number = rf.horse_number
                                  AND rr.official_finish_position = 1`,
      where: 'AND rf.race_id BETWEEN ? AND ?',
      params: range,
    };
  }
  throw new Error(`対象が不明: ${mode}`);
}

/**
 * 対象のうち、まだ horse_master に無く、探し直す時期になった馬を、最後に走った日が新しい順に返す。
 */
async function listTargets(conn, { mode = 'all', date, fromDate, limit, retryDays }) {
  const f = targetFilter(mode, date, fromDate);
  const [rows] = await conn.query(
    `SELECT rf.horse_name, rf.dam, MAX(rf.birthyear) AS birthyear, MAX(rf.sire) AS sire, MAX(rf.race_id) AS last_race_id
       FROM racing_form rf
       ${f.join}
       LEFT JOIN horse_master hm ON hm.form_name = rf.horse_name AND hm.form_dam_name = rf.dam
       LEFT JOIN horse_master_miss mm ON mm.form_name = rf.horse_name AND mm.form_dam_name = rf.dam
      WHERE hm.jbis_id IS NULL
        AND rf.horse_name <> '' AND rf.dam IS NOT NULL AND rf.dam <> ''
        AND (mm.form_name IS NULL OR mm.searched_at < DATE_SUB(NOW(), INTERVAL ? DAY))
        ${f.where}
      GROUP BY rf.horse_name, rf.dam
      ORDER BY last_race_id DESC
      LIMIT ?`,
    [retryDays, ...f.params, limit]
  );
  return rows;
}

function daysBefore(ymd, n) {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) - n));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function previousYmd(ymd) {
  return daysBefore(ymd, 1);
}

/** 勝ち馬をさかのぼる日数。日付が変わった直後（その日の出馬表がまだ無い時間）も前の週の勝ち馬を拾う。 */
const WINNER_LOOKBACK_DAYS = 7;

/**
 * おまかせの順（勝ち馬（その日→直近7日の新しい順）→ 前走勝ちの出走馬 → 残りの出走馬 → その他の未登録馬）で、
 * 重ならないように limit 頭まで選ぶ。最後の「その他」は空き枠を無駄にしないため（最後に走った日が新しい順）。
 */
function autoSteps(date) {
  return [
    { mode: 'winners', date },
    { mode: 'winners', date: previousYmd(date), fromDate: daysBefore(date, WINNER_LOOKBACK_DAYS) },
    { mode: 'entries_won_last', date },
    { mode: 'entries', date },
    { mode: 'all', date },
  ];
}

async function listAutoTargets(conn, { date, limit, retryDays }) {
  const picked = new Map();
  for (const { mode, date: d, fromDate } of autoSteps(date)) {
    if (picked.size >= limit) break;
    for (const t of await listTargets(conn, { mode, date: d, fromDate, limit, retryDays })) {
      const key = `${t.horse_name}|${t.dam}`;
      if (!picked.has(key) && picked.size < limit) picked.set(key, { ...t, step: mode });
    }
  }
  return [...picked.values()];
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
  const auto = getOpt('auto', null);
  const winners = getOpt('winners', null);
  const entries = getOpt('entries', null);
  const all = process.argv.includes('--all');
  if ([auto, winners, entries, all].filter(Boolean).length !== 1) {
    throw new Error('対象を1つ指定: --auto=YYYYMMDD / --winners=YYYYMMDD / --entries=YYYYMMDD / --all');
  }
  const mode = auto ? 'auto' : winners ? 'winners' : entries ? 'entries' : 'all';
  const date = auto || winners || entries || null;
  const maxFetch = Number(getOpt('max-fetch', '5'));
  const retryDays = Number(getOpt('retry-days', '30'));
  const dryRun = process.argv.includes('--dry-run');

  const config = require('../config/config.js');
  const conn = await mysql.createConnection({ ...config.mysql, charset: 'utf8mb4' });
  const jbis = createJbisFetcher();
  const stats = { found: 0, bySire: 0, miss: 0, errors: 0 };
  let consecutiveErrors = 0;

  try {
    const targets = mode === 'auto'
      ? await listAutoTargets(conn, { date, limit: maxFetch, retryDays })
      : await listTargets(conn, { mode, date, limit: maxFetch, retryDays });
    const label = { auto: `${date} のおまかせ`, winners: `${date} の勝ち馬`, entries: `${date} の出走馬`, all: '出馬表の全頭' }[mode];
    console.log(`[INFO] ${label}のうち未登録 ${targets.length} 頭（出馬表全体の未登録 ${await countRemaining(conn)} 頭）`);

    for (const t of targets) {
      const horse = { horseName: t.horse_name, birthYear: toBirthYear(t.birthyear), damName: t.dam, sireName: t.sire };
      let rows;
      try {
        const html = await jbis.fetchJbis(buildHorseSearchUrl(t.horse_name));
        if (!looksLikeSearchResult(html)) {
          throttle.markBlocked('検索結果でないページ');
          const err = new Error('検索結果でないページが返った（WAF の確認ページの可能性）');
          err.blocked = true;
          throw err;
        }
        rows = parseRacehorseSearch(html);
        consecutiveErrors = 0;
      } catch (e) {
        stats.errors += 1;
        consecutiveErrors += 1;
        console.error(`[ERROR] ${t.horse_name}: ${e.message || e}`);
        if (isBlockError(e)) {
          console.error('[STOP] JBIS に止められたしるしがあるので、今回はここまで');
          process.exitCode = 2;
          break;
        }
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
        if (method === 'search_sire') stats.bySire += 1;
        const why = { winners: '勝ち馬', entries_won_last: '前走勝ち', entries: '出走馬', all: 'その他' }[t.step] || '';
        const note = method === 'search_sire' ? `、父で決定（母 出馬表 ${t.dam} / JBIS ${hit.damName}）` : '';
        console.log(`[OK] ${t.horse_name} → ${hit.jbisId}${why ? `（${why}${note}）` : note ? `（${note.slice(1)}）` : ''}`);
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

module.exports = { targetFilter, previousYmd, daysBefore, autoSteps, listAutoTargets, listTargets, saveHit, saveMiss, looksLikeSearchResult, isBlockError };
