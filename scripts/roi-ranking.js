#!/usr/bin/env node
/**
 * 回収率ランキング（analysis_runner から集計）。
 *
 *   node scripts/roi-ranking.js --by=sire [--from=20261201] [--to=20261231] [--venue=大井]
 *        [--min=30] [--top=30] [--sort=roi|exmax|place|win] [--where="track_condition='不良'"]
 *
 *   --by     集計の軸。analysis_runner の列名（sire, broodmare_sire, sire_line, bms_line, sire_line_major,
 *            trainer_name, jockey, frame_number, horse_number, running_style, track_condition, distance_m など）。
 *            カンマ区切りで掛け合わせもできる（例: --by=track_condition,sire_line）
 *   --venue  会場名（venue_master の表記）。省略時はばんえい（帯広）を除く全会場
 *   --sort   roi=単勝回収率（既定）、exmax=いちばん高い単勝を除いた回収率、place=複勝回収率、win=勝率
 *   --where  追加の絞り込み（SQL の条件をそのまま渡す。手元の分析用）
 *
 * 先に node scripts/build-analysis-runner.js で analysis_runner を作っておくこと。
 */
const mysql = require('mysql2/promise');
const config = require('../config/config');

const COLUMN = /^[a-z_]+$/;

/** 集計の軸・絞り込みに使ってよい列（MCP など外から受けるときはここに限る） */
const DIMENSIONS = {
  sire: '父', broodmare_sire: '母父', sire_sire: '父の父', bms_sire: '母父の父',
  sire_line: '父の小系統', sire_line_major: '父の大系統', bms_line: '母父の小系統', bms_line_major: '母父の大系統',
  trainer_name: '厩舎', jockey: '騎手', jockey_affiliation: '騎手の所属', jockey_away: '他場の騎手(1/0)', apprentice: '見習い(1/0)',
  venue: '会場', race_class: 'クラス', distance_m: '距離', track_condition: '馬場', weather: '天候', race_no: 'レース番号',
  frame_number: '枠', horse_number: '馬番', running_style: '脚質', sex: '性', age: '年齢', heads: '頭数',
  prev_finish_position: '前走着順', win_streak_before: 'それまでの連勝数',
  temp_band: '日平均気温の帯（5℃刻み）',
};

function parseArgs(argv) {
  const o = {};
  for (const a of argv) {
    const m = a.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (m) o[m[1]] = m[2] === undefined ? true : m[2];
  }
  return o;
}

function ymd(s, name) {
  if (s == null || s === '') return null;
  const t = String(s).replace(/-/g, '');
  if (!/^\d{8}$/.test(t)) throw new Error(`${name} は YYYYMMDD か YYYY-MM-DD: ${s}`);
  return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
}

function buildQuery(opts) {
  const by = String(opts.by || 'sire').split(',').map((s) => s.trim());
  for (const c of by) if (!COLUMN.test(c)) throw new Error(`--by の列名が不正: ${c}`);
  const where = ['1=1'];
  const params = [];
  if (opts.venue) {
    where.push('venue = ?');
    params.push(opts.venue);
  } else {
    where.push('venue_code <> 3');
  }
  const from = ymd(opts.from, 'from');
  const to = ymd(opts.to, 'to');
  if (from) { where.push('race_date >= ?'); params.push(from); }
  if (to) { where.push('race_date <= ?'); params.push(to); }
  // filters: { 列名: 値 か 値の配列 }。列は DIMENSIONS に限る
  for (const [col, val] of Object.entries(opts.filters || {})) {
    if (!Object.prototype.hasOwnProperty.call(DIMENSIONS, col)) throw new Error(`絞り込みに使えない列: ${col}`);
    const vals = Array.isArray(val) ? val : [val];
    if (!vals.length) continue;
    where.push(`${col} IN (${vals.map(() => '?').join(',')})`);
    params.push(...vals);
  }
  if (opts.where) where.push(`(${opts.where})`);
  for (const c of by) where.push(`${c} IS NOT NULL`);
  const sortCol = { roi: 'win_roi', exmax: 'win_roi_ex_max', place: 'place_roi', win: 'win_rate' }[opts.sort || 'roi'];
  if (!sortCol) throw new Error(`--sort は roi|exmax|place|win: ${opts.sort}`);
  const min = Math.max(1, Number(opts.min || 30));
  const top = Math.min(200, Math.max(1, Number(opts.top || 30)));
  const sql = `
    SELECT ${by.join(', ')},
           COUNT(*) AS runs, SUM(win) AS wins, SUM(top3) AS top3,
           ROUND(100 * SUM(win) / COUNT(*), 1) AS win_rate,
           ROUND(100 * SUM(top3) / COUNT(*), 1) AS top3_rate,
           ROUND(SUM(win_payout) / COUNT(*)) AS win_roi,
           ROUND((SUM(win_payout) - MAX(win_payout)) / COUNT(*)) AS win_roi_ex_max,
           ROUND(SUM(place_payout) / COUNT(*)) AS place_roi,
           SUM(win_payout >= 1000) AS big_wins,
           MAX(win_payout) AS max_payout
      FROM analysis_runner
     WHERE ${where.join(' AND ')}
     GROUP BY ${by.join(', ')}
    HAVING runs >= ?
     ORDER BY ${sortCol} DESC, runs DESC
     LIMIT ?`;
  return { sql, params: [...params, min, top], by };
}

/** analysis_runner の対象件数（同じ絞り込みで） */
function buildBaseQuery(opts) {
  const { sql, params } = buildQuery({ ...opts, min: 1, top: 1 });
  const where = sql.match(/WHERE([\s\S]*?)GROUP BY/)[1];
  return { sql: `SELECT COUNT(*) AS runs, ROUND(SUM(win_payout) / COUNT(*)) AS win_roi, ROUND(SUM(place_payout) / COUNT(*)) AS place_roi FROM analysis_runner WHERE ${where}`, params: params.slice(0, -2) };
}

/** ランキングを取る（CLI と MCP で共用） */
async function fetchRanking(conn, opts) {
  const { sql, params, by } = buildQuery(opts);
  const b = buildBaseQuery(opts);
  const [[base]] = await conn.query(b.sql, b.params);
  const [rows] = await conn.query(sql, params);
  return { by, base, rows };
}

const HEAD = { runs: '出走', wins: '勝', win_rate: '勝率%', top3_rate: '3着内%', win_roi: '単回収%', win_roi_ex_max: '最高除く%', place_roi: '複回収%', big_wins: '10倍勝', max_payout: '最高単勝' };

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const conn = await mysql.createConnection(config.mysql);
  try {
    const { by, base, rows } = await fetchRanking(conn, opts);
    const cols = [...by, 'runs', 'wins', 'win_rate', 'top3_rate', 'win_roi', 'win_roi_ex_max', 'place_roi', 'big_wins', 'max_payout'];
    console.log(`# 対象 ${base.runs} 頭（全体の単回収 ${base.win_roi}% / 複回収 ${base.place_roi}%）`);
    console.log(['順位', ...cols.map((c) => HEAD[c] || c)].join('\t'));
    rows.forEach((r, i) => console.log([i + 1, ...cols.map((c) => r[c])].join('\t')));
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}

module.exports = { buildQuery, buildBaseQuery, fetchRanking, parseArgs, DIMENSIONS, HEAD };
