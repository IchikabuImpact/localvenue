'use strict';

/**
 * 調べもの用API（高配当・傾向・馬の戦績）の読み出し。読むだけで書き込みはしない。
 * race_id は YYYYMMDD + レース番号2桁 + 馬場コード2桁。期間は race_id の範囲で絞る。
 *
 * @copyright © 2026 IchikabuImpact
 * @license Commercial use prohibited without permission.
 */

// SQL に入れる集計キーはここから選ぶだけ（利用者の文字列をそのまま SQL に入れない）
const TREND_KEYS = {
  sire: 'f.sire',
  jockey: 'f.jockey_name',
  trainer: 'f.trainer_name',
  venue: 'MOD(f.race_id, 100)',
  distance: 'i.distance_m',
};

const BET_TYPES = { win: 'WIN', place: 'PLACE', quinella: 'QUINELLA' };

// 1回に返す行の上限（文脈の短い小さいモデルでも読める量）
const MAX_LIMIT = 30;

function idRange(from, to) {
  return [Number(`${from}0000`), Number(`${to}9999`)];
}

/** 馬連の馬番（例: 612 → [6, 12]、1012 → [10, 12]）を分ける */
function splitQuinella(n) {
  const v = Number(n);
  return [Math.floor(v / 100), v % 100];
}

class ResearchRepository {
  constructor({ pool }) {
    this._pool = pool;
  }

  async _q(sql, params = []) {
    const [rows] = await this._pool.query(sql, params);
    return rows;
  }

  /**
   * 高配当が出たレース。勝った（馬連なら1・2着の）馬の名前・騎手・調教師・父も返す。
   */
  async findUpsets({ from, to, bet, minPayout, babaCode = null, limit = 20 }) {
    const [lo, hi] = idRange(from, to);
    const params = [lo, hi, BET_TYPES[bet], minPayout];
    let venueSql = '';
    if (babaCode !== null) {
      venueSql = ' AND MOD(p.race_id, 100) = ?';
      params.push(babaCode);
    }
    params.push(Math.min(limit, MAX_LIMIT));
    const rows = await this._q(
      `SELECT p.race_id, p.horse_number, p.payout, p.popularity,
              i.race_title, i.distance_m, i.track_condition
         FROM race_payouts p
         LEFT JOIN race_info i ON i.race_id = CAST(p.race_id AS CHAR)
        WHERE p.race_id BETWEEN ? AND ? AND p.bet_type = ? AND p.payout >= ?${venueSql}
        ORDER BY p.payout DESC, p.race_id
        LIMIT ?`,
      params
    );
    if (!rows.length) return [];

    const ids = [...new Set(rows.map((r) => r.race_id))];
    const horses = await this._q(
      `SELECT r.race_id, r.horse_number, r.horse_name, r.official_finish_position AS pos,
              f.jockey_name, f.trainer_name, f.sire
         FROM race_results r
         LEFT JOIN racing_form f ON f.race_id = r.race_id AND f.horse_number = r.horse_number
        WHERE r.race_id IN (?)`,
      [ids]
    );
    const byRace = new Map();
    for (const h of horses) {
      const key = String(h.race_id);
      if (!byRace.has(key)) byRace.set(key, new Map());
      byRace.get(key).set(Number(h.horse_number), h);
    }
    return rows.map((r) => {
      const numbers = bet === 'quinella' ? splitQuinella(r.horse_number) : [Number(r.horse_number)];
      const inRace = byRace.get(String(r.race_id)) || new Map();
      return {
        raceId: String(r.race_id),
        payout: Number(r.payout),
        popularity: r.popularity === null ? null : Number(r.popularity),
        title: r.race_title || null,
        distance: r.distance_m ? Number(r.distance_m) : null,
        trackCondition: r.track_condition || null,
        horses: numbers.map((n) => {
          const h = inRace.get(n);
          return {
            number: n,
            name: h?.horse_name ?? null,
            position: h?.pos ?? null,
            jockey: h?.jockey_name ?? null,
            trainer: h?.trainer_name ?? null,
            sire: h?.sire ?? null,
          };
        }),
      };
    });
  }

  /**
   * 集計キーごとの出走数・勝利数・単勝/複勝回収率（100円を全出走に賭けたときの戻り）・穴勝ち数。
   * 穴勝ち = 単勝配当が upsetMin 円以上で勝ったこと。
   * newSireFirstCrop（2桁の生まれ年）を渡すと、初年度産駒がその年生まれの種牡馬（新種牡馬）の産駒だけに絞る。
   */
  async findTrends({ from, to, by, babaCode = null, newSireFirstCrop = null, minStarts = 20, upsetMin = 1000, sort = 'win_roi', limit = 15 }) {
    const key = TREND_KEYS[by];
    if (!key) throw new Error(`unknown trend key: ${by}`);
    const [lo, hi] = idRange(from, to);
    const params = [upsetMin, lo, hi];
    let where = '';
    if (babaCode !== null) {
      where += ' AND MOD(f.race_id, 100) = ?';
      params.push(babaCode);
    }
    if (newSireFirstCrop !== null) {
      where += ` AND f.sire IN (
        SELECT s.sire FROM racing_form s
         WHERE s.sire IS NOT NULL AND s.sire <> ''
         GROUP BY s.sire HAVING MIN(s.birthyear) >= ?)`;
      params.push(newSireFirstCrop);
    }
    params.push(minStarts, Math.min(limit, MAX_LIMIT));
    const order = sort === 'upset' ? 'upset_wins DESC, win_roi DESC' : 'win_roi DESC, upset_wins DESC';
    const rows = await this._q(
      `SELECT ${key} AS k,
              COUNT(*) AS starts,
              SUM(r.official_finish_position = 1) AS wins,
              SUM(r.official_finish_position <= 3) AS top3,
              ROUND(SUM(COALESCE(w.payout, 0)) / COUNT(*)) AS win_roi,
              ROUND(SUM(COALESCE(pl.payout, 0)) / COUNT(*)) AS place_roi,
              SUM(COALESCE(w.payout, 0) >= ?) AS upset_wins,
              MAX(w.payout) AS best_win
         FROM racing_form f
         JOIN race_results r ON r.race_id = f.race_id AND r.horse_number = f.horse_number
         LEFT JOIN race_info i ON i.race_id = CAST(f.race_id AS CHAR)
         LEFT JOIN race_payouts w ON w.race_id = f.race_id AND w.bet_type = 'WIN' AND w.horse_number = f.horse_number
         LEFT JOIN race_payouts pl ON pl.race_id = f.race_id AND pl.bet_type = 'PLACE' AND pl.horse_number = f.horse_number
        WHERE f.race_id BETWEEN ? AND ? AND r.official_finish_position IS NOT NULL
          AND ${key} IS NOT NULL${where}
        GROUP BY k
       HAVING starts >= ?
        ORDER BY ${order}
        LIMIT ?`,
      params
    );
    return rows.map((r) => ({
      key: r.k,
      starts: Number(r.starts),
      wins: Number(r.wins),
      top3: Number(r.top3),
      winRoi: Number(r.win_roi),
      placeRoi: Number(r.place_roi),
      upsetWins: Number(r.upset_wins),
      bestWin: r.best_win === null ? null : Number(r.best_win),
    }));
  }

  /** 1頭の戦績（新しい順）。勝ったレースは単勝配当と人気も返す */
  async findHorseRuns(name, limit = 10) {
    const rows = await this._q(
      `SELECT r.race_id, r.official_finish_position AS pos, r.jockey_name,
              f.trainer_name, f.sire, i.race_title, i.distance_m, i.track_condition,
              w.payout AS win_payout, w.popularity AS win_popularity,
              (SELECT COUNT(*) FROM race_results z WHERE z.race_id = r.race_id) AS field_size
         FROM race_results r
         LEFT JOIN racing_form f ON f.race_id = r.race_id AND f.horse_number = r.horse_number
         LEFT JOIN race_info i ON i.race_id = CAST(r.race_id AS CHAR)
         LEFT JOIN race_payouts w ON w.race_id = r.race_id AND w.bet_type = 'WIN' AND w.horse_number = r.horse_number
        WHERE r.horse_name = ?
        ORDER BY r.race_id DESC
        LIMIT ?`,
      [name, Math.min(limit, MAX_LIMIT)]
    );
    return rows.map((r) => ({
      raceId: String(r.race_id),
      position: r.pos === null ? null : Number(r.pos),
      fieldSize: Number(r.field_size),
      jockey: r.jockey_name || null,
      trainer: r.trainer_name || null,
      sire: r.sire || null,
      title: r.race_title || null,
      distance: r.distance_m ? Number(r.distance_m) : null,
      trackCondition: r.track_condition || null,
      winPayout: r.win_payout === null ? null : Number(r.win_payout),
      winPopularity: r.win_popularity === null ? null : Number(r.win_popularity),
    }));
  }
}

module.exports = { BET_TYPES, MAX_LIMIT, ResearchRepository, TREND_KEYS, splitQuinella };
