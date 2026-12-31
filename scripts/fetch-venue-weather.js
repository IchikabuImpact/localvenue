#!/usr/bin/env node
/**
 * 会場ごとの日別気温・降水量を気象庁「過去の気象データ」から取って venue_weather_daily に入れる。
 *
 *   node scripts/fetch-venue-weather.js                 先月と今月（毎日の cron 用）
 *   node scripts/fetch-venue-weather.js --from=202605 --to=202701   月の範囲
 *   node scripts/fetch-venue-weather.js --venue=大井     会場を絞る
 *   node scripts/fetch-venue-weather.js --dry-run       DB に書かない
 *
 *   node scripts/fetch-venue-weather.js --hourly                       開催のあった会場×日の1時間ごとの値（直近3日、未取得のみ）
 *   node scripts/fetch-venue-weather.js --hourly --from=20260530 --to=20261231   日の範囲
 *
 * 日別は1リクエストで1観測所の1か月分、時別は1観測所の1日分。間隔は 5〜8 秒空ける。
 * 気温は会場に近い観測所の値（会場そのものの値ではない）。対応は VENUE_STATIONS。
 */
const axios = require('axios');
const mysql = require('mysql2/promise');

/** baba_code → 観測所。kind: s=気象台など（daily_s1）, a=アメダス（daily_a1） */
const VENUE_STATIONS = {
  3: { venue: '帯広ば', station: '帯広', prec: 20, block: '47417', kind: 's' },
  10: { venue: '盛岡', station: '盛岡', prec: 33, block: '47584', kind: 's' },
  11: { venue: '水沢', station: '江刺', prec: 33, block: '0236', kind: 'a' },
  18: { venue: '浦和', station: 'さいたま', prec: 43, block: '0363', kind: 'a' },
  19: { venue: '船橋', station: '船橋', prec: 45, block: '1236', kind: 'a' },
  20: { venue: '大井', station: '東京', prec: 44, block: '47662', kind: 's' },
  21: { venue: '川崎', station: '横浜', prec: 46, block: '47670', kind: 's' },
  22: { venue: '金沢', station: '金沢', prec: 56, block: '47605', kind: 's' },
  23: { venue: '笠松', station: '岐阜', prec: 52, block: '47632', kind: 's' },
  24: { venue: '名古屋', station: '名古屋', prec: 51, block: '47636', kind: 's' },
  27: { venue: '園田', station: '大阪', prec: 62, block: '47772', kind: 's' },
  28: { venue: '姫路', station: '姫路', prec: 63, block: '47769', kind: 's' },
  31: { venue: '高知', station: '高知', prec: 74, block: '47893', kind: 's' },
  32: { venue: '佐賀', station: '佐賀', prec: 85, block: '47813', kind: 's' },
  36: { venue: '門別', station: '日高門別', prec: 22, block: '0136', kind: 'a' },
};

/** 日別表の列の位置（0 が「日」） */
const COLUMNS = {
  s: { precipitation: 3, avg: 6, max: 7, min: 8 },
  a: { precipitation: 1, avg: 4, max: 5, min: 6 },
};

/** 時別表の列の位置（0 が「時」） */
const HOURLY_COLUMNS = {
  s: { precipitation: 3, temp: 4, humidity: 7 },
  a: { precipitation: 1, temp: 2, humidity: 5 },
};

function monthUrl({ prec, block, kind }, year, month) {
  const page = kind === 'a' ? 'daily_a1.php' : 'daily_s1.php';
  return `https://www.data.jma.go.jp/stats/etrn/view/${page}?prec_no=${prec}&block_no=${block}&year=${year}&month=${month}&day=&view=`;
}

function dayUrl({ prec, block, kind }, year, month, day) {
  const page = kind === 'a' ? 'hourly_a1.php' : 'hourly_s1.php';
  return `https://www.data.jma.go.jp/stats/etrn/view/${page}?prec_no=${prec}&block_no=${block}&year=${year}&month=${month}&day=${day}&view=`;
}

/**
 * 値の読み取り。")" は準正常値、"]" は資料不足値（どちらも数値として使う）。
 * "--" は該当なし（降水量なら 0）、"///" "×" "#" や空は欠測として null。
 */
function parseValue(text, { zeroForNone = false } = {}) {
  const t = String(text || '').replace(/<[^>]*>/g, '').replace(/[)\]\s]/g, '');
  if (t === '--') return zeroForNone ? 0 : null;
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/** 日別ページの HTML → [{ day, temp_avg, temp_max, temp_min, precipitation_mm }] */
function parseDailyPage(html, kind) {
  const col = COLUMNS[kind];
  const rows = [];
  for (const tr of String(html).match(/<tr class="mtx"[^>]*>[\s\S]*?<\/tr>/g) || []) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    const day = parseValue(cells[0]);
    if (!Number.isInteger(day) || day < 1 || day > 31) continue;
    rows.push({
      day,
      temp_avg: parseValue(cells[col.avg]),
      temp_max: parseValue(cells[col.max]),
      temp_min: parseValue(cells[col.min]),
      precipitation_mm: parseValue(cells[col.precipitation], { zeroForNone: true }),
    });
  }
  return rows;
}

/** 時別ページの HTML → [{ hour, temp, humidity, precipitation_mm }]（hour は 1〜24） */
function parseHourlyPage(html, kind) {
  const col = HOURLY_COLUMNS[kind];
  const rows = [];
  for (const tr of String(html).match(/<tr class="mtx"[^>]*>[\s\S]*?<\/tr>/g) || []) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    const hour = parseValue(cells[0]);
    if (!Number.isInteger(hour) || hour < 1 || hour > 24) continue;
    const hum = parseValue(cells[col.humidity]);
    rows.push({
      hour,
      temp: parseValue(cells[col.temp]),
      humidity: hum == null ? null : Math.round(hum),
      precipitation_mm: parseValue(cells[col.precipitation], { zeroForNone: true }),
    });
  }
  return rows;
}

/**
 * 発走時刻（"15:25"）の気温・湿度を、前後の正時の値から直線で計算する。hourly は Map(hour → 行)。
 */
function valueAtPost(hourly, postTime, key) {
  const m = String(postTime || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m || !hourly) return null;
  const h = Number(m[1]);
  const frac = Number(m[2]) / 60;
  const a = hourly.get(h)?.[key];
  const b = hourly.get(h + 1)?.[key];
  if (a == null && b == null) return null;
  if (a == null) return Number(b);
  if (b == null || frac === 0) return Number(a);
  return Math.round((Number(a) + (Number(b) - Number(a)) * frac) * 10) / 10;
}

function monthsBetween(from, to) {
  const out = [];
  let y = +from.slice(0, 4);
  let m = +from.slice(4, 6);
  const ey = +to.slice(0, 4);
  const em = +to.slice(4, 6);
  while (y < ey || (y === ey && m <= em)) {
    out.push([y, m]);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

function defaultRange(now = new Date()) {
  const jst = new Date(now.getTime() + 9 * 3600 * 1000);
  const y = jst.getUTCFullYear();
  const m = jst.getUTCMonth() + 1;
  const prev = m === 1 ? [y - 1, 12] : [y, m - 1];
  const fmt = ([yy, mm]) => `${yy}${String(mm).padStart(2, '0')}`;
  return { from: fmt(prev), to: fmt([y, m]) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((a) => {
    const m = a.match(/^--([a-z-]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }));
  if (args.hourly) return mainHourly(args, Boolean(args['dry-run']));
  const range = defaultRange();
  const from = String(args.from || range.from);
  const to = String(args.to || range.to);
  if (!/^\d{6}$/.test(from) || !/^\d{6}$/.test(to)) throw new Error('--from / --to は YYYYMM');
  const dryRun = Boolean(args['dry-run']);
  const venues = Object.entries(VENUE_STATIONS).filter(([, v]) => !args.venue || v.venue === args.venue);
  if (!venues.length) throw new Error(`会場が見つからない: ${args.venue}`);

  const config = require('../config/config');
  const conn = dryRun ? null : await mysql.createConnection(config.mysql);
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  let requests = 0;
  let saved = 0;
  let errors = 0;
  try {
    for (const [y, m] of monthsBetween(from, to)) {
      for (const [code, st] of venues) {
        if (requests > 0) await sleep(5000 + Math.floor(Math.random() * 3000));
        requests += 1;
        let rows;
        try {
          const res = await axios.get(monthUrl(st, y, m), {
            timeout: 30000,
            headers: { 'User-Agent': 'localvenue-weather/1.0' },
            responseType: 'text',
          });
          rows = parseDailyPage(res.data, st.kind);
        } catch (e) {
          errors += 1;
          console.error(`[ERROR] ${y}/${m} ${st.venue}(${st.station}): ${e.message}`);
          if (errors >= 3) throw new Error('エラーが3回続いたので止めます');
          continue;
        }
        const values = rows
          .map((r) => ({ ...r, date: `${y}-${String(m).padStart(2, '0')}-${String(r.day).padStart(2, '0')}` }))
          .filter((r) => r.date < today && (r.temp_avg != null || r.precipitation_mm != null));
        console.log(`[OK] ${y}/${String(m).padStart(2, '0')} ${st.venue}(${st.station}) ${values.length} 日`);
        if (dryRun || !values.length) continue;
        await conn.query(
          `INSERT INTO venue_weather_daily (venue_code, obs_date, station_name, temp_avg, temp_max, temp_min, precipitation_mm, fetched_at)
           VALUES ? ON DUPLICATE KEY UPDATE station_name=VALUES(station_name), temp_avg=VALUES(temp_avg), temp_max=VALUES(temp_max),
             temp_min=VALUES(temp_min), precipitation_mm=VALUES(precipitation_mm), fetched_at=VALUES(fetched_at)`,
          [values.map((r) => [Number(code), r.date, st.station, r.temp_avg, r.temp_max, r.temp_min, r.precipitation_mm, new Date()])]
        );
        saved += values.length;
      }
    }
  } finally {
    if (conn) await conn.end();
  }
  console.log(`[DONE] 気象庁アクセス ${requests} / 保存 ${saved} 日分 / エラー ${errors}`);
}

function ymdDash(s) {
  const t = String(s).replace(/-/g, '');
  if (!/^\d{8}$/.test(t)) throw new Error(`日付は YYYYMMDD: ${s}`);
  return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
}

/** 開催のあった会場×日のうち、まだ24時間分そろっていないものの1時間ごとの値を取る */
async function mainHourly(args, dryRun) {
  const jstNow = new Date(Date.now() + 9 * 3600 * 1000);
  const today = jstNow.toISOString().slice(0, 10);
  const daysAgo = (n) => new Date(jstNow.getTime() - n * 86400000).toISOString().slice(0, 10);
  const from = args.from ? ymdDash(args.from) : daysAgo(3);
  const to = args.to ? ymdDash(args.to) : daysAgo(1);
  const config = require('../config/config');
  const conn = await mysql.createConnection(config.mysql);
  let requests = 0;
  let saved = 0;
  let errors = 0;
  try {
    const [targets] = await conn.query(
      `SELECT DISTINCT DATE_FORMAT(STR_TO_DATE(LEFT(ri.race_id, 8), '%Y%m%d'), '%Y-%m-%d') AS d, CAST(RIGHT(ri.race_id, 2) AS UNSIGNED) AS v
         FROM race_info ri
        WHERE LEFT(ri.race_id, 8) BETWEEN ? AND ?
          AND (SELECT COUNT(*) FROM venue_weather_hourly h
                WHERE h.venue_code = CAST(RIGHT(ri.race_id, 2) AS UNSIGNED)
                  AND h.obs_date = STR_TO_DATE(LEFT(ri.race_id, 8), '%Y%m%d')) < 24
        ORDER BY d, v`,
      [from.replace(/-/g, ''), to.replace(/-/g, '')]
    );
    const list = targets.filter((t) => t.d < today && VENUE_STATIONS[t.v] && (!args.venue || VENUE_STATIONS[t.v].venue === args.venue));
    console.log(`[INFO] 時別の対象 ${list.length} 会場日（${from}〜${to}）`);
    for (const t of list) {
      const st = VENUE_STATIONS[t.v];
      const [y, mo, d] = t.d.split('-').map(Number);
      if (requests > 0) await sleep(5000 + Math.floor(Math.random() * 3000));
      requests += 1;
      let rows;
      try {
        const res = await axios.get(dayUrl(st, y, mo, d), { timeout: 30000, headers: { 'User-Agent': 'localvenue-weather/1.0' }, responseType: 'text' });
        rows = parseHourlyPage(res.data, st.kind);
        errors = 0;
      } catch (e) {
        errors += 1;
        console.error(`[ERROR] ${t.d} ${st.venue}(${st.station}): ${e.message}`);
        if (errors >= 3) throw new Error('エラーが3回続いたので止めます');
        continue;
      }
      console.log(`[OK] ${t.d} ${st.venue}(${st.station}) ${rows.length} 時間`);
      if (dryRun || !rows.length) continue;
      await conn.query(
        `INSERT INTO venue_weather_hourly (venue_code, obs_date, hour, station_name, temp, humidity, precipitation_mm, fetched_at)
         VALUES ? ON DUPLICATE KEY UPDATE station_name=VALUES(station_name), temp=VALUES(temp), humidity=VALUES(humidity),
           precipitation_mm=VALUES(precipitation_mm), fetched_at=VALUES(fetched_at)`,
        [rows.map((r) => [t.v, t.d, r.hour, st.station, r.temp, r.humidity, r.precipitation_mm, new Date()])]
      );
      saved += rows.length;
    }
  } finally {
    await conn.end();
  }
  console.log(`[DONE] 気象庁アクセス ${requests} / 保存 ${saved} 時間分`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}

module.exports = { VENUE_STATIONS, parseDailyPage, parseHourlyPage, parseValue, valueAtPost, monthUrl, dayUrl, monthsBetween, defaultRange };
