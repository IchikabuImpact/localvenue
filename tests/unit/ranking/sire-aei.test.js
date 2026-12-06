const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildHorseSearchUrl,
  buildSireRecordUrl,
  computeAeiMomentum,
  isSameSireName,
  parseHorseProfile,
  parseHorseSearchResult,
  parseSireAeiHistory,
  pickSireFromSearch,
  sireBaseName,
  toJbisId,
} = require('../../../scripts/lib/ranking/sire-aei');

// JBIS 種牡馬成績ページの「年代別」と「世代別」を縮めたもの
const recordHtml = `
<div><h3>年代別</h3></div>
<div class="space-mdl-5"><div class="data-7-3"><div class="data-7__inner">
  <div><div>年度</div><div>サラ総合（総合）</div><div>サラ中央（総合）</div><div>サラ中央（平地）</div><div>サラ地方（平地）</div><div>サラ中央（芝）</div><div>サラ中央（ダート）</div><div>順位</div><div>AEI</div></div>
  <div><div>2026</div>
    <div class="jc-right">26</div><div class="jc-right">0.99</div>
    <div class="jc-right">39</div><div class="jc-right">0.88</div>
    <div class="jc-right">39</div><div class="jc-right">0.90</div>
    <div class="jc-right">11</div><div class="jc-right">1.46</div>
    <div class="jc-right">229</div><div class="jc-right">0.02</div>
    <div class="jc-right">13</div><div class="jc-right">1.42</div>
  </div>
  <div><div>2025</div>
    <div class="jc-right">19</div><div class="jc-right">1.01</div>
    <div class="jc-right"></div><div class="jc-right"></div>
    <div class="jc-right"></div><div class="jc-right"></div>
    <div class="jc-right">9</div><div class="jc-right">1,043.00</div>
    <div class="jc-right"></div><div class="jc-right"></div>
    <div class="jc-right"></div><div class="jc-right"></div>
  </div>
</div></div></div>
<div><h3>世代別</h3></div>
<div class="data-7__inner"><div><div>2024</div><div class="jc-right">43</div><div class="jc-right">25.64%</div></div></div>`;

test('parseSireAeiHistory reads 年代別 only, six divisions, skips blanks', () => {
  const rows = parseSireAeiHistory(recordHtml);
  assert.equal(rows.filter((r) => r.year === 2026).length, 6);
  assert.deepEqual(rows.find((r) => r.year === 2026 && r.division === 'local_flat'), {
    year: 2026, division: 'local_flat', rank: 11, aei: 1.46,
  });
  assert.deepEqual(rows.filter((r) => r.year === 2025).map((r) => r.division), ['total', 'local_flat']);
  assert.equal(rows.find((r) => r.year === 2025 && r.division === 'local_flat').aei, 1043);
  assert.ok(!rows.some((r) => r.year === 2024), '世代別の表は読まない');
});

test('parseSireAeiHistory returns [] when 年代別 is missing', () => {
  assert.deepEqual(parseSireAeiHistory('<h3>世代別</h3><div class="data-7__inner"></div>'), []);
});

test('computeAeiMomentum divides the year by the average of the previous years', () => {
  const h = [
    { year: 2026, division: 'local_flat', aei: 1.5 },
    { year: 2025, division: 'local_flat', aei: 1.0 },
    { year: 2024, division: 'local_flat', aei: 1.2 },
    { year: 2023, division: 'local_flat', aei: 0.8 },
    { year: 2022, division: 'local_flat', aei: 9.9 },
    { year: 2025, division: 'total', aei: 5.0 },
  ];
  const m = computeAeiMomentum(h, { year: 2026 });
  assert.equal(m.current, 1.5);
  assert.equal(m.baseCount, 3);
  assert.ok(Math.abs(m.baseAvg - 1.0) < 1e-9);
  assert.ok(Math.abs(m.ratio - 1.5) < 1e-9);
});

test('computeAeiMomentum gives null ratio for new sires or missing years', () => {
  assert.equal(computeAeiMomentum([{ year: 2026, division: 'local_flat', aei: 1 }], { year: 2026 }).ratio, null);
  assert.equal(computeAeiMomentum([
    { year: 2026, division: 'local_flat', aei: 1 },
    { year: 2025, division: 'local_flat', aei: 1 },
  ], { year: 2026 }).ratio, null, '過去が1年だけでは出さない');
  assert.equal(computeAeiMomentum([
    { year: 2025, division: 'local_flat', aei: 1 },
    { year: 2024, division: 'local_flat', aei: 1 },
  ], { year: 2026 }).ratio, null, '今年の値がない');
  assert.equal(computeAeiMomentum([
    { year: 2026, division: 'local_flat', aei: 1 },
    { year: 2025, division: 'local_flat', aei: 0 },
    { year: 2024, division: 'local_flat', aei: 0 },
  ], { year: 2026 }).ratio, null, '過去平均0');
});

test('parseHorseProfile reads name, birth date and the parents (not grandparents)', () => {
  const html = `
  <h1>ヘニーヒューズ(USA)</h1>
  <div class="data-3__items">
    <div class="data-3__male-hdg pc-only">父</div>
    <div class="data-3__male"><div><a href="/horse/0000362819/">ヘネシー(USA)</a></div>
      <div class="data-3__male"><a href="/horse/0000111111/">祖父</a></div>
      <div class="data-3__female"><a href="/horse/0000406937/">Island Kitty(USA)</a></div>
    </div>
  </div>
  <div class="data-3__items">
    <div class="data-3__female-hdg pc-only">母</div>
    <div class="data-3__female"><div><a href="/horse/0000865068/">Meadow Flyer(USA)</a></div></div>
  </div>
  <dl><dt>生年月日</dt><dd>2003.4.5 23歳</dd></dl>`;
  assert.deepEqual(parseHorseProfile(html), {
    name: 'ヘニーヒューズ(USA)',
    nameEn: null,
    birthDate: '2003-04-05',
    fatherName: 'ヘネシー(USA)',
    fatherJbisId: '0000362819',
    motherName: 'Meadow Flyer(USA)',
    motherJbisId: '0000865068',
  });
});

test('parseHorseSearchResult keeps stallion rows; pickSireFromSearch picks the newest same-name sire', () => {
  const row = (id, name, year, stallion) => `
  <div><div class="jc-between fw-wrap"><a href="/horse/${id}/" class="txt-link">${name}</a>
    <div class="data-6__tags"><a href="/horse/${id}/pedigree/">血統</a>${stallion ? `<a href="/horse/${id}/sire/record/" class="tag-result-stallion">種</a>` : ''}</div></div>
    <div class="jc-center">${year}</div><div class="jc-center">牡</div>
    <div class="jc-left"><a href="/horse/0000000009/" class="txt-link txt-overflow">父</a></div></div>`;
  const html = row('0001204521', 'ステルヴィオ', 2015, true)
    + row('0000362683', 'Stelvio(GB)', 1992, true)
    + row('0000228602', 'ステルヴィオ', 2020, false);
  const rows = parseHorseSearchResult(html);
  assert.deepEqual(rows.map((r) => r.jbisId), ['0001204521', '0000362683']);
  assert.equal(pickSireFromSearch(rows, 'ステルヴィオ').jbisId, '0001204521');
  assert.equal(pickSireFromSearch(rows, 'キタサンブラック'), null);
});

test('sire names match across country suffix and generation marks', () => {
  assert.ok(isSameSireName('アルデバランⅡ(USA)', 'アルデバラン２'));
  assert.ok(isSameSireName('クリエイター２(USA)', 'クリエイター２'));
  assert.ok(isSameSireName('Dawn Approach(IRE)', 'Dawn Approach'));
  assert.ok(!isSameSireName('アルデバランⅡ(USA)', 'アルデバラン'));
  assert.ok(!isSameSireName('キタサンブラック', 'キタサン'));
  assert.equal(sireBaseName('アルデバラン２'), 'アルデバラン');
});

test('JBIS ids are 10 digits and URLs use them', () => {
  assert.equal(toJbisId(1155349), '0001155349');
  assert.equal(toJbisId('0001155349'), '0001155349');
  assert.equal(toJbisId(''), null);
  assert.equal(buildSireRecordUrl(1028940), 'https://www.jbis.or.jp/horse/0001028940/sire/record/');
  const u = new URL(buildHorseSearchUrl('キタサンブラック'));
  assert.equal(u.searchParams.get('keyword'), 'キタサンブラック');
  assert.equal(u.searchParams.get('match'), 'exact');
});

test('ensureSireMasterRows inserts missing sires by 10-digit JBIS id and keeps existing rows', async () => {
  const { ensureSireMasterRows } = require('../../../scripts/lib/ranking/jbis-ranking');
  const calls = [];
  const existing = new Set(['0001028940']);
  const conn = {
    async execute(sql, params) {
      calls.push({ sql, params });
      const isNew = !existing.has(params[0]);
      existing.add(params[0]);
      return [{ affectedRows: isNew ? 1 : 0 }];
    },
  };
  const created = await ensureSireMasterRows(conn, [
    { sireId: '1028940', sireName: 'ヘニーヒューズ(USA)' },
    { sireId: '1155349', sireName: 'キタサンブラック' },
    { sireId: '', sireName: '不明' },
  ]);
  assert.equal(created, 1);
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /INSERT IGNORE INTO sire_master/);
  assert.deepEqual(calls[1].params, ['0001155349', 'キタサンブラック']);
});

test('parseSireAeiHistory does not read the 世代別 table when 年代別 has no table', () => {
  const html = `<h3>年代別</h3><p>データなし</p><h3>世代別</h3>
    <div class="data-7__inner"><div><div>2024</div><div>43</div><div>25.64</div></div></div>`;
  assert.deepEqual(parseSireAeiHistory(html), []);
});

test('import-sire-names reads the named column from UTF-8 or CP932 CSV, without duplicates', () => {
  const iconv = require('iconv-lite');
  const { decodeCsv, readSireNames } = require('../../../scripts/import-sire-names');
  const csv = '"順位","種牡馬名","AEI（全般）"\r\n"1","チュウワウィザード","0.94"\r\n"2","ウィルテイクチャージ(USA)","1.63"\r\n"3","チュウワウィザード","0.1"\r\n';
  for (const buf of [Buffer.from(csv, 'utf8'), iconv.encode(csv, 'CP932')]) {
    assert.deepEqual(readSireNames(decodeCsv(buf), '種牡馬名'), ['チュウワウィザード', 'ウィルテイクチャージ(USA)']);
  }
  assert.throws(() => readSireNames(csv, '父馬名'), /列「父馬名」がありません/);
});

test('parseSireAeiHistory maps columns by header labels (BMS table has 4 divisions)', () => {
  const html = `<h3>年代別</h3><div class="data-7__inner">
    <div><div>年度</div><div>サラ総合（総合）</div><div>サラ中央（総合）</div><div>サラ中央（平地）</div><div>サラ地方（平地）</div></div>
    <div><div>2026</div><div>39</div><div>0.87</div><div>46</div><div>0.69</div><div>46</div><div>0.70</div><div>24</div><div>1.28</div></div>
  </div>`;
  const rows = parseSireAeiHistory(html);
  assert.deepEqual(rows.map((r) => r.division), ['total', 'central_total', 'central_flat', 'local_flat']);
  assert.deepEqual(rows[3], { year: 2026, division: 'local_flat', rank: 24, aei: 1.28 });
});

test('BMS record URL and English name', () => {
  assert.equal(buildSireRecordUrl(1028940, 'bms'), 'https://www.jbis.or.jp/horse/0001028940/sire/bms/');
  assert.throws(() => buildSireRecordUrl(1, 'dam'), /unknown role/);
  const p = parseHorseProfile('<h1>ヘニーヒューズ(USA)</h1><span class="hdg1-search__sub">Henny Hughes(USA)</span>');
  assert.equal(p.nameEn, 'Henny Hughes(USA)');
});
