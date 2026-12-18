'use strict';

const express = require('express');
const {
  USAGE,
  buildDayListText,
  buildRaceId,
  buildRacecardText,
  parseRacecardQuery,
} = require('./racecard-text');
const {
  RESEARCH_USAGE,
  buildHorseText,
  buildTrendsText,
  buildUpsetsText,
  parseHorseQuery,
  parseTrendsQuery,
  parseUpsetsQuery,
} = require('./research-text');
const { convert: convertRaceRef } = require('../race-id/race-url-converter');

const CONVERT_USAGE = [
  'レースID・URL の変換:',
  '  curl "http://<このPC>:8132/convert?q=202612181121&format=text"',
  '  q には 当サイトのレースID（12桁）/ 楽天の RACEID（18桁）/ 当サイト・楽天・keiba.go.jp のURL のどれかを入れる',
  '  URL を渡すときは curl --get --data-urlencode "q=<URL>" を使う',
].join('\n');

// 日本語を \u に変換せず UTF-8 のまま返す。charset を明示してブラウザでも文字化けしないようにする
function sendJson(res, status, body) {
  res.status(status);
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.send(Buffer.from(JSON.stringify(body, null, 2) + '\n', 'utf8'));
}

function sendText(res, status, text) {
  res.status(status);
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.send(Buffer.from(text, 'utf8'));
}

function wantsText(req) {
  return String(req.query.format || '').toLowerCase() === 'text';
}

function usageResponse(res, req, status = 200, error = null) {
  if (wantsText(req)) return sendText(res, status, (error ? `エラー: ${error}\n\n` : '') + USAGE + '\n');
  return sendJson(res, status, { ok: !error, ...(error ? { error } : {}), usage: USAGE });
}

/**
 * 調べもの用の窓口を1つ作る。parse が引数を読み、run が DB を読み、build が文章を作る。
 */
function researchRoute({ repository, parse, run, build, logger, now }) {
  return async (req, res) => {
    try {
      const venues = await repository.findVenues();
      const q = parse(req.query, venues, { now: now() });
      if (!q.ok) {
        if (wantsText(req)) return sendText(res, 400, `エラー: ${q.error}\n\n${RESEARCH_USAGE}\n`);
        return sendJson(res, 400, { ok: false, error: q.error, usage: RESEARCH_USAGE });
      }
      const rows = await run(q);
      const text = build(q, rows, venues);
      if (wantsText(req)) return sendText(res, 200, text);
      return sendJson(res, 200, { ok: true, query: q, rows, text });
    } catch (e) {
      logger.error(`[api] ${req.path} failed:`, e);
      if (wantsText(req)) return sendText(res, 500, 'エラー: サーバーで問題が起きました\n');
      return sendJson(res, 500, { ok: false, error: 'サーバーで問題が起きました' });
    }
  };
}

/**
 * @param {{
 *   repository: import('./racecard-repository').RacecardRepository,
 *   research?: import('./research-repository').ResearchRepository,
 *   logger?: Console,
 *   now?: () => Date,
 * }} deps
 */
function createApiApp({ repository, research = null, logger = console, now = () => new Date(), siteUrl = null }) {
  const app = express();
  app.disable('x-powered-by');

  // レースID・URL の変換。DB は使わない。q に 12桁・楽天18桁・各サイトのURL のどれかを入れる
  app.get('/convert', (req, res) => {
    const r = convertRaceRef(String(req.query.q || ''), siteUrl);
    const status = r.ok ? 200 : 400;
    if (!wantsText(req)) return sendJson(res, status, r.ok ? r : { ...r, usage: CONVERT_USAGE });
    if (!r.ok) return sendText(res, status, `エラー: ${r.error}\n\n${CONVERT_USAGE}\n`);
    return sendText(res, 200, [
      `${r.date} ${r.venue} ${r.race_no}R`,
      `レースID: ${r.race_id}`,
      `楽天 RACEID: ${r.rakuten_race_id}`,
      `けんちゃん馬券☆WEB: ${r.urls.kenchanbaken}`,
      `楽天 出馬表: ${r.urls.rakuten_race_card}`,
      `楽天 結果: ${r.urls.rakuten_result}`,
      `地方競馬情報サイト 出馬表: ${r.urls.keiba_go_jp_race_card}`,
    ].join('\n') + '\n');
  });

  app.get('/', (req, res) => {
    if (!research) return usageResponse(res, req);
    if (wantsText(req)) return sendText(res, 200, `${USAGE}\n\n${RESEARCH_USAGE}\n\n${CONVERT_USAGE}\n`);
    return sendJson(res, 200, { ok: true, usage: USAGE, research_usage: RESEARCH_USAGE, convert_usage: CONVERT_USAGE });
  });

  if (research) {
    const route = (parse, run, build) => researchRoute({ repository, parse, run, build, logger, now });
    app.get('/upsets', route(parseUpsetsQuery, (q) => research.findUpsets(q), buildUpsetsText));
    app.get('/trends', route(parseTrendsQuery, (q) => research.findTrends(q), buildTrendsText));
    app.get('/horse', route(parseHorseQuery, (q) => research.findHorseRuns(q.name, q.limit), buildHorseText));
  }

  app.get('/racecard', async (req, res) => {
    try {
      if (!req.query.date && !req.query.baba && !req.query.race) return usageResponse(res, req);
      const venues = await repository.findVenues();
      const q = parseRacecardQuery(req.query, venues);
      if (!q.ok) return usageResponse(res, req, 400, q.error);

      if (q.babaCode === null) {
        const races = await repository.findDayRaces(q.date);
        const text = buildDayListText(q.date, races);
        if (wantsText(req)) return sendText(res, 200, text);
        return sendJson(res, 200, { ok: true, date: q.date, races, text });
      }

      const raceId = buildRaceId(q.date, q.babaCode, q.raceNo);
      const venue = venues.find((v) => v.code === q.babaCode).name;
      const race = await repository.findRace(raceId, q.babaCode);
      if (!race) {
        const day = (await repository.findDayRaces(q.date)).filter((r) => r.babaCode === q.babaCode);
        const error = day.length
          ? `${venue}${q.raceNo}R の出馬表はありません。この日の${venue}は ${day.map((r) => `${r.raceNo}R`).join(', ')} です`
          : `${q.date} の${venue}の出馬表はありません。date だけを指定すると、その日の開催の一覧が見られます`;
        if (wantsText(req)) return sendText(res, 404, `エラー: ${error}\n`);
        return sendJson(res, 404, { ok: false, error, race_id: raceId });
      }

      const text = buildRacecardText({ raceId, date: q.date, babaCode: q.babaCode, venue, raceNo: q.raceNo, ...race });
      if (wantsText(req)) return sendText(res, 200, text);
      return sendJson(res, 200, {
        ok: true,
        race_id: raceId,
        date: q.date,
        baba_code: q.babaCode,
        venue,
        race_no: q.raceNo,
        race_title: race.info?.race_title ?? null,
        horse_count: race.horses.length,
        text,
      });
    } catch (e) {
      logger.error('[api] /racecard failed:', e);
      if (wantsText(req)) return sendText(res, 500, 'エラー: サーバーで問題が起きました\n');
      return sendJson(res, 500, { ok: false, error: 'サーバーで問題が起きました' });
    }
  });

  app.use((req, res) => usageResponse(res, req, 404, `${req.path} はありません`));

  return app;
}

module.exports = { createApiApp, sendJson, sendText };
