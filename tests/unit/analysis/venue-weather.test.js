const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDailyPage, parseValue, monthsBetween, defaultRange, monthUrl, VENUE_STATIONS } = require('../../../scripts/fetch-venue-weather');

const row = (cells) => `<tr class="mtx" style="text-align:right;">${cells.map((c) => `<td class="data_0_0">${c}</td>`).join('')}</tr>`;

test('気象台の日別表（s1）から平均・最高・最低・降水量を読む', () => {
  const html = row(['<div class="a1"><a href="#">1</a></div>', '1018.9', '1021.8', '--', '--', '--', '11.9', '20.7', '5.2', '64'])
    + row(['2', '1025.3', '1028.3', '3.5 )', '1.0', '0.5', '14.1', '18.2', '9.9 ]', '65']);
  assert.deepEqual(parseDailyPage(html, 's'), [
    { day: 1, temp_avg: 11.9, temp_max: 20.7, temp_min: 5.2, precipitation_mm: 0 },
    { day: 2, temp_avg: 14.1, temp_max: 18.2, temp_min: 9.9, precipitation_mm: 3.5 },
  ]);
});

test('アメダスの日別表（a1）は列の位置が違う', () => {
  const html = row(['3', '1.5', '1.0', '0.5', '6.0', '12.0', '-1.2', '77']) + row(['4', '///', '', '', '×', '', '', '']);
  assert.deepEqual(parseDailyPage(html, 'a'), [
    { day: 3, temp_avg: 6, temp_max: 12, temp_min: -1.2, precipitation_mm: 1.5 },
    { day: 4, temp_avg: null, temp_max: null, temp_min: null, precipitation_mm: null },
  ]);
  assert.equal(parseValue('--'), null);
});

test('月の範囲・既定の範囲・URL', () => {
  assert.deepEqual(monthsBetween('202611', '202702'), [[2026, 11], [2026, 12], [2027, 1], [2027, 2]]);
  assert.deepEqual(defaultRange(new Date('2027-01-01T00:00:00Z')), { from: '202612', to: '202701' });
  assert.match(monthUrl(VENUE_STATIONS[20], 2026, 12), /daily_s1\.php\?prec_no=44&block_no=47662&year=2026&month=12/);
  assert.match(monthUrl(VENUE_STATIONS[11], 2026, 12), /daily_a1\.php\?prec_no=33&block_no=0236/);
});
