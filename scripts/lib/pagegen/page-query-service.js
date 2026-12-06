'use strict';

async function loadVenueMap(pool) {
  const [venues] = await pool.execute(`SELECT baba_code, venue FROM venue_master`);
  const map = new Map(venues.map(v => [String(v.baba_code).padStart(2, '0'), v.venue]));
  // NAR 補完コード
  const extras = { '10':'盛岡','11':'水沢','18':'浦和','19':'船橋','20':'大井','21':'川崎',
    '22':'金沢','23':'笠松','24':'名古屋','27':'園田','28':'姫路','31':'高知',
    '32':'佐賀','36':'門別','03':'帯広' };
  for (const [k, v] of Object.entries(extras)) map.set(k, v);
  return map;
}

async function loadDailyRoi(pool, isoDate) {
  const [rows] = await pool.execute(
    `SELECT * FROM prediction_roi_daily WHERE ymd = ?`, [isoDate]
  );
  return rows;
}

async function loadRaces(pool, ymdArg, modelArg) {
  const [rows] = await pool.execute(`
    SELECT
      base.race_id,
      p.model_version, p.memo, p.created_at,
      r.official_finish_position, r.horse_number as win_horse_number, r.win_payout,
      eval.win_hit, eval.win_payout as eval_win_return,
      eval.place_hit, eval.place_payout as eval_place_return,
      eval.quinella_hit, eval.quinella_payout as eval_quinella_return,
      ri.weather, ri.track_condition, ri.distance_m, ri.race_start_time, ri.race_title,
      fin.finish_summary,
      CASE WHEN rc.race_id IS NULL THEN 0 ELSE 1 END AS cancelled
    FROM (
      SELECT CAST(race_id AS CHAR) AS race_id FROM racing_form WHERE LEFT(CAST(race_id AS CHAR), 8) = ?
      UNION
      SELECT CAST(race_id AS CHAR) AS race_id FROM race_info WHERE LEFT(CAST(race_id AS CHAR), 8) = ?
    ) base
    LEFT JOIN prediction p
      ON CAST(p.race_id AS CHAR) = base.race_id
      AND (? IS NULL OR p.model_version = ?)
    LEFT JOIN (
      SELECT race_id, model_version, win_hit, win_payout, place_hit, place_payout, quinella_hit, quinella_payout
      FROM prediction_eval
    ) eval ON p.race_id = eval.race_id AND p.model_version = eval.model_version
    LEFT JOIN (
      SELECT
        race_id,
        MIN(horse_number) as horse_number,
        1 as official_finish_position,
        MIN(odds_final) as win_payout
      FROM race_results
      WHERE official_finish_position = 1
      GROUP BY race_id
    ) r ON CAST(r.race_id AS CHAR) = base.race_id
    LEFT JOIN race_info ri ON base.race_id = CAST(ri.race_id AS CHAR)
    LEFT JOIN (
      SELECT race_id,
        GROUP_CONCAT(
          CONCAT(official_finish_position, '着:', horse_number, ' ', horse_name)
          ORDER BY official_finish_position SEPARATOR ' / '
        ) AS finish_summary
      FROM race_results
      WHERE official_finish_position IN (1, 2, 3)
      GROUP BY race_id
    ) fin ON CAST(fin.race_id AS CHAR) = base.race_id
    LEFT JOIN race_cancellations rc ON CAST(rc.race_id AS CHAR) = base.race_id
    ORDER BY base.race_id ASC
  `, [ymdArg, ymdArg, modelArg, modelArg]);

  const raceMap = new Map();
  for (const r of rows) {
    if (!raceMap.has(r.race_id)) {
      raceMap.set(r.race_id, r);
      continue;
    }
    const current = raceMap.get(r.race_id);
    if (!current.created_at || (r.created_at && new Date(r.created_at) > new Date(current.created_at))) {
      raceMap.set(r.race_id, r);
    }
  }
  return Array.from(raceMap.values()).sort((a, b) => {
    const sA = String(a.race_id), sB = String(b.race_id);
    const vA = sA.slice(10, 12),  vB = sB.slice(10, 12);
    if (vA !== vB) return vA.localeCompare(vB);
    return sA.slice(8, 10).localeCompare(sB.slice(8, 10));
  });
}

async function loadRoiStats(pool, isoDate) {
  const [stats] = await pool.execute(`
    SELECT ymd, strategy, roi_percent, races, invest_yen, return_yen
    FROM prediction_roi_daily
    WHERE ymd >= DATE_SUB(?, INTERVAL 30 DAY)
    ORDER BY ymd ASC, strategy DESC
  `, [isoDate]);

  const dateStats = new Map();
  for (const s of stats) {
    // JST offset +9h を加算（toISOString はUTC返しのため1日ずれる）
    const dStr = s.ymd instanceof Date
      ? new Date(s.ymd.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10)
      : String(s.ymd).slice(0, 10);
    if (!dateStats.has(dStr)) dateStats.set(dStr, {});
    dateStats.get(dStr)[s.strategy] = s;
  }
  return dateStats;
}

async function loadRoiSummary(pool, isoDate, periodDays = 30) {
  const [rows] = await pool.execute(`
    SELECT summary_ymd, period_days, model_version, strategy, races, invest_yen, return_yen, roi_percent
    FROM prediction_roi_summary
    WHERE summary_ymd = ? AND period_days = ?
    ORDER BY model_version, strategy
  `, [isoDate, periodDays]);
  return rows;
}

module.exports = { loadVenueMap, loadDailyRoi, loadRaces, loadRoiStats, loadRoiSummary };
