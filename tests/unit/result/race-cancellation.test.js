'use strict';
// 競走中止（取止）の扱い: 結果ページの判定 → 保存しない・記録する → 評価・回収率・ページの対象外
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRakutenResultHtml, isRaceCancelled } = require('../../../scripts/lib/result/rakuten-result-parser');
const { SaveResultUseCase, RaceCancelledError } = require('../../../scripts/lib/result/save-result-use-case');
const { MySqlResultRepository, CANCELLED_RACE_TABLES } = require('../../../scripts/lib/result/mysql-result-repository');
const { MySqlEvaluationRepository } = require('../../../scripts/lib/evaluation/mysql-evaluation-repository');
const { MySqlRoiRepository } = require('../../../scripts/lib/roi/mysql-roi-repository');
const { loadRaces } = require('../../../scripts/lib/pagegen/page-query-service');
const { renderIndexPage, renderDetailPage } = require('../../../scripts/lib/pagegen/html-renderer');

const HEAD = '<tr><th>着順</th><th>枠</th><th>馬番</th><th>馬名</th><th>騎手</th><th>タイム</th><th>着差</th></tr>';
const row = (pos, num, name, time, margin) =>
  `<tr><td>${pos}</td><td>1</td><td>${num}</td><td>${name}</td><td>騎手</td><td>${time}</td><td>${margin}</td></tr>`;
const page = (rows, repay) => `<html><body>
  <table><thead>${HEAD}</thead><tbody>${rows.join('')}</tbody></table>
  <table summary="払戻金"><tbody class="repay">${repay}</tbody></table>
</body></html>`;

// 楽天の中止ページと同じ形: 着順「-」・着差「取止」、出走取消の馬は着差「取消」、払戻は「返還」
const CANCELLED_HTML = page(
  [row('-', 4, '取消の馬', '-', '取消'), row('-', 1, '馬A', '-', '取止'), row('-', 2, '馬B', '-', '取止'), row('-', 3, '馬C', '-', '取止')],
  '<tr><th>単勝</th><td class="number">返還</td><td class="money">100円</td><td class="rank">-</td></tr>'
);
const FINISHED_HTML = page(
  [row('1', 3, '馬C', '1:28.8', ''), row('2', 1, '馬A', '1:29.0', '1'), row('-', 4, '取消の馬', '-', '取消'), row('3', 2, '馬B', '1:29.5', '3')],
  '<tr><th>単勝</th><td class="number">3</td><td class="money">450円</td><td class="rank">2番人気</td></tr>'
);

test('全馬が取止のレースは中止と判定し、着順を振らず、返還を払戻として扱わない', () => {
  const r = parseRakutenResultHtml(CANCELLED_HTML);
  assert.equal(r.raceCancelled, true);
  assert.equal(r.rows.length, 4);
  // 以前は馬番順に1着・2着…と振られていた
  assert.ok(r.rows.every(x => x.official_finish_position === null || x.notes === '取消'));
  assert.deepEqual(r.payouts, []);
});

test('着差欄の「取消」も出走取消として扱う（着順欄が「-」のページ）', () => {
  const r = parseRakutenResultHtml(FINISHED_HTML);
  assert.equal(r.raceCancelled, false);
  const scratched = r.rows.find(x => x.horse_number === 4);
  assert.equal(scratched.official_finish_position, 99);
  assert.equal(scratched.disqualified, 1);
  assert.deepEqual(r.rows.slice(0, 3).map(x => x.horse_number), [3, 1, 2]);
  assert.equal(r.payouts.length, 1);
});

test('取消の馬だけ・着順の付いた馬がいるレースは中止ではない', () => {
  assert.equal(isRaceCancelled([{ notes: '取消' }]), false);
  assert.equal(isRaceCancelled([{ cancelled: true }, { official_finish_position: 1 }]), false);
  assert.equal(isRaceCancelled([{ cancelled: true }, { notes: '除外' }]), true);
  assert.equal(isRaceCancelled([]), false);
});

test('中止のレースは結果を保存せず、中止として記録して exit 4 で返す', async () => {
  const calls = [];
  const useCase = new SaveResultUseCase({
    resultClient: { fetchHtml: async () => CANCELLED_HTML },
    resultRepository: {
      connect: async () => {}, close: async () => calls.push('close'),
      save: async () => calls.push('save'),
      saveCancelled: async (arg) => calls.push(['saveCancelled', arg]),
    },
    logger: { log() {}, warn() {} },
  });
  await assert.rejects(useCase.execute({ raceId: '202612060431', bb: '31' }), (e) => {
    assert.ok(e instanceof RaceCancelledError);
    assert.equal(e.exitCode, 4);
    return true;
  });
  assert.deepEqual(calls, [['saveCancelled', { raceId: '202612060431', reason: '取止' }], 'close']);
});

test('saveCancelled は1つのトランザクションで記録し、結果・払戻・評価・回収率を消す', async () => {
  const log = [];
  const conn = {
    beginTransaction: async () => log.push('begin'),
    execute: async (sql, params) => log.push([sql.replace(/\s+/g, ' ').trim(), params]),
    commit: async () => log.push('commit'),
    rollback: async () => log.push('rollback'),
    release: () => log.push('release'),
  };
  const repo = new MySqlResultRepository({ pool: { getConnection: async () => conn } });
  await repo.saveCancelled({ raceId: '202612060431' });
  assert.equal(log[0], 'begin');
  assert.match(log[1][0], /INSERT INTO race_cancellations/);
  assert.deepEqual(log[1][1], ['202612060431', '取止']);
  const deleted = log.slice(2, 2 + CANCELLED_RACE_TABLES.length).map(([sql]) => sql.match(/DELETE FROM (\w+)/)[1]);
  assert.deepEqual(deleted, ['race_results', 'race_payouts', 'prediction_eval', 'prediction_roi']);
  assert.deepEqual(log.slice(-2), ['commit', 'release']);
});

test('saveCancelled は途中で失敗したらロールバックする', async () => {
  const log = [];
  const conn = {
    beginTransaction: async () => {},
    execute: async (sql) => { if (/DELETE FROM race_payouts/.test(sql)) throw new Error('boom'); },
    commit: async () => log.push('commit'),
    rollback: async () => log.push('rollback'),
    release: () => log.push('release'),
  };
  const repo = new MySqlResultRepository({ pool: { getConnection: async () => conn } });
  await assert.rejects(repo.saveCancelled({ raceId: '1' }), /boom/);
  assert.deepEqual(log, ['rollback', 'release']);
});

test('評価・回収率の対象から中止のレースを外す', async () => {
  const sqls = [];
  const pool = { execute: async (sql) => { sqls.push(sql); return [[]]; } };
  await new MySqlEvaluationRepository({ pool }).findResultRows('202612060431');
  await new MySqlRoiRepository({ pool }).findTargetRaces({ from: '2026-12-06', to: '2026-12-06' });
  await new MySqlRoiRepository({ pool }).findTargetRaces({});
  for (const sql of sqls) assert.match(sql, /NOT EXISTS \(SELECT 1 FROM race_cancellations/);
});

test('loadRaces は中止フラグを返す', async () => {
  let sql = '';
  const pool = { execute: async (s) => { sql = s; return [[{ race_id: '202612060431', memo: '{}', cancelled: 1 }]]; } };
  const races = await loadRaces(pool, '20261206', null);
  assert.match(sql, /LEFT JOIN race_cancellations rc/);
  assert.equal(races[0].cancelled, 1);
});

test('一覧ページ: 中止のレースは「競走中止」と出し、確定・未確定の件数に数えない', () => {
  const html = renderIndexPage({
    isoDate: '2026-12-06',
    races: [
      { race_id: '202612060131', memo: '{}', win_hit: 1, cancelled: 0 },
      { race_id: '202612060431', memo: '{}', win_hit: null, cancelled: 1 },
      { race_id: '202612060531', memo: '{}', win_hit: null, cancelled: 1 },
    ],
    dailyRoi: [{ strategy: 'single', roi_percent: '95.00', invest_yen: 100, return_yen: 95, races: 1 }],
    venueMap: new Map([['31', '高知']]),
  });
  assert.match(html, /確定済み/);
  assert.match(html, /1\/1R/);
  assert.match(html, /未確定 0R \/ 中止 2R/);
  assert.match(html, /class="race-link cancelled"/);
  assert.equal((html.match(/競走中止/g) || []).length, 2);
});

test('詳細ページ: 中止のレースは中止と表示し、着順も的中判定も出さない', () => {
  const html = renderDetailPage({
    race: { race_id: '202612060431', memo: '{}', win_hit: null, cancelled: 1, finish_summary: null },
    venueMap: new Map([['31', '高知']]),
  });
  assert.match(html, /競走中止になりました/);
  assert.doesNotMatch(html, /不的中/);
});
