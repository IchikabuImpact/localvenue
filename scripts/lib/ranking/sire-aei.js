/**
 * @file  scripts/lib/ranking/sire-aei.js
 * @role  JBIS 種牡馬成績ページ（/horse/<id>/sire/record/）の「年代別」AEI を読み、
 *        年ごとの AEI と「今の勢い」（直近年 AEI ÷ 過去数年の平均 AEI）を扱う。
 */

'use strict';

const cheerio = require('cheerio');

// 「年代別」表の列順（順位, AEI の2列ずつ）
// 「年代別」表の見出し → 区分。種牡馬成績は6区分、BMS成績は芝・ダートの無い4区分
const AEI_DIVISION_LABELS = {
  'サラ総合（総合）': 'total',
  'サラ中央（総合）': 'central_total',
  'サラ中央（平地）': 'central_flat',
  'サラ地方（平地）': 'local_flat',
  'サラ中央（芝）': 'central_turf',
  'サラ中央（ダート）': 'central_dirt',
};
const AEI_DIVISIONS = Object.values(AEI_DIVISION_LABELS);

// 種牡馬としての成績（sire）と、母の父としての成績（bms）
const AEI_ROLES = {
  sire: { path: 'sire/record/' },
  bms: { path: 'sire/bms/' },
};

function buildSireRecordUrl(sireId, role = 'sire') {
  const r = AEI_ROLES[role];
  if (!r) throw new Error(`unknown role: ${role}`);
  return `https://www.jbis.or.jp/horse/${toJbisId(sireId)}/${r.path}`;
}

function toNumberOrNull(text) {
  const t = String(text || '').replace(/,/g, '').trim();
  if (!t || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/**
 * 「年代別」表を [{ year, division, rank, aei }] にする。値のない区分は出さない。
 */
function parseSireAeiHistory(html) {
  const $ = cheerio.load(html);
  // 「年代別」見出しの後に、文書の順で最初に出てくる表（入れ子の深さに関係なく探す）
  const ordered = $('h3, .data-7__inner').toArray();
  const at = ordered.findIndex((el) => el.tagName === 'h3' && $(el).text().trim() === '年代別');
  if (at < 0) return [];
  // 次の見出し（世代別など）が先に来たら、年代別の表は無い
  const next = ordered[at + 1];
  if (!next || next.tagName === 'h3') return [];
  const table = $(next);

  const rows = [];
  // 1行目の見出し（年度の後ろ）に並ぶ区分名から、列の並びを決める
  const headerCells = table.children('div').first().children('div').toArray().map((el) => $(el).text().trim());
  const divisions = headerCells.slice(1).map((label) => AEI_DIVISION_LABELS[label]).filter(Boolean);
  if (!divisions.length) return [];

  table.children('div').each((_, row) => {
    const cells = $(row).children('div');
    const year = toNumberOrNull($(cells[0]).text());
    if (!year || year < 1900 || year > 2100) return;
    divisions.forEach((division, i) => {
      const rank = toNumberOrNull($(cells[1 + i * 2]).text());
      const aei  = toNumberOrNull($(cells[2 + i * 2]).text());
      if (aei === null) return;
      rows.push({ year, division, rank, aei });
    });
  });
  return rows;
}

/**
 * 今の勢い = 対象年の AEI ÷ その前 baseYears 年の AEI 平均。
 * 過去の年が minBaseYears 未満、または平均が 0 のときは ratio を null にする。
 */
function computeAeiMomentum(history, { year, division = 'local_flat', baseYears = 3, minBaseYears = 2 } = {}) {
  const byYear = new Map(
    history.filter((r) => r.division === division).map((r) => [r.year, r.aei])
  );
  const current = byYear.has(year) ? byYear.get(year) : null;
  const base = [];
  for (let y = year - baseYears; y < year; y += 1) {
    if (byYear.has(y)) base.push(byYear.get(y));
  }
  const baseAvg = base.length ? base.reduce((a, b) => a + b, 0) / base.length : null;
  const ratio = current !== null && base.length >= minBaseYears && baseAvg > 0
    ? current / baseAvg
    : null;
  return { year, division, current, baseAvg, baseCount: base.length, ratio };
}

/**
 * JBIS の馬IDを10桁にそろえる（sire_ranking.sire_id は先頭の0が落ちた数値）。
 */
function toJbisId(id) {
  const digits = String(id || '').replace(/\D/g, '');
  if (!digits || digits.length > 10) return null;
  return digits.padStart(10, '0');
}

function buildHorseSearchUrl(keyword, { exact = true } = {}) {
  const params = new URLSearchParams({ sid: 'horse', keyword });
  if (exact) params.set('match', 'exact');
  return `https://www.jbis.or.jp/horse/result/?${params.toString()}`;
}

// 世代番号の表記ゆれ（２ / 2 / Ⅱ / II）。JBIS も馬によって「アルデバランⅡ」「クリエイター２」と分かれる
const GENERATION_MARKS = [
  [/(?:Ⅳ|IV|４|4)$/, '4'],
  [/(?:Ⅲ|III|３|3)$/, '3'],
  [/(?:Ⅱ|II|２|2)$/, '2'],
];

/**
 * 比較用の名前。国名（(USA) など）を外し、末尾の世代番号を半角数字にそろえる。
 */
function sireNameKey(name) {
  let s = String(name || '').trim().replace(/\([A-Z]{2,4}\)$/, '').trim();
  for (const [re, digit] of GENERATION_MARKS) {
    if (re.test(s) && !/^\d+$/.test(s)) { s = s.replace(re, `#${digit}`); break; }
  }
  return s;
}

/**
 * 世代番号を外した名前（DB の前方一致や JBIS 検索に使う）。
 */
function sireBaseName(name) {
  return sireNameKey(name).replace(/#\d$/, '');
}

/**
 * JBIS の名前（国名付き）が出馬表の名前と同じ馬か。
 * 「Dawn Approach(IRE)」と「Dawn Approach」、「アルデバランⅡ(USA)」と「アルデバラン２」は同じとみなす。
 */
function isSameSireName(jbisName, formName) {
  const a = sireNameKey(jbisName);
  return Boolean(a) && a === sireNameKey(formName);
}

/**
 * 馬名検索の結果から、種牡馬（「種」タグがある行）を [{ jbisId, name, birthYear }] で返す。
 */
function parseHorseSearchResult(html) {
  const $ = cheerio.load(html);
  const rows = [];
  $('a.tag-result-stallion').each((_, tag) => {
    const row = $(tag).closest('.jc-between').parent();
    const a = row.find('.jc-between > a.txt-link').first();
    const m = (a.attr('href') || '').match(/^\/horse\/(\d{10})\/$/);
    if (!m) return;
    const birthYear = toNumberOrNull(row.children('.jc-center').first().text());
    rows.push({ jbisId: m[1], name: a.text().trim(), birthYear });
  });
  return rows;
}

/**
 * 検索結果から出馬表の父名に当たる種牡馬を1頭に絞る。同名が複数いれば生年が新しい方。
 */
function pickSireFromSearch(rows, formName) {
  const hits = rows.filter((r) => isSameSireName(r.name, formName));
  if (!hits.length) return null;
  return hits.sort((x, y) => (y.birthYear || 0) - (x.birthYear || 0))[0];
}

/**
 * 馬の基本情報ページ（/horse/<id>/）から名前・生年月日・父・母を読む。
 */
function parseHorseProfile(html) {
  const $ = cheerio.load(html);
  const name = $('h1').first().text().trim() || null;
  const nameEn = $('.hdg1-search__sub').first().text().trim() || null;
  const born = $('dt').filter((_, el) => $(el).text().trim() === '生年月日').first().next('dd').text();
  const m = born.match(/(\d{4})\.(\d{1,2})\.(\d{1,2})/);
  const birthDate = m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
  // 血統表には祖父母の .data-3__male / .data-3__female もあるので、「父」「母」見出しの直後を読む
  const parent = (selector) => {
    const a = $(`${selector}-hdg`).first().next(selector).find('a[href^="/horse/"]').first();
    const id = (a.attr('href') || '').match(/^\/horse\/(\d{10})\//);
    return { name: a.text().trim() || null, jbisId: id ? id[1] : null };
  };
  const father = parent('.data-3__male');
  const mother = parent('.data-3__female');
  return {
    name,
    nameEn,
    birthDate,
    fatherName: father.name,
    fatherJbisId: father.jbisId,
    motherName: mother.name,
    motherJbisId: mother.jbisId,
  };
}

function buildHorseProfileUrl(jbisId) {
  return `https://www.jbis.or.jp/horse/${toJbisId(jbisId)}/`;
}

async function saveSireAeiHistory(conn, jbisId, rows, role = 'sire') {
  if (!rows.length) return 0;
  const sql = `
    INSERT INTO sire_aei_yearly (jbis_id, role, year, division, rank_position, aei)
    VALUES (?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      rank_position = VALUES(rank_position),
      aei           = VALUES(aei)
  `;
  for (const r of rows) {
    await conn.execute(sql, [jbisId, role, r.year, r.division, r.rank, r.aei]);
  }
  return rows.length;
}

module.exports = {
  AEI_DIVISION_LABELS,
  AEI_DIVISIONS,
  AEI_ROLES,
  buildHorseProfileUrl,
  buildHorseSearchUrl,
  buildSireRecordUrl,
  computeAeiMomentum,
  isSameSireName,
  sireBaseName,
  sireNameKey,
  parseHorseProfile,
  parseHorseSearchResult,
  parseSireAeiHistory,
  pickSireFromSearch,
  saveSireAeiHistory,
  toJbisId,
};
