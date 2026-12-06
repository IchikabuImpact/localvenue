'use strict';

const { narToRakutenRaceIdCandidates, buildRakutenResultUrl } = require('./rakuten-race-code');
const { parseRakutenResultHtml, isNotReadyText, pickResultTable } = require('./rakuten-result-parser');
const cheerio = require('cheerio');

class ResultNotReadyError extends Error { constructor(message) { super(message); this.exitCode = 2; } }
// レースそのものが中止（競走取止）。結果は保存せず、中止として記録する
class RaceCancelledError extends Error { constructor(message) { super(message); this.exitCode = 4; } }

class SaveResultUseCase {
  constructor({ resultClient, resultRepository, logger = console }) { this.resultClient = resultClient; this.resultRepository = resultRepository; this.logger = logger; }
  async execute({ raceId, bb }) {
    const candIds = narToRakutenRaceIdCandidates(raceId);
    if (!candIds.length) throw new Error(`Unsupported venue BB=${bb} (no Rakuten mapping)`);
    let html = null, usedRid = null, usedUrl = null, lastErr = null;
    for (const rid of candIds) {
      const url = buildRakutenResultUrl(rid);
      try {
        this.logger.log(`[try] ${url}`);
        const h = await this.resultClient.fetchHtml(url);
        const $ = cheerio.load(h);
        if (isNotReadyText($('body').text())) throw new ResultNotReadyError(`Result not ready yet: ${url}`);
        const table = pickResultTable($);
        if (table && table.length) { html = h; usedRid = rid; usedUrl = url; break; }
        lastErr = new Error('result table not found');
      } catch (e) { if (e.exitCode === 2) throw e; lastErr = e; }
    }
    if (!html) throw new Error(`failed to fetch any Rakuten page. tried=${candIds.join(', ')} last=${lastErr?.message || lastErr}`);
    this.logger.log(`[info] Rakuten RACEID=${usedRid} ← ${usedUrl}`);
    const { rows, payouts, raceCancelled } = parseRakutenResultHtml(html);
    // 結果行が0＝テーブル構造はあるがデータ未反映（Rakutenページの過渡状態）→ 未確定扱いでスキップ
    if (!rows.length) throw new ResultNotReadyError(`Result table empty (no rows): ${usedUrl}`);
    if (raceCancelled) {
      await this.resultRepository.connect();
      try {
        // 以前に着順付きで保存してしまった結果・評価があれば消す
        await this.resultRepository.saveCancelled({ raceId, reason: '取止' });
      } finally { try { await this.resultRepository.close(); } catch { /* ignore */ } }
      this.logger.log(`[OK] race_id=${raceId} → 競走中止（取止）として記録`);
      throw new RaceCancelledError(`Race cancelled (取止): ${usedUrl}`);
    }
    if (!payouts.length) this.logger.warn('[WARN] 払戻テーブルが見つかりませんでした（未発表 or DOM差異の可能性）');
    await this.resultRepository.connect();
    try {
      await this.resultRepository.save({ raceId, rows, payouts });
      if (payouts.length) this.logger.log(`[OK] race_id=${raceId} → upsert ${payouts.length} rows into race_payouts`);
      this.logger.log(`[OK] race_id=${raceId} → upsert ${rows.length} rows into race_results`);
      return { rows, payouts, usedRid, usedUrl };
    } finally { try { await this.resultRepository.close(); } catch { /* ignore */ } }
  }
}
module.exports = { SaveResultUseCase, ResultNotReadyError, RaceCancelledError };
