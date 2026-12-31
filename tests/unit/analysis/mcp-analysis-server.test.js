const test = require('node:test');
const assert = require('node:assert/strict');
const { handleMessage, toOpts } = require('../../../scripts/mcp-analysis-server');

const fakeConn = (calls) => ({
  async query(sql, params) {
    calls.push({ sql, params });
    if (/SELECT COUNT\(\*\) AS runs, ROUND/.test(sql)) return [[{ runs: 100, win_roi: 60, place_roi: 65 }]];
    return [[{ sire: 'ドレフォン', runs: 50, wins: 8, win_rate: 16, top3_rate: 38, win_roi: 158, win_roi_ex_max: 78, place_roi: 85, big_wins: 6, max_payout: 16000 }]];
  },
});

test('tools/list に roi_ranking と list_dimensions がある', async () => {
  const r = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { getConn: async () => null });
  assert.deepEqual(r.result.tools.map((t) => t.name), ['roi_ranking', 'list_dimensions']);
});

test('roi_ranking は期間・会場・絞り込みをプレースホルダで渡す', async () => {
  const calls = [];
  const r = await handleMessage({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'roi_ranking', arguments: { by: ['sire'], from: '2026-12-01', to: '20261231', venue: '大井', filters: { track_condition: ['重', '不良'] } } },
  }, { getConn: async () => fakeConn(calls) });
  assert.equal(r.result.isError, false);
  assert.match(r.result.content[0].text, /ドレフォン/);
  const main = calls[1];
  assert.deepEqual(main.params.slice(0, 5), ['大井', '2026-12-01', '2026-12-31', '重', '不良']);
  assert.doesNotMatch(main.sql, /不良/);
});

test('使えない列や SQL は受け付けない', async () => {
  assert.throws(() => toOpts({ by: ['sire; DROP TABLE x'] }), /使えない列/);
  const r = await handleMessage({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'roi_ranking', arguments: { by: ['sire'], filters: { 'win=1 OR 1': 1 } } },
  }, { getConn: async () => fakeConn([]) });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /使えない列/);
});
