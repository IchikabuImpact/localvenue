#!/usr/bin/env node
/**
 * 分析用テーブル analysis_runner を作り直す。
 *
 * 出馬表・結果・払戻・レース情報を1頭1行にまとめ、前走着順・連勝数・休み明け日数・開催日の気温も付ける。
 * 元データから何度でも作れる派生データなので、毎回全件入れ替える。
 *
 *   node scripts/build-analysis-runner.js
 *
 * 使い方の例（クエリーで回収率ランキング）は scripts/roi-ranking.js を参照。
 */
const mysql = require('mysql2/promise');
const config = require('../config/config');
const { buildFatherLookup, fatherOf, sireLine } = require('./lib/sire-line');
const { valueAtPost } = require('./fetch-venue-weather');

/** 出馬表・結果の会場表記の別名（JBIS 等の表記 → 開催場） */
const AFFILIATION_ALIAS = { 小林: '大井', 西脇: '園田' };

function raceClass(title) {
  const t = String(title || '').normalize('NFKC');
  if (/新馬/.test(t)) return '2歳新馬';
  if (/2歳/.test(t)) return '2歳';
  if (/3歳/.test(t) && !/3上|3歳以上/.test(t)) return '3歳';
  if (/G[I1]|重賞|Jpn|オープン|OP/.test(t)) return '重賞OP';
  const m = t.match(/([ABC])(\d)?/);
  if (m) return m[1] === 'C' ? (m[2] ? `C${m[2]}` : 'C') : 'A・B';
  return '他';
}

/** "△杉山海 (大井)" → { jockey: '杉山海', affiliation: '大井', apprentice: true } */
function parseJockey(name) {
  const s = String(name || '').trim();
  const m = s.match(/^([△▲☆◇★]?)\s*(.*?)\s*(?:\((.+)\))?$/);
  if (!m) return { jockey: s || null, affiliation: null, apprentice: false };
  const aff = m[3] ? (AFFILIATION_ALIAS[m[3]] || m[3]) : null;
  return { jockey: m[2] || null, affiliation: aff, apprentice: Boolean(m[1]) };
}

function ymdToDate(ymd) {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

function daysBetween(a, b) {
  const t = (s) => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
  return Math.round((t(b) - t(a)) / 86400000);
}

/**
 * 結果の行（race_id 昇順）から analysis_runner の行を作る。DB に依存しないのでテストできる。
 */
function buildRows({ results, payouts, info, venues, father = new Map(), weather = new Map(), hourly = new Map() }) {
  const lineCache = new Map();
  const lineOf = (name) => {
    if (!name) return { sire: null, line: null, major: null };
    if (!lineCache.has(name)) lineCache.set(name, { sire: fatherOf(name, father), ...sireLine(name, father) });
    return lineCache.get(name);
  };
  const win = new Map();
  const place = new Map();
  for (const p of payouts) {
    const k = `${p.race_id}-${p.horse_number}`;
    if (p.bet_type === 'WIN') win.set(k, p);
    else if (p.bet_type === 'PLACE') place.set(k, p);
  }
  const heads = new Map();
  for (const r of results) heads.set(String(r.race_id), (heads.get(String(r.race_id)) || 0) + 1);

  const history = new Map(); // 馬名|母名 → { raceId, pos, venue, dist, streak }
  const rows = [];
  for (const r of results) {
    const id = String(r.race_id);
    const ymd = id.slice(0, 8);
    const venueCode = Number(id.slice(10, 12));
    const venue = venues.get(venueCode) || null;
    const ri = info.get(id) || {};
    const key = `${r.horse_name}|${r.dam}`;
    const prev = history.get(key);
    const j = parseJockey(r.jockey_name);
    const k = `${id}-${r.horse_number}`;
    const isWin = r.official_finish_position === 1;
    const sa = String(r.sex_age || '');
    const wx = weather.get(`${venueCode}|${ymdToDate(ymd)}`) || {};
    const hx = hourly.get(`${venueCode}|${ymdToDate(ymd)}`);
    const sl = lineOf(r.sire);
    const bl = lineOf(r.broodmare_sire);
    rows.push({
      race_id: r.race_id,
      horse_number: r.horse_number,
      race_date: ymdToDate(ymd),
      venue_code: venueCode,
      venue,
      race_no: Number(id.slice(8, 10)),
      post_time: ri.race_start_time || null,
      race_title: ri.race_title || null,
      race_class: raceClass(ri.race_title),
      distance_m: ri.distance_m || null,
      track_condition: ri.track_condition || null,
      weather: ri.weather || null,
      temp_avg: wx.temp_avg ?? null,
      temp_max: wx.temp_max ?? null,
      temp_min: wx.temp_min ?? null,
      precipitation_mm: wx.precipitation_mm ?? null,
      temp_at_post: valueAtPost(hx, ri.race_start_time, 'temp'),
      humidity_at_post: hx ? (v => v == null ? null : Math.round(v))(valueAtPost(hx, ri.race_start_time, 'humidity')) : null,
      heads: heads.get(id),
      frame_number: r.frame_number,
      horse_name: r.horse_name,
      dam: r.dam || null,
      sire: r.sire || null,
      broodmare_sire: r.broodmare_sire || null,
      sire_sire: sl.sire ? String(sl.sire).replace(/\(.*?\)/g, '').trim() : null,
      sire_line: sl.line,
      sire_line_major: sl.major,
      bms_sire: bl.sire ? String(bl.sire).replace(/\(.*?\)/g, '').trim() : null,
      bms_line: bl.line,
      bms_line_major: bl.major,
      sex: sa.slice(0, 1) || null,
      age: /\d/.test(sa) ? Number(sa.replace(/\D/g, '')) : null,
      trainer_name: r.trainer_name || null,
      jockey_name: r.jockey_name || null,
      jockey: j.jockey,
      jockey_affiliation: j.affiliation,
      jockey_away: j.affiliation && venue && j.affiliation !== venue ? 1 : 0,
      apprentice: j.apprentice ? 1 : 0,
      running_style: r.running_style || null,
      carried_weight: r.carried_weight,
      horse_weight: r.horse_weight,
      horse_weight_diff: r.horse_weight_diff,
      finish_position: r.official_finish_position,
      win: isWin ? 1 : 0,
      top3: r.official_finish_position <= 3 ? 1 : 0,
      win_payout: isWin ? (win.get(k)?.payout || 0) : 0,
      place_payout: r.official_finish_position <= 3 ? (place.get(k)?.payout || 0) : 0,
      win_popularity: isWin ? (win.get(k)?.popularity ?? null) : null,
      prev_race_id: prev ? prev.raceId : null,
      prev_finish_position: prev ? prev.pos : null,
      prev_venue_code: prev ? prev.venue : null,
      prev_distance_m: prev ? prev.dist : null,
      days_since_prev: prev ? daysBetween(String(prev.raceId).slice(0, 8), ymd) : null,
      win_streak_before: prev ? prev.streak : 0,
    });
    history.set(key, {
      raceId: r.race_id,
      pos: r.official_finish_position,
      venue: venueCode,
      dist: ri.distance_m || null,
      streak: isWin ? (prev ? prev.streak : 0) + 1 : 0,
    });
  }
  return rows;
}

/** venue_weather_hourly の行 → Map("会場|日付" → Map(時 → 行)) */
function groupHourly(rows) {
  const out = new Map();
  for (const r of rows) {
    const k = `${r.venue_code}|${r.d}`;
    if (!out.has(k)) out.set(k, new Map());
    out.get(k).set(Number(r.hour), r);
  }
  return out;
}

async function main() {
  const conn = await mysql.createConnection(config.mysql);
  try {
    const [results] = await conn.query(
      `SELECT rr.race_id, rr.horse_number, rr.frame_number, rr.official_finish_position, rr.jockey_name,
              rf.horse_name, rf.dam, rf.sire, rf.broodmare_sire, rf.sex_age, rf.trainer_name, rf.running_style,
              rf.carried_weight, rf.horse_weight, rf.horse_weight_diff
         FROM race_results rr
         JOIN racing_form rf ON rf.race_id = rr.race_id AND rf.horse_number = rr.horse_number
        WHERE rr.official_finish_position > 0
        ORDER BY rr.race_id, rr.horse_number`
    );
    const [payouts] = await conn.query(
      "SELECT race_id, bet_type, horse_number, payout, popularity FROM race_payouts WHERE bet_type IN ('WIN','PLACE')"
    );
    const [infoRows] = await conn.query('SELECT race_id, race_title, distance_m, track_condition, weather, race_start_time FROM race_info');
    const [venueRows] = await conn.query('SELECT baba_code, venue FROM venue_master');
    const [sireRows] = await conn.query('SELECT sire_name, form_name, father_name FROM sire_master');
    const [hourlyRows] = await conn.query(
      "SELECT venue_code, DATE_FORMAT(obs_date, '%Y-%m-%d') AS d, hour, temp, humidity FROM venue_weather_hourly"
    );
    const [weatherRows] = await conn.query(
      "SELECT venue_code, DATE_FORMAT(obs_date, '%Y-%m-%d') AS d, temp_avg, temp_max, temp_min, precipitation_mm FROM venue_weather_daily"
    );
    const rows = buildRows({
      results,
      payouts,
      info: new Map(infoRows.map((i) => [String(i.race_id), i])),
      venues: new Map(venueRows.map((v) => [Number(v.baba_code), v.venue])),
      father: buildFatherLookup(sireRows),
      weather: new Map(weatherRows.map((w) => [`${w.venue_code}|${w.d}`, w])),
      hourly: groupHourly(hourlyRows),
    });

    const cols = Object.keys(rows[0] || {});
    await conn.beginTransaction();
    await conn.query('DELETE FROM analysis_runner');
    for (let i = 0; i < rows.length; i += 2000) {
      const chunk = rows.slice(i, i + 2000);
      await conn.query(`INSERT INTO analysis_runner (${cols.join(',')}) VALUES ?`, [chunk.map((r) => cols.map((c) => r[c]))]);
    }
    await conn.commit();
    console.log(`[DONE] analysis_runner ${rows.length} 行`);
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { buildRows, raceClass, parseJockey, groupHourly };
