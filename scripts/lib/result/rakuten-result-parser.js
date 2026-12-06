'use strict';

const cheerio = require('cheerio');

const U = {
  norm: s => String(s || '').replace(/\s+/g, ' ').trim(),
  toInt: s => {
    const m = String(s || '').replace(/[^\d-]/g, '');
    return m ? parseInt(m, 10) : null;
  },
  toNumLike: s => {
    const t = String(s || '').replace(/[^\d.]/g, '');
    return t ? Number(t) : null;
  },
  inRangeHorse: n => Number.isFinite(n) && n >= 1 && n <= 18,
  splitByBr: $cell => {
    if (!$cell || !$cell.length) return [];
    const html = $cell.html() || '';
    const text = html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '');
    return text.split(/\n+/).map(U.norm).filter(Boolean);
  },
};

function isNotReadyText(text) {
  return /公表データはございません|結果はまだ|準備中|開催情報がありません/i.test(text || '');
}

function pickResultTable($) {
  let best = null, bestScore = -1;
  $('table').each((_, el) => {
    const $t = $(el);
    let $hdrTr = $t.find('thead tr').first();
    if (!$hdrTr.length) $hdrTr = $t.find('tr').first();
    const headers = $hdrTr.find('th,td').map((_, th) => U.norm($(th).text())).get();
    if (!headers.length) return;
    const hasPos = headers.some(h => h.includes('着順') || h === '着');
    const hasName = headers.some(h => h.includes('馬名'));
    if (!hasPos || !hasName) return;
    const rows = $t.find('tbody tr').length || Math.max(0, $t.find('tr').length - 1);
    const wide = $t.find('tbody tr, tr').filter((_, tr) => $(tr).find('td').length >= 8).length > 0;
    let score = 0;
    score += rows >= 5 ? 3 : rows >= 3 ? 2 : 0;
    if (wide) score += 2;
    if (/払戻|配当/.test($t.text())) score -= 3;
    if (score > bestScore) { best = $t; bestScore = score; }
  });
  return best || cheerio.load('<div/>')('div');
}

function parseResultRows($, table) {
  const out = [];
  if (!table || !table.length) return out;
  let $headerTr = table.find('thead tr').first();
  if (!$headerTr.length) $headerTr = table.find('tr').first();
  const headers = $headerTr.find('th,td').map((_, th) => U.norm($(th).text())).get();
  const bodyRows = table.find('tbody tr').length ? table.find('tbody tr') : table.find('tr').slice(1);
  const idx = alts => {
    for (let i = 0; i < headers.length; i++) for (const a of alts) if (headers[i].includes(a)) return i;
    return -1;
  };
  const col = { pos: idx(['着順', '着']), frame: idx(['枠', '枠番']), num: idx(['馬番', '馬']), name: idx(['馬名']), jockey: idx(['騎手']), time: idx(['タイム']), margin: idx(['着差']), odds: idx(['単勝', 'オッズ']), prize: idx(['賞金']) };
  bodyRows.each((_, tr) => {
    const cells = $(tr).find('th,td');
    if (!cells.length) return;
    const cell = i => (i >= 0 && i < cells.length) ? U.norm($(cells[i]).text()) : '';
    const horse_number = U.toInt(cell(col.num >= 0 ? col.num : 2));
    const horse_name = cell(col.name >= 0 ? col.name : 3);
    if (!horse_number || !horse_name) return;
    let posRaw = cell(col.pos >= 0 ? col.pos : 0);
    let pos = U.toInt(posRaw);
    let disqualified = 0, notes = null;
    // 競走取止（雨・降雪などでレースそのものが中止）: 着順は「-」、着差が「取止」になる
    const marginRaw = cell(col.margin);
    const cancelled = /取止/.test(posRaw) || /取止/.test(marginRaw);
    if (cancelled) { pos = null; notes = '取止'; }
    else if (!Number.isFinite(pos)) {
      // 取消・除外は着順欄が「-」で、着差欄に書かれていることもある
      const scratch = [posRaw, marginRaw].find(t => /失格|取消|除外/.test(t));
      if (scratch) { disqualified = 1; notes = scratch; pos = 99; }
      else if (/中止|落馬|競走中止/.test(posRaw)) { disqualified = 1; notes = posRaw; pos = 98; }
      else if (/同着/.test(posRaw)) { const m = posRaw.match(/(\d+)/); pos = m ? parseInt(m[1], 10) : null; notes = '同着'; }
    }
    const frame_number = U.toInt(cell(col.frame >= 0 ? col.frame : 1));
    const timeRaw = cell(col.time);
    const odds_final = (col.odds >= 0) ? U.toNumLike(cell(col.odds)) : null;
    let prize = null;
    if (col.prize >= 0) { const t = cell(col.prize).replace(/[^\d]/g, ''); if (t) prize = parseInt(t, 10); }
    out.push({ frame_number: Number.isFinite(frame_number) ? frame_number : null, horse_number, horse_name, official_finish_position: Number.isFinite(pos) ? pos : null, dead_heat_group: /同着/.test(notes || '') ? 1 : null, dead_heat_order_in_group: null, finish_time: (col.time >= 0 && /\d{1,2}:\d{2}(?:\.\d)?/.test(timeRaw)) ? timeRaw : null, margin: col.margin >= 0 ? cell(col.margin) || null : null, jockey_name: cell(col.jockey >= 0 ? col.jockey : -1) || null, odds_final: Number.isFinite(odds_final) ? odds_final : null, prize: Number.isFinite(prize) ? prize : null, disqualified, notes, cancelled });
  });
  return out;
}

function findPayoutTable($) {
  let $t = $('table[summary*="払戻金"]').first();
  if ($t.length) return $t;
  const $repayParent = $('tbody.repay').closest('table');
  if ($repayParent.length) return $repayParent.first();
  return $('table').filter((_, el) => /払戻金/.test($(el).text())).first();
}
function parseWinRow($, $table, validNumbers) {
  const $$table = ($table && typeof $table.find === 'function') ? $table : $($table);
  if (!$$table || !$$table.length) return [];
  const $rows = $$table.find('tbody.repay > tr').length ? $$table.find('tbody.repay > tr') : $$table.find('tr');
  const $row = $rows.filter((_, tr) => U.norm($(tr).children('th,td').first().text()) === '単勝').first();
  if (!$row.length) return [];
  const nums = U.splitByBr($row.find('td.number').first());
  const moneys = U.splitByBr($row.find('td.money').first());
  const ranks = U.splitByBr($row.find('td.rank').first());
  const out = [];
  for (let i = 0; i < Math.max(nums.length, moneys.length); i++) {
    const num = U.toInt(nums[i]); const money = U.toInt(moneys[i]); const pop = U.toInt(((ranks[i] || '').match(/(\d+)\s*番人気/) || [])[1]);
    if (!U.inRangeHorse(num) || !Number.isFinite(money)) continue;
    if (validNumbers.size && !validNumbers.has(num)) continue;
    out.push({ bet_type: 'WIN', horse_number: num, payout: money, popularity: Number.isFinite(pop) ? pop : null });
  }
  return out;
}
function parsePlaceRow($, $table, validNumbers) {
  const $$table = ($table && typeof $table.find === 'function') ? $table : $($table);
  if (!$$table || !$$table.length) return [];
  const $rows = $$table.find('tbody.repay > tr').length ? $$table.find('tbody.repay > tr') : $$table.find('tr');
  const $row = $rows.filter((_, tr) => U.norm($(tr).children('th,td').first().text()) === '複勝').first();
  if (!$row.length) return [];
  const nums = U.splitByBr($row.find('td.number').first());
  const moneys = U.splitByBr($row.find('td.money').first());
  const ranks = U.splitByBr($row.find('td.rank').first());
  const out = [];
  for (let i = 0; i < Math.max(nums.length, moneys.length); i++) {
    const n = U.toInt(nums[i]); const pay = U.toInt(moneys[i]); const pop = U.toInt((ranks[i] || '').match(/(\d+)\s*番人気/)?.[1]);
    if (!U.inRangeHorse(n) || !Number.isFinite(pay)) continue;
    if (validNumbers.size && !validNumbers.has(n)) continue;
    out.push({ bet_type: 'PLACE', horse_number: n, payout: pay, popularity: Number.isFinite(pop) ? pop : null });
  }
  return out;
}
function parseQuinellaRow($, $table, validNumbers) {
  const $$table = ($table && typeof $table.find === 'function') ? $table : $($table);
  if (!$$table || !$$table.length) return [];
  const $rows = $$table.find('tbody.repay > tr').length ? $$table.find('tbody.repay > tr') : $$table.find('tr');
  const $row = $rows.filter((_, tr) => U.norm($(tr).children('th,td').first().text()) === '馬複').first();
  if (!$row.length) return [];
  const nums = U.splitByBr($row.find('td.number').first());
  const moneys = U.splitByBr($row.find('td.money').first());
  const ranks = U.splitByBr($row.find('td.rank').first());
  const out = [];
  for (let i = 0; i < Math.max(nums.length, moneys.length); i++) {
    const pairStr = nums[i] || '';
    const money = U.toInt(moneys[i]);
    const pop = U.toInt((ranks[i] || '').match(/(\d+)\s*番人気/)?.[1]);
    if (!Number.isFinite(money)) continue;
    // 馬複の馬番は "A - B" 形式（例: "3 - 5"）
    const parts = pairStr.split(/\s*[-－]\s*/);
    if (parts.length !== 2) continue;
    const h1 = U.toInt(parts[0]);
    const h2 = U.toInt(parts[1]);
    if (!U.inRangeHorse(h1) || !U.inRangeHorse(h2) || h1 === h2) continue;
    if (validNumbers.size && (!validNumbers.has(h1) || !validNumbers.has(h2))) continue;
    // lo * 100 + hi でペアをエンコード（例: 3と5 → 305）
    const lo = Math.min(h1, h2), hi = Math.max(h1, h2);
    out.push({ bet_type: 'QUINELLA', horse_number: lo * 100 + hi, payout: money, popularity: Number.isFinite(pop) ? pop : null });
  }
  return out;
}

function parsePayouts($, validNumbers = new Set()) {
  const $table = findPayoutTable($);
  if (!$table || !$table.length) return [];
  return [
    ...parseWinRow($, $table, validNumbers),
    ...parsePlaceRow($, $table, validNumbers),
    ...parseQuinellaRow($, $table, validNumbers),
  ].filter(p => ['WIN','PLACE','QUINELLA'].includes(p.bet_type));
}
/**
 * レースそのものが中止（競走取止）か。
 * 全馬が「取止」。出走取消・除外の馬が混ざっていてもよいが、着順の付いた馬が1頭でもいれば中止ではない。
 */
function isRaceCancelled(rows) {
  return rows.length > 0
    && rows.some(r => r.cancelled)
    && rows.every(r => r.cancelled || /取消|除外/.test(r.notes || ''));
}

/**
 * 着順の無い馬（失格・中止など）に最下位以降の着順を振り、着順順に並べる。
 * レースが中止のときは着順を振らない（振ると馬番順に「1着・2着…」ができてしまう）。
 */
function finalizeResultRows(rows, { raceCancelled = isRaceCancelled(rows) } = {}) {
  if (raceCancelled) return rows.sort((a, b) => a.horse_number - b.horse_number);
  let maxPos = Math.max(0, ...rows.map(r => r.official_finish_position || 0));
  for (const r of rows) if (!Number.isFinite(r.official_finish_position)) r.official_finish_position = ++maxPos;
  rows.sort((a, b) => a.official_finish_position - b.official_finish_position || a.horse_number - b.horse_number);
  for (let i = 0; i < rows.length;) {
    const pos = rows[i].official_finish_position;
    const same = rows.filter(x => x.official_finish_position === pos);
    if (same.length > 1) same.sort((a, b) => a.horse_number - b.horse_number).forEach((r, j) => { r.dead_heat_group = (r.dead_heat_group || 1); r.dead_heat_order_in_group = j + 1; });
    i += same.length || 1;
  }
  return rows;
}
function parseRakutenResultHtml(html) {
  const $ = cheerio.load(html);
  const resultTable = pickResultTable($);
  const parsedRows = parseResultRows($, resultTable);
  const raceCancelled = isRaceCancelled(parsedRows);
  const rows = finalizeResultRows(parsedRows, { raceCancelled });
  const validNumbers = new Set(rows.map(r => r.horse_number).filter(n => Number.isFinite(n)));
  // 中止のレースの払戻欄は「返還」だけなので、払戻としては扱わない
  const payouts = raceCancelled ? [] : parsePayouts($, validNumbers);
  return { rows, payouts, raceCancelled, $, isNotReady: isNotReadyText($('body').text()) };
}

module.exports = { U, isNotReadyText, pickResultTable, parseResultRows, parsePayouts, parseQuinellaRow, finalizeResultRows, isRaceCancelled, parseRakutenResultHtml };
