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

test('時別表（s1/a1）と発走時刻の気温', () => {
  const { parseHourlyPage, valueAtPost } = require('../../../scripts/fetch-venue-weather');
  const s = row(['15', '1001.3', '1004.3', '0.5', '6.6', '6.2', '9.5', '97']) + row(['16', '1000.7', '1003.7', '1.0', '5.7', '5.1', '8.8', '96']);
  const rows = parseHourlyPage(s, 's');
  assert.deepEqual(rows[0], { hour: 15, temp: 6.6, humidity: 97, precipitation_mm: 0.5 });
  const a = parseHourlyPage(row(['15', '2.0', '0.3', '-0.1', '6.1', '97']), 'a');
  assert.deepEqual(a[0], { hour: 15, temp: 0.3, humidity: 97, precipitation_mm: 2 });
  const byHour = new Map(rows.map((r) => [r.hour, r]));
  assert.equal(valueAtPost(byHour, '15:30', 'temp'), 6.2);
  assert.equal(valueAtPost(byHour, '15:00', 'temp'), 6.6);
  assert.equal(valueAtPost(byHour, '16:40', 'temp'), 5.7); // 17時が無ければ16時の値
  assert.equal(valueAtPost(byHour, null, 'temp'), null);
  assert.equal(valueAtPost(undefined, '15:00', 'temp'), null);
});
