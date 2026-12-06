const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createJbisFetcher,
  detailsNeeded,
  fetchSireDetails,
} = require('../../../scripts/lib/ranking/sire-details');

const DAY = 86400000;
const now = Date.parse('2026-12-06T00:00:00Z');

test('detailsNeeded: profile once, AEI when missing or older than the limit', () => {
  assert.deepEqual(detailsNeeded({}, { now }), { profile: true, aei: true, bms: false });
  const fresh = { profile_fetched_at: new Date(now - DAY), aei_fetched_at: new Date(now - 10 * DAY) };
  assert.deepEqual(detailsNeeded(fresh, { now, aeiMaxAgeDays: 25 }), { profile: false, aei: false, bms: false });
  const old = { profile_fetched_at: new Date(now - 400 * DAY), aei_fetched_at: new Date(now - 26 * DAY) };
  assert.deepEqual(detailsNeeded(old, { now, aeiMaxAgeDays: 25 }), { profile: false, aei: true, bms: false });
  assert.deepEqual(detailsNeeded(fresh, { now, refreshProfile: true, aeiMaxAgeDays: -1 }), { profile: true, aei: true, bms: false });
  assert.deepEqual(detailsNeeded(fresh, { now, sire: false, bms: true }), { profile: false, aei: false, bms: true });
});

test('createJbisFetcher waits for the limiter, logs success/failure and counts requests', async () => {
  const log = [];
  const limiter = {
    async waitForRateLimit() { log.push('wait'); },
    async logRequest(url, ok) { log.push(`${ok ? 'ok' : 'ng'} ${url}`); },
  };
  const jbis = createJbisFetcher({
    limiter,
    fetch: async (url) => { if (url === 'bad') throw new Error('HTTP 500'); return `<html>${url}</html>`; },
  });
  assert.equal(await jbis.fetchJbis('a'), '<html>a</html>');
  await assert.rejects(() => jbis.fetchJbis('bad'), /HTTP 500/);
  assert.equal(jbis.count, 2);
  assert.deepEqual(log, ['wait', 'ok a', 'wait', 'ng bad']);
});

test('fetchSireDetails fetches only what is missing and saves it', async () => {
  const profileHtml = `<h1>テスト父(USA)</h1>
    <div class="data-3__male-hdg">父</div><div class="data-3__male"><a href="/horse/0000000001/">父父</a></div>
    <div class="data-3__female-hdg">母</div><div class="data-3__female"><a href="/horse/0000000002/">父母</a></div>
    <dl><dt>生年月日</dt><dd>2015.01.20</dd></dl>`;
  const header = '<div><div>年度</div>' + ['サラ総合（総合）', 'サラ中央（総合）', 'サラ中央（平地）', 'サラ地方（平地）', 'サラ中央（芝）', 'サラ中央（ダート）'].map((l) => `<div>${l}</div>`).join('') + '</div>';
  const recordHtml = `<h3>年代別</h3><div class="data-7__inner">${header}
    ${[2026, 2025, 2024, 2023].map((y, i) => `<div><div>${y}</div>${'<div>1</div><div>1.00</div>'.repeat(3)}<div>5</div><div>${[1.5, 1.0, 1.0, 1.0][i]}</div>${'<div>1</div><div>1.00</div>'.repeat(2)}</div>`).join('')}
  </div>`;
  const urls = [];
  const fetchJbis = async (url) => { urls.push(url); return url.endsWith('/sire/record/') ? recordHtml : profileHtml; };
  const sql = [];
  const conn = { async execute(q, p) { sql.push({ q, p }); return [{}]; } };

  const r = await fetchSireDetails(conn, { jbis_id: '0001234567' }, { fetchJbis, year: 2026 });
  assert.deepEqual(urls, [
    'https://www.jbis.or.jp/horse/0001234567/',
    'https://www.jbis.or.jp/horse/0001234567/sire/record/',
  ]);
  assert.equal(r.profile, true);
  assert.equal(r.aei, true);
  assert.ok(Math.abs(r.momentum.ratio - 1.5) < 1e-9);
  const profileUpdate = sql.find((s) => /birth_date/.test(s.q));
  assert.deepEqual(profileUpdate.p, ['テスト父(USA)', null, '2015-01-20', '父父', '0000000001', '父母', '0000000002', '0001234567']);
  assert.equal(sql.filter((s) => /INSERT INTO sire_aei_yearly/.test(s.q)).length, 24);

  urls.length = 0;
  const done = { jbis_id: '0001234567', profile_fetched_at: new Date(), aei_fetched_at: new Date() };
  const r2 = await fetchSireDetails(conn, done, { fetchJbis });
  assert.deepEqual(urls, []);
  assert.deepEqual(r2, { profile: false, aei: false, bms: false, momentum: null, bmsMomentum: null });

  // BMS だけ取る: /sire/bms/ を取り、role=bms で保存する
  urls.length = 0;
  sql.length = 0;
  const r3 = await fetchSireDetails(conn, done, { fetchJbis, sire: false, bms: true, year: 2026 });
  assert.deepEqual(urls, ['https://www.jbis.or.jp/horse/0001234567/sire/bms/']);
  assert.equal(r3.bms, true);
  assert.ok(sql.filter((x) => /INSERT INTO sire_aei_yearly/.test(x.q)).every((x) => x.p[1] === 'bms'));
  assert.ok(sql.some((x) => /bms_aei_fetched_at = NOW\(\)/.test(x.q)));
});
