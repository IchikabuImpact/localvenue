const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  buildHorseText,
  buildTrendsText,
  buildUpsetsText,
  parseHorseQuery,
  parsePeriod,
  parseTrendsQuery,
  parseUpsetsQuery,
  raceLabel,
} = require('../../../scripts/lib/api/research-text');
const { ResearchRepository, splitQuinella } = require('../../../scripts/lib/api/research-repository');
const { createApiApp } = require('../../../scripts/lib/api/api-app');

const VENUES = [{ code: 20, name: '大井' }, { code: 32, name: '佐賀' }, { code: 36, name: '門別' }];
// 2026-12-05 10:00 JST
const NOW = new Date('2026-12-05T01:00:00Z');

test('parsePeriod reads YYYYMM, "11月", from/to, and falls back to recent days', () => {
  assert.deepEqual(parsePeriod({ month: '202611' }, { now: NOW }), { ok: true, from: '20261101', to: '20261130', label: '2026年11月' });
  assert.equal(parsePeriod({ month: '11月' }, { now: NOW }).from, '20261101');
  // 今より先の月は前の年
  assert.equal(parsePeriod({ month: '12' }, { now: NOW }).from, '20261201');
  assert.equal(parsePeriod({ month: '2' }, { now: new Date('2026-01-10T00:00:00Z') }).from, '20250201');
  assert.equal(parsePeriod({ from: '20261101', to: '20261110' }, { now: NOW }).to, '20261110');
  const recent = parsePeriod({}, { now: NOW, defaultDays: 30 });
  assert.equal(recent.from, '20261106');
  assert.equal(recent.to, '20261205');
  assert.equal(parsePeriod({ month: '202613' }, { now: NOW }).ok, false);
  assert.equal(parsePeriod({ from: '20261131' }, { now: NOW }).ok, false);
  assert.equal(parsePeriod({ from: '20261110', to: '20261101' }, { now: NOW }).ok, false);
});

test('parseUpsetsQuery accepts Japanese bet names and venue names, and validates', () => {
  const q = parseUpsetsQuery({ month: '202611', bet: '単勝', venue: '大井' }, VENUES, { now: NOW });
  assert.equal(q.ok, true);
  assert.equal(q.bet, 'win');
  assert.equal(q.minPayout, 10000);
  assert.equal(q.babaCode, 20);
  assert.equal(parseUpsetsQuery({ bet: '馬連', limit: '99' }, VENUES, { now: NOW }).limit, 30);
  assert.equal(parseUpsetsQuery({ bet: '三連単' }, VENUES, { now: NOW }).ok, false);
  assert.equal(parseUpsetsQuery({ venue: '東京' }, VENUES, { now: NOW }).ok, false);
  assert.equal(parseUpsetsQuery({ min: '50' }, VENUES, { now: NOW }).ok, false);
});

test('parseTrendsQuery picks the key, and new_sire means first crop born two years ago', () => {
  const q = parseTrendsQuery({ by: '種牡馬', new_sire: '1' }, VENUES, { now: NOW });
  assert.equal(q.by, 'sire');
  assert.equal(q.newSireFirstCrop, 24);
  assert.equal(q.minStarts, 5);
  assert.equal(parseTrendsQuery({}, VENUES, { now: NOW }).newSireFirstCrop, null);
  assert.equal(parseTrendsQuery({}, VENUES, { now: NOW }).from, '20260907');
  assert.equal(parseTrendsQuery({ by: 'owner' }, VENUES, { now: NOW }).ok, false);
  assert.equal(parseTrendsQuery({ sort: 'upset' }, VENUES, { now: NOW }).sort, 'upset');
});

test('parseHorseQuery needs a name', () => {
  assert.deepEqual(parseHorseQuery({ name: ' ウインモアナ ' }), { ok: true, name: 'ウインモアナ', limit: 10 });
  assert.equal(parseHorseQuery({}).ok, false);
});

test('splitQuinella and raceLabel decode the numbers', () => {
  assert.deepEqual(splitQuinella(612), [6, 12]);
  assert.deepEqual(splitQuinella(1012), [10, 12]);
  assert.deepEqual(splitQuinella(102), [1, 2]);
  assert.equal(raceLabel('202611031120', VENUES), '2026年11月3日(火) 大井11R');
});

const UPSET_ROW = {
  raceId: '202611031120', payout: 11920, popularity: 9, title: 'Ｃ２', distance: 1200, trackCondition: '良',
  horses: [{ number: 7, name: 'アナバ', position: 1, jockey: '山田', trainer: '田中', sire: 'ベーカバド' }],
};

test('texts read naturally and say when nothing matched', () => {
  const uq = parseUpsetsQuery({ month: '202611' }, VENUES, { now: NOW });
  const u = buildUpsetsText(uq, [UPSET_ROW], VENUES);
  assert.match(u, /^2026年11月の単勝で10,000円以上の配当（配当の高い順、1件）/);
  assert.match(u, /1\. 2026年11月3日\(火\) 大井11R Ｃ２ 1200m 良: 単勝 11,920円（9番人気）/);
  assert.match(u, /1着 7番 アナバ（騎手 山田 \/ 調教師 田中 \/ 父 ベーカバド）/);
  assert.match(buildUpsetsText(uq, [], VENUES), /該当するレースはありませんでした/);

  const tq = parseTrendsQuery({ by: 'venue' }, VENUES, { now: NOW });
  const t = buildTrendsText(tq, [{ key: 32, starts: 100, wins: 9, top3: 27, winRoi: 120, placeRoi: 80, upsetWins: 3, bestWin: 5600 }], VENUES);
  assert.match(t, /1\. 佐賀: 100走 9勝 3着内27 \| 単勝回収率120% 複勝回収率80% \| 穴勝ち3回 最高単勝5,600円/);

  const h = buildHorseText({ name: 'アナバ' }, [{ raceId: '202611031120', position: 1, fieldSize: 12, jockey: '山田', trainer: '田中', sire: 'ベーカバド', title: 'Ｃ２', distance: 1200, trackCondition: '良', winPayout: 11920, winPopularity: 9 }], VENUES);
  assert.match(h, /父 ベーカバド \/ 調教師 田中/);
  assert.match(h, /- 2026年11月3日\(火\) 大井11R Ｃ２ 1200m 良: 1着\/12頭 単勝11,920円（9番人気） 騎手 山田/);
  assert.match(buildHorseText({ name: 'ナイウマ' }, [], VENUES), /見つかりませんでした/);
});

test('repository only runs SELECT and never puts user text into SQL', async () => {
  const seen = [];
  const pool = { query: async (sql, params) => { seen.push({ sql, params }); return [[]]; } };
  const repo = new ResearchRepository({ pool });
  await repo.findUpsets({ from: '20261101', to: '20261130', bet: 'win', minPayout: 10000, babaCode: 20, limit: 99 });
  await repo.findTrends({ from: '20261101', to: '20261130', by: 'sire', babaCode: null, newSireFirstCrop: 24, minStarts: 5 });
  await repo.findHorseRuns("x'; DROP TABLE race_results; --");
  for (const { sql } of seen) assert.match(sql.trim(), /^SELECT/);
  assert.deepEqual(seen[0].params, [202611010000, 202611309999, 'WIN', 10000, 20, 30]);
  assert.equal(seen[2].params[0], "x'; DROP TABLE race_results; --");
  await assert.rejects(repo.findTrends({ from: '20261101', to: '20261130', by: 'f.owner' }), /unknown trend key/);
});

async function request(app, path) {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    return await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      }).on('error', reject);
    });
  } finally {
    server.close();
  }
}

test('routes return text, explain bad input, and stay off without the research repository', async () => {
  const repository = { findVenues: async () => VENUES };
  const research = {
    findUpsets: async () => [UPSET_ROW],
    findTrends: async () => [],
    findHorseRuns: async () => [],
  };
  const app = createApiApp({ repository, research, now: () => NOW, logger: { error() {} } });
  const ok = await request(app, `/upsets?month=202611&bet=${encodeURIComponent('単勝')}&format=text`);
  assert.equal(ok.status, 200);
  assert.match(ok.body, /単勝 11,920円/);
  const bad = await request(app, '/upsets?bet=xyz&format=text');
  assert.equal(bad.status, 400);
  assert.match(bad.body, /bet=xyz/);
  const json = JSON.parse((await request(app, '/trends?by=jockey')).body);
  assert.equal(json.ok, true);
  assert.equal(json.query.by, 'jockey');
  assert.match((await request(app, '/?format=text')).body, /調べもの用API/);

  const plain = createApiApp({ repository, logger: { error() {} } });
  assert.equal((await request(plain, '/upsets')).status, 404);
});
