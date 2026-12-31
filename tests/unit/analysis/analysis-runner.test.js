const test = require('node:test');
const assert = require('node:assert/strict');
const { buildFatherLookup, sireLine, fatherOf } = require('../../../scripts/lib/sire-line');
const { buildRows, raceClass, parseJockey } = require('../../../scripts/build-analysis-runner');
const { buildQuery } = require('../../../scripts/roi-ranking');

const father = buildFatherLookup([
  { sire_name: 'モーニン(USA)', form_name: 'モーニン', father_name: 'ヘニーヒューズ(USA)' },
  { sire_name: 'ホッコータルマエ', form_name: 'ホッコータルマエ', father_name: 'キングカメハメハ' },
  { sire_name: 'キングカメハメハ', form_name: 'キングカメハメハ', father_name: 'Kingmambo(USA)' },
  { sire_name: 'シンゲンジ', form_name: 'シンゲンジ', father_name: 'ホッコータルマエ' },
]);

test('系統は父と祖父までで決める', () => {
  assert.deepEqual(sireLine('モーニン', father), { line: 'ヘネシー系', major: 'ノーザンダンサー系' });
  assert.deepEqual(sireLine('ホッコータルマエ', father), { line: 'キングカメハメハ系', major: 'ミスプロ系' });
  // 曾祖父（キングカメハメハ）まではたどらない
  assert.equal(sireLine('シンゲンジ', father).line, 'その他');
  assert.equal(fatherOf('モーニン', father), 'ヘニーヒューズ(USA)');
  assert.deepEqual(sireLine(null, father), { line: null, major: null });
});

test('クラスと騎手の読み取り', () => {
  assert.equal(raceClass('Ｃ３一 二'), 'C3');
  assert.equal(raceClass('２歳新馬'), '2歳新馬');
  assert.equal(raceClass('東京大賞典ＧＩ'), '重賞OP');
  assert.deepEqual(parseJockey('△杉山海 (大井)'), { jockey: '杉山海', affiliation: '大井', apprentice: true });
  assert.deepEqual(parseJockey('小野楓 (小林)'), { jockey: '小野楓', affiliation: '大井', apprentice: false });
});

test('buildRows は前走・連勝・払戻を付ける', () => {
  const base = { frame_number: 1, horse_name: 'A', dam: 'B', sire: 'モーニン', broodmare_sire: null, sex_age: '牡3', trainer_name: 't', running_style: '差し' };
  const rows = buildRows({
    results: [
      { ...base, race_id: 202612010120, horse_number: 1, official_finish_position: 1, jockey_name: '矢野貴 (大井)' },
      { ...base, race_id: 202612050121, horse_number: 2, official_finish_position: 3, jockey_name: '森泰斗 (船橋)' },
    ],
    payouts: [
      { race_id: 202612010120, bet_type: 'WIN', horse_number: 1, payout: 350, popularity: 2 },
      { race_id: 202612050121, bet_type: 'PLACE', horse_number: 2, payout: 180, popularity: 4 },
    ],
    info: new Map(),
    venues: new Map([[20, '大井'], [21, '川崎']]),
    father,
  });
  assert.equal(rows[0].win_payout, 350);
  assert.equal(rows[0].sire_line, 'ヘネシー系');
  assert.equal(rows[1].prev_finish_position, 1);
  assert.equal(rows[1].win_streak_before, 1);
  assert.equal(rows[1].days_since_prev, 4);
  assert.equal(rows[1].place_payout, 180);
  assert.equal(rows[1].jockey_away, 1);
});

test('roi-ranking は列名を検査する', () => {
  assert.throws(() => buildQuery({ by: 'sire;drop' }), /列名/);
  const q = buildQuery({ by: 'sire,track_condition', from: '20261201', venue: '大井' });
  assert.deepEqual(q.params.slice(0, 2), ['大井', '2026-12-01']);
});
