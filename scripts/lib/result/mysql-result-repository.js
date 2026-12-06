'use strict';
const mysql = require('mysql2/promise');
const { resolvePool } = require('../db/pool-factory');

async function bulkInsertOrUpdate(pool, table, cols, rows, onDupCols) {
  if (!rows.length) return;
  const placeholders = rows.map(() => '(' + cols.map(() => '?').join(',') + ')').join(',');
  const params = rows.flatMap(r => cols.map(c => r[c]));
  const onDup = onDupCols.map(c => `${c}=VALUES(${c})`).join(', ');
  await pool.execute(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${placeholders} ON DUPLICATE KEY UPDATE ${onDup}`, params);
}

class MySqlResultRepository {
  constructor(opts) {
    const { pool, ownsPool } = resolvePool(opts);
    this._pool = pool;
    this._ownsPool = ownsPool;
  }

  async connect() {}
  async close() {
    if (this._ownsPool && this._pool) await this._pool.end().catch(() => {});
  }

  async save({ raceId, rows, payouts }) {
    const resultCols = ['race_id','frame_number','horse_number','horse_name','official_finish_position','dead_heat_group','dead_heat_order_in_group','finish_time','margin','jockey_name','odds_final','prize','disqualified','notes'];
    const resultRows = rows.map(r => ({
      race_id: raceId, frame_number: r.frame_number ?? null,
      horse_number: r.horse_number, horse_name: r.horse_name ?? null,
      official_finish_position: r.official_finish_position,
      dead_heat_group: r.dead_heat_group ?? null, dead_heat_order_in_group: r.dead_heat_order_in_group ?? null,
      finish_time: r.finish_time ?? null, margin: r.margin ?? null,
      jockey_name: r.jockey_name ?? null, odds_final: r.odds_final ?? null,
      prize: r.prize ?? null, disqualified: r.disqualified ? 1 : 0, notes: r.notes ?? null,
    }));
    await bulkInsertOrUpdate(this._pool, 'race_results', resultCols, resultRows,
      ['frame_number','horse_name','official_finish_position','dead_heat_group','dead_heat_order_in_group','finish_time','margin','jockey_name','odds_final','prize','disqualified','notes']);
    if (payouts.length) {
      const payoutCols = ['race_id','bet_type','horse_number','payout','popularity'];
      const payoutRows = payouts.map(p => ({ race_id: raceId, bet_type: p.bet_type, horse_number: p.horse_number, payout: p.payout ?? null, popularity: p.popularity ?? null }));
      await bulkInsertOrUpdate(this._pool, 'race_payouts', payoutCols, payoutRows, ['payout','popularity']);
    }
  }

  /**
   * 中止（競走取止）のレースを race_cancellations に記録し、
   * そのレースの結果・払戻・予想評価・回収率の行を消す（中止を「外れ」として数えないため）。
   */
  async saveCancelled({ raceId, reason = '取止' }) {
    const conn = await this._pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(
        `INSERT INTO race_cancellations (race_id, reason) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE reason = VALUES(reason)`,
        [raceId, reason]
      );
      for (const table of CANCELLED_RACE_TABLES) {
        await conn.execute(`DELETE FROM ${table} WHERE race_id = ?`, [raceId]);
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    } finally {
      conn.release();
    }
  }
}

// 中止のレースから消すテーブル（予想 prediction は残す）
const CANCELLED_RACE_TABLES = ['race_results', 'race_payouts', 'prediction_eval', 'prediction_roi'];

module.exports = { MySqlResultRepository, bulkInsertOrUpdate, CANCELLED_RACE_TABLES };
