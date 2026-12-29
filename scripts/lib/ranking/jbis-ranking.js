'use strict';

const axios = require('axios');
const cheerio = require('cheerio');
const iconv = require('iconv-lite');
const mysql = require('mysql2/promise');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const HTTP_TIMEOUT_MS = 30000;
const RETRY_MAX = 3;
const RETRY_DELAY_MS = 3000;
const BLOCK_STATUSES = [403, 429, 503];

function buildRankingUrl(params) {
  const q = new URLSearchParams(params);
  return `https://www.jbis.or.jp/ranking/result/?${q.toString()}`;
}

function buildPeopleRankingUrl({ year, division, ranking, sort = 'prize', order = 'D', seqno = '' }) {
  return buildRankingUrl({
    sort,
    order,
    items: '100',
    ranking,
    y1: year,
    y2: year - 2,
    y3: year,
    kind: '1',
    division: String(division),
    racetype1: '',
    racetype2: '',
    y_f: year,
    y_t: year,
    hold: '0',
    corse1: '',
    corse2: '',
    condition: '1',
    distance_f: '',
    distance_t: '',
    horse: '',
    seqno: seqno ? String(seqno) : '',
    match: 'prefix',
  });
}

// ランキングのCSVダウンロード用URL（1回で全件。調教師は csvName='leadingTrainer'）
function buildPeopleRankingCsvUrl({ csvName, year, division, ranking, sort = 'prize', order = 'D' }) {
  const q = new URLSearchParams({
    sort,
    order,
    ranking,
    y1: year,
    y2: year - 2,
    y3: year,
    kind: '1',
    division: String(division),
    y_f: year,
    y_t: year,
    hold: '0',
    condition: '1',
    match: 'prefix',
    items: '100',
  });
  return `https://www.jbis.or.jp/ranking/csv/${csvName}/?${q.toString()}`;
}

function buildJuvenileSireRankingUrl({ year, division = 3, ranking = 2, sort = 'ranking', order = 'A', seqno = '' }) {
  return buildRankingUrl({
    sort,
    order,
    items: '100',
    ranking: String(ranking),
    y1: year,
    y2: year - 2,
    y3: year,
    kind: '1',
    division: String(division),
    y_f: year,
    y_t: year,
    hold: '0',
    condition: '1',
    distance_f: '',
    distance_t: '',
    horse: '',
    seqno: seqno ? String(seqno) : '',
    match: 'prefix',
  });
}

// 馬場状態コード（JBIS の condition パラメータ値 → ラベル）
const TRACK_CONDITION_MAP = {
  1: 'all',  // 総合（全馬場）
  2: '良',
  3: '稍重',
  4: '重',
  5: '不良',
};

// ラベル→コードの逆引き
const TRACK_CONDITION_CODES = Object.fromEntries(
  Object.entries(TRACK_CONDITION_MAP).map(([k, v]) => [v, Number(k)])
);

function buildSireRankingUrl(distance, conditionCode = 1, now = new Date(), seqno = '') {
  const yTo = now.getFullYear();
  const yFrom = yTo - 1;
  const y2 = yTo - 2;
  return buildRankingUrl({
    sort: 'ranking',
    order: 'A',
    items: '100',
    ranking: '7',
    y1: yTo,
    y2,
    y3: yTo,
    kind: '1',
    division: '3',
    racetype1: '3',
    racetype2: '2',
    y_f: yFrom,
    y_t: yTo,
    hold: '0',
    corse1: '',
    corse2: '',
    condition: String(conditionCode),
    distance_f: String(distance),
    distance_t: String(distance),
    horse: '',
    seqno: seqno ? String(seqno) : '',
    match: 'prefix',
  });
}

/**
 * JBIS のページを取る。呼ぶ側は先に jbis-throttle の waitForRateLimit() を呼んでおくこと。
 * やり直すときは、ここで retryDelayMs の待ちに加えて waitForRateLimit() も通すので、
 * やり直しも含めて送る間隔は7秒以上になる。応答が返るたびに markDone() で時刻を残す。
 * limiter はテスト用の差し替え口。
 */
async function fetchHtml(url, { axiosClient = axios, retryMax = RETRY_MAX, retryDelayMs = RETRY_DELAY_MS, responseType, limiter } = {}) {
  const throttle = limiter || require('../jbis-throttle');
  let lastErr;
  for (let attempt = 1; attempt <= retryMax; attempt += 1) {
    if (attempt > 1) await throttle.waitForRateLimit();
    try {
      const res = await axiosClient.get(url, {
        ...(responseType ? { responseType } : {}),
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ja,en-US;q=0.7,en;q=0.3',
          'Accept-Encoding': 'gzip, deflate, br',
          Referer: 'https://www.jbis.or.jp/ranking/',
        },
        timeout: HTTP_TIMEOUT_MS,
        decompress: true,
      });
      throttle.markDone();
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      return res.data;
    } catch (e) {
      throttle.markDone();  // 失敗（エラー応答・タイムアウト）でも、次の待ちはここから数える
      lastErr = e;
      const status = e.response?.status;
      // 403 / 429 / 503 は WAF などに止められたしるし。やり直さず、全バッチで休む
      if (BLOCK_STATUSES.includes(status)) {
        throttle.markBlocked(`HTTP ${status}`);
        e.blocked = true;
        throw e;
      }
      const wait = status === 429 ? retryDelayMs * attempt * 2 : retryDelayMs * attempt;
      console.warn(`[WARN] attempt ${attempt}/${retryMax} failed (${status || e.code || e.message}), retry in ${wait}ms...`);
      if (attempt < retryMax) await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  throw lastErr;
}

// JBISのCSVは Shift_JIS（CP932）で配信される
async function fetchCsv(url, options = {}) {
  const data = await fetchHtml(url, { ...options, responseType: 'arraybuffer' });
  return iconv.decode(Buffer.from(data), 'CP932');
}

// "a","b,c","d""e" 形式の1行を分割する
function splitCsvLine(line) {
  const cells = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { cells.push(cur); cur = ''; }
    else cur += ch;
  }
  cells.push(cur);
  return cells;
}

const toNumberOrNull = (s) => {
  const n = Number(String(s ?? '').replace(/,/g, ''));
  return s === '' || s == null || !Number.isFinite(n) ? null : n;
};

// リーディングトレーナーのCSVを行配列にする。調教師名は「笹野 博司(笠 松)」の形で所属が付いている
function parseTrainerRankingCsv(text) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const header = splitCsvLine(lines[0]);
  const col = (name) => header.indexOf(name);
  const idx = {
    rank: col('順位'), name: col('調教師名'), starts: col('出走回数'), wins: col('1着'),
    winRate: col('勝率'), placeRate: col('複勝率'), prize: col('収得賞金（万円）'),
  };
  if (idx.rank < 0 || idx.name < 0) throw new Error('CSVの見出しに「順位」「調教師名」がありません');
  const rows = [];
  for (const line of lines.slice(1)) {
    const c = splitCsvLine(line);
    const rank = parseInt(c[idx.rank], 10);
    const m = String(c[idx.name] || '').trim().match(/^(.*?)\s*\(([^)]*)\)$/);
    const trainerName = (m ? m[1] : String(c[idx.name] || '')).trim();
    if (!Number.isFinite(rank) || !trainerName) continue;
    rows.push({
      rank,
      trainerName,
      affiliation: m ? m[2].replace(/[\s　]+/g, '') : null,
      starts: toNumberOrNull(c[idx.starts]),
      wins: toNumberOrNull(c[idx.wins]),
      winRate: toNumberOrNull(c[idx.winRate]),
      placeRate: toNumberOrNull(c[idx.placeRate]),
      prizeMan: toNumberOrNull(c[idx.prize]),
    });
  }
  return rows;
}

function uniqueSortedBy(rows, keyFn) {
  const seen = new Set();
  return rows
    .sort((a, b) => a.rank - b.rank)
    .filter((row) => {
      const key = keyFn(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function parsePeopleRanking(html, { hrefContains, nameKey, maxRank = 100 }) {
  const $ = cheerio.load(html);
  const rows = [];
  $('.data-7__inner > div').each((_, row) => {
    const children = $(row).children('div');
    if (!children.length) return;
    const rank = parseInt($(children[0]).text().trim(), 10);
    if (!Number.isFinite(rank) || rank < 1 || rank > maxRank) return;
    const a = $(row).find(`a[href*="${hrefContains}"]`).first();
    if (!a.length) return;
    const name = a.text().trim();
    if (!name) return;
    rows.push({ rank, [nameKey]: name });
  });
  return uniqueSortedBy(rows, (row) => row.rank);
}

function parseSireRanking(html) {
  const $ = cheerio.load(html);
  const rows = [];
  $('.data-7__inner > div').each((_, row) => {
    const children = $(row).children('div');
    if (!children.length) return;
    const rank = parseInt($(children[0]).text().trim(), 10);
    if (!Number.isFinite(rank) || rank < 1 || rank > 100) return;
    const a = $(row).find('.jc-left a').filter((_, el) => /\/horse\/\d+\//.test($(el).attr('href') || '')).first();
    if (!a.length) return;
    const href = a.attr('href') || '';
    const matched = href.match(/\/horse\/(\d+)\//);
    if (!matched) return;
    const sireName = a.text().trim();
    if (!sireName) return;
    rows.push({ rank, sireId: matched[1], sireName });
  });
  return uniqueSortedBy(rows, (row) => row.sireId);
}

function parseHorseRanking(html, { maxRank = 100 } = {}) {
  const $ = cheerio.load(html);
  const rows = [];
  $('.data-7__inner > div').each((_, row) => {
    const children = $(row).children('div');
    if (!children.length) return;
    const rank = parseInt($(children[0]).text().trim(), 10);
    if (!Number.isFinite(rank) || rank < 1 || rank > maxRank) return;
    const a = $(row).find('.jc-left a, a').filter((_, el) => /\/horse\/\d+\//.test($(el).attr('href') || '')).first();
    if (!a.length) return;
    const href = a.attr('href') || '';
    const matched = href.match(/\/horse\/(\d+)\//);
    if (!matched) return;
    const horseName = a.text().trim();
    if (!horseName) return;
    rows.push({ rank, horseId: matched[1], horseName });
  });
  return uniqueSortedBy(rows, (row) => row.horseId);
}

// JBIS上の実際のrank番号からスコアを計算（地方調教師は rank300+ になりうるため負になることがある）
// 通常は scoreFromPosition を使うこと
function scoreFromRank(rank) {
  return Math.max(0, 101 - rank);
}

// 取得リスト内の0始まり順位からスコアを計算（実際のrank番号に依存しない）
// 0位→100点、99位→1点、100位以降→1点（"データなし"より常に高い）
function scoreFromPosition(position) {
  return Math.max(1, 100 - position);
}

function getAppConfig() {
  return require('../../../config/config.js');
}

async function createRankingConnection(mysqlClient = mysql, appConfig = getAppConfig()) {
  return mysqlClient.createConnection({
    host: appConfig.mysql.host,
    user: appConfig.mysql.user,
    password: appConfig.mysql.password,
    database: appConfig.mysql.database,
    port: appConfig.mysql.port,
    charset: 'utf8mb4',
  });
}

async function savePeopleRanking(rows, { year, table, nameColumn, nameKey, mysqlClient = mysql, appConfig }) {
  if (!rows.length) return 0;
  const conn = await createRankingConnection(mysqlClient, appConfig);
  try {
    await conn.beginTransaction();
    const sql = `
      INSERT INTO ${table} (year, ${nameColumn}, score)
      VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE score = VALUES(score)
    `;
    // rank番号に依存しない順位ベーススコア（地方は rank300+ になりうるため）
    for (let i = 0; i < rows.length; i++) {
      await conn.execute(sql, [year, rows[i][nameKey], scoreFromPosition(i)]);
    }
    await conn.commit();
    return rows.length;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    await conn.end();
  }
}

// 調教師ランキングを年ごとに入れ替える。予想に使うスコアは上位 scoredCount 人だけに付け、
// それより下は所属・成績だけ保存して score=0 にする（読み込み側は score > 0 だけを使う）
async function saveTrainerRanking(rows, { year, scoredCount = 100, mysqlClient = mysql, appConfig }) {
  if (!rows.length) return 0;
  const conn = await createRankingConnection(mysqlClient, appConfig);
  try {
    await conn.beginTransaction();
    await conn.execute('DELETE FROM trainer_ranking WHERE year = ?', [year]);
    const sql = `
      INSERT INTO trainer_ranking
        (year, trainer_name, affiliation, score, rank_position, starts, wins, win_rate, place_rate, prize_man)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      await conn.execute(sql, [
        year, r.trainerName, r.affiliation ?? null, i < scoredCount ? scoreFromPosition(i) : 0,
        r.rank ?? null, r.starts ?? null, r.wins ?? null, r.winRate ?? null, r.placeRate ?? null, r.prizeMan ?? null,
      ]);
    }
    await conn.commit();
    return rows.length;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    await conn.end();
  }
}

/**
 * ランキングに出てきた種牡馬が sire_master に無ければ、JBIS の馬IDと名前だけで行を作る。
 * 生年月日・父・母・AEI は fetch-sire-master.js が後から少しずつ埋める。既存の行は変えない。
 */
async function ensureSireMasterRows(conn, rows) {
  let created = 0;
  for (const r of rows) {
    const digits = String(r.sireId || '').replace(/\D/g, '');
    if (!digits || digits.length > 10 || !r.sireName) continue;
    const [res] = await conn.execute(
      "INSERT IGNORE INTO sire_master (jbis_id, sire_name, match_method) VALUES (?, ?, 'ranking')",
      [digits.padStart(10, '0'), r.sireName]
    );
    created += res && res.affectedRows ? res.affectedRows : 0;
  }
  if (created) console.log(`[INFO] sire_master に新しい種牡馬 ${created} 頭を追加`);
  return created;
}

async function saveSireRanking(rows, { distance, trackCondition = 'all', mysqlClient = mysql, appConfig }) {
  if (!rows.length) return 0;
  const conn = await createRankingConnection(mysqlClient, appConfig);
  try {
    await conn.beginTransaction();
    const sql = `
      INSERT INTO sire_ranking (distance_m, sire_id, sire_name, score, track_condition)
      VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        sire_name       = VALUES(sire_name),
        score           = VALUES(score)
    `;
    for (let i = 0; i < rows.length; i++) {
      await conn.execute(sql, [distance, rows[i].sireId, rows[i].sireName, scoreFromPosition(i), trackCondition]);
    }
    await ensureSireMasterRows(conn, rows);
    await conn.commit();
    return rows.length;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    await conn.end();
  }
}

async function saveJuvenileSireRanking(rows, { year, division = 3, mysqlClient = mysql, appConfig }) {
  if (!rows.length) return 0;
  const conn = await createRankingConnection(mysqlClient, appConfig);
  try {
    await conn.beginTransaction();
    const sql = `
      INSERT INTO juvenile_sire_ranking (year, division, sire_id, sire_name, score)
      VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        sire_name = VALUES(sire_name),
        score     = VALUES(score)
    `;
    for (let i = 0; i < rows.length; i++) {
      await conn.execute(sql, [year, division, rows[i].sireId, rows[i].sireName, scoreFromPosition(i)]);
    }
    await ensureSireMasterRows(conn, rows);
    await conn.commit();
    return rows.length;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    await conn.end();
  }
}

module.exports = {
  TRACK_CONDITION_MAP,
  TRACK_CONDITION_CODES,
  buildJuvenileSireRankingUrl,
  buildPeopleRankingCsvUrl,
  buildPeopleRankingUrl,
  buildRankingUrl,
  buildSireRankingUrl,
  ensureSireMasterRows,
  fetchCsv,
  fetchHtml,
  parseHorseRanking,
  parsePeopleRanking,
  parseSireRanking,
  parseTrainerRankingCsv,
  saveJuvenileSireRanking,
  savePeopleRanking,
  saveSireRanking,
  saveTrainerRanking,
  splitCsvLine,
  scoreFromRank,
  scoreFromPosition,
};
