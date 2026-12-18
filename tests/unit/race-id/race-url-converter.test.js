const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { convert, parse, VENUES } = require('../../../scripts/lib/race-id/race-url-converter');
const { RAKUTEN_BABA_CODE } = require('../../../scripts/lib/result/rakuten-race-code');
const { createApiApp } = require('../../../scripts/lib/api/api-app');
const { handleMessage } = require('../../../scripts/mcp-server');

const SITE = 'https://example.com';

const EXPECTED = {
  race_id: '202612181121',
  date: '2026-12-18',
  race_no: 11,
  baba_code: 21,
  venue: '川崎',
};

test('当サイトの12桁IDから各サイトのURLを作る', () => {
  const r = convert('202612181121', SITE);
  assert.equal(r.ok, true);
  assert.deepEqual({ race_id: r.race_id, date: r.date, race_no: r.race_no, baba_code: r.baba_code, venue: r.venue }, EXPECTED);
  assert.equal(r.source, 'kenchanbaken');
  assert.equal(r.rakuten_race_id, '202612182135080511');
  assert.equal(r.urls.kenchanbaken, 'https://example.com/202612181121.html');
  assert.equal(r.urls.rakuten_race_card, 'https://keiba.rakuten.co.jp/race_card/list/RACEID/202612182135080511');
  assert.equal(r.urls.rakuten_result, 'https://keiba.rakuten.co.jp/race_performance/list/RACEID/202612182135080511');
  assert.equal(r.urls.keiba_go_jp_race_card,
    'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_raceDate=2026%2F12%2F18&k_raceNo=11&k_babaCode=21');
});

test('当サイトのURLからも読める', () => {
  const r = parse('https://example.com/202612181121.html');
  assert.equal(r.ok, true);
  assert.equal(r.race_id, '202612181121');
});

test('楽天のURLから読み、楽天の RACEID はそのまま使う', () => {
  const r = convert('https://keiba.rakuten.co.jp/race_card/list/RACEID/202612182135100507/', SITE);
  assert.equal(r.ok, true);
  assert.equal(r.source, 'rakuten');
  assert.equal(r.race_id, '202612180721');
  assert.equal(r.venue, '川崎');
  assert.equal(r.race_no, 7);
  assert.equal(r.rakuten_race_id, '202612182135100507');
  assert.equal(r.urls.kenchanbaken, 'https://example.com/202612180721.html');
});

test('楽天の18桁だけでも読める', () => {
  assert.equal(parse('202612182135100507').race_id, '202612180721');
});

test('地方競馬情報サイトのURLから読む', () => {
  const r = parse('https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_raceDate=2026%2F12%2F18&k_raceNo=11&k_babaCode=21');
  assert.equal(r.ok, true);
  assert.equal(r.source, 'keiba.go.jp');
  assert.equal(r.race_id, '202612181121');
});

test('読めないもの・おかしい値はエラー', () => {
  for (const bad of ['', 'abc', '202612181199', '202613181121', '202612181399', 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceList?k_babaCode=21']) {
    const r = parse(bad);
    assert.equal(r.ok, false, bad);
    assert.ok(r.error, bad);
  }
});

test('楽天の会場コード表が結果バッチの表と同じ', () => {
  const fromConverter = Object.fromEntries(Object.entries(VENUES).map(([bb, v]) => [bb, [v.rakuten]]));
  assert.deepEqual(fromConverter, { ...RAKUTEN_BABA_CODE });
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

test('API /convert は JSON とテキストで返す', async () => {
  const app = createApiApp({ repository: {}, siteUrl: SITE });
  const json = await request(app, `/convert?q=${encodeURIComponent('https://keiba.rakuten.co.jp/race_card/list/RACEID/202612182135100507/')}`);
  assert.equal(json.status, 200);
  const body = JSON.parse(json.body);
  assert.equal(body.race_id, '202612180721');
  assert.equal(body.urls.kenchanbaken, 'https://example.com/202612180721.html');

  const text = await request(app, '/convert?q=202612181121&format=text');
  assert.equal(text.status, 200);
  assert.match(text.body, /2026-12-18 川崎 11R/);
  assert.match(text.body, /DebaTable\?k_raceDate=2026%2F12%2F18&k_raceNo=11&k_babaCode=21/);

  const bad = await request(app, '/convert?q=xyz');
  assert.equal(bad.status, 400);
  assert.equal(JSON.parse(bad.body).ok, false);
});

test('MCP: initialize / tools/list / tools/call', () => {
  const init = handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.ok(init.result.capabilities.tools);

  assert.equal(handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);

  const list = handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map((t) => t.name), ['convert_race_id']);

  const call = handleMessage(
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'convert_race_id', arguments: { input: '202612181121' } } },
    { siteUrl: SITE }
  );
  assert.equal(call.result.isError, false);
  assert.match(call.result.content[0].text, /川崎 11R/);
  assert.equal(call.result.structuredContent.urls.kenchanbaken, 'https://example.com/202612181121.html');

  const err = handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'convert_race_id', arguments: { input: 'xyz' } } });
  assert.equal(err.result.isError, true);

  assert.equal(handleMessage({ jsonrpc: '2.0', id: 5, method: 'nope' }).error.code, -32601);
});

test('変換専用サーバー: /convert と /api/convert、エラー、404', async () => {
  const { createConvertHandler } = require('../../../scripts/convert-server');
  const app = http.createServer(createConvertHandler({ siteUrl: SITE, logger: { error() {} } }));

  const json = await request(app, '/api/convert?q=202612181121');
  assert.equal(json.status, 200);
  const body = JSON.parse(json.body);
  assert.equal(body.rakuten_race_id, '202612182135080511');
  assert.equal(body.urls.kenchanbaken, 'https://example.com/202612181121.html');

  const text = await request(app, `/convert?format=text&q=${encodeURIComponent('https://example.com/202612181121.html')}`);
  assert.equal(text.status, 200);
  assert.match(text.body, /2026-12-18 川崎 11R/);

  const bad = await request(app, '/convert?q=xyz');
  assert.equal(bad.status, 400);
  assert.equal(JSON.parse(bad.body).ok, false);

  assert.equal((await request(app, '/racecard')).status, 404);
  assert.equal((await request(app, '/healthz')).status, 200);
});

test('変換専用サーバー: IPごとの回数制限', async () => {
  const { createConvertHandler } = require('../../../scripts/convert-server');
  const app = http.createServer(createConvertHandler({ siteUrl: SITE, ratePerMinute: 2 }));
  assert.equal((await request(app, '/convert?q=202612181121')).status, 200);
  assert.equal((await request(app, '/convert?q=202612181121')).status, 200);
  assert.equal((await request(app, '/convert?q=202612181121')).status, 429);
});
