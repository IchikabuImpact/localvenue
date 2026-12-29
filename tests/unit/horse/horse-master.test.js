'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { nameKey, toBirthYear, parseRacehorseSearch, pickRacehorse } = require('../../../scripts/lib/horse/horse-master');

// JBIS 馬名検索の結果の1行（実ページの構造を簡略化）
function row({ id, name, year, sex = '牝', trainer = '調教 師', sire, dam }) {
  return `
  <div>
    <div class="jc-between fw-wrap">
      <a href="/horse/${id}/" class="txt-link">${name}</a>
      <div class="data-6__tags"><a href="/horse/${id}/pedigree/" class="tag-result-pedigree">血統</a></div>
    </div>
    <div class="jc-center">${year}</div>
    <div class="txt-female jc-center">${sex}</div>
    <div class="jc-left"><span class="txt-overflow"><a href="/horse/trainer/000001/" class="txt-link">${trainer}</a> (水沢)</span></div>
    <div class="jc-left"><a href="/horse/0000000001/" class="txt-link txt-overflow">${sire}</a></div>
    <div class="jc-left"><a href="/horse/0000000002/" class="txt-link txt-overflow">${dam}</a></div>
    <div class="jc-right">137.6万円</div>
  </div>`;
}

const html = `<html><body>
  ${row({ id: '0000260004', name: 'キタノアルテミス', year: 1992, sire: 'ベリフア(IRE)', dam: 'ワールドアルテミス' })}
  ${row({ id: '0001356708', name: 'キタノアルテミス', year: 2022, sire: 'ミスターメロディ(USA)', dam: 'ユキノカトレア', trainer: '佐々木 由則' })}
</body></html>`;

test('nameKey: 国名・空白・全角半角・大文字小文字をそろえる', () => {
  assert.equal(nameKey('Coral Coast(AUS)'), nameKey('Coral Coast'));
  assert.equal(nameKey('ＡＢＣ　Ｄ'), 'abcd');
  assert.equal(nameKey('ミスターメロディ(USA)'), 'ミスターメロディ');
});

test('toBirthYear: 下2桁を西暦にする', () => {
  assert.equal(toBirthYear(22), 2022);
  assert.equal(toBirthYear(9), 2009);
  assert.equal(toBirthYear(2021), 2021);
  assert.equal(toBirthYear(null), null);
  assert.equal(toBirthYear('x'), null);
});

test('parseRacehorseSearch: 種牡馬以外の行も 生年・性別・調教師・父・母 付きで読む', () => {
  const rows = parseRacehorseSearch(html);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1], {
    jbisId: '0001356708',
    name: 'キタノアルテミス',
    birthYear: 2022,
    sex: '牝',
    trainerName: '佐々木 由則',
    sireName: 'ミスターメロディ(USA)',
    damName: 'ユキノカトレア',
  });
});

test('pickRacehorse: 同名がいても生年と母で1頭に決める', () => {
  const rows = parseRacehorseSearch(html);
  const r = pickRacehorse(rows, { horseName: 'キタノアルテミス', birthYear: 2022, damName: 'ユキノカトレア', sireName: 'ミスターメロディ' });
  assert.equal(r.hit.jbisId, '0001356708');
  assert.equal(r.method, 'search_dam');
});

test('pickRacehorse: 母の表記が違うときは生年と父で決める', () => {
  const rows = parseRacehorseSearch(html);
  const r = pickRacehorse(rows, { horseName: 'キタノアルテミス', birthYear: 2022, damName: 'Yukino Cattleya', sireName: 'ミスターメロディ' });
  assert.equal(r.hit.jbisId, '0001356708');
  assert.equal(r.method, 'search_sire');
});

test('pickRacehorse: 該当なし・決められないを区別する', () => {
  const rows = parseRacehorseSearch(html);
  assert.deepEqual(
    pickRacehorse(rows, { horseName: 'キタノアルテミス', birthYear: 2020, damName: 'ユキノカトレア' }),
    { hit: null, reason: 'not_found', candidates: 0 }
  );
  const twins = parseRacehorseSearch(`<html><body>
    ${row({ id: '0000000011', name: 'オナジ', year: 2022, sire: 'チチ', dam: 'ハハ' })}
    ${row({ id: '0000000012', name: 'オナジ', year: 2022, sire: 'チチ', dam: 'ハハ' })}
  </body></html>`);
  const r = pickRacehorse(twins, { horseName: 'オナジ', birthYear: 2022, damName: 'ハハ', sireName: 'チチ' });
  assert.equal(r.hit, null);
  assert.equal(r.reason, 'ambiguous');
});

test('targetFilter: 勝ち馬・出走馬はその日の race_id に絞り、勝ち馬は1着だけ', () => {
  const { targetFilter } = require('../../../scripts/fetch-horse-master');
  assert.deepEqual(targetFilter('entries', '20261229').params, ['202612290000', '202612299999']);
  const w = targetFilter('winners', '20261229');
  assert.match(w.join, /official_finish_position = 1/);
  assert.deepEqual(w.params, ['202612290000', '202612299999']);
  assert.deepEqual(targetFilter('all'), { join: '', where: '', params: [] });
  assert.throws(() => targetFilter('winners', '2026-12-29'));
  assert.throws(() => targetFilter('losers', '20261229'));
});
