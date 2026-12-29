/**
 * @file  scripts/lib/horse/horse-master.js
 * @role  出馬表の馬（racing_form の馬名＋母名）を JBIS の馬ID（10桁）に結びつけるための、
 *        検索結果の読み取りと照合。DB・通信は持たない（fetch-horse-master.js が使う）。
 *
 * JBIS の馬名検索（完全一致）の結果には、1行ごとに 生年・性別・調教師・父・母 が載っている。
 * 同名の馬（昔の馬など）がいても、生年と母で1頭に絞れるので、基本情報ページは取りに行かない。
 */

'use strict';

const cheerio = require('cheerio');

/**
 * 比較用の名前。全角・半角をそろえ（NFKC）、末尾の国名 (USA) を外し、空白をなくし、小文字にする。
 * 外国産の母は出馬表で「Coral Coast」、JBIS で「Coral Coast(AUS)」のように表記が揺れるため。
 */
function nameKey(name) {
  return String(name || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s*\([A-Za-z]{2,4}\)$/, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/**
 * 出馬表の birthyear（下2桁、例 22）を西暦にする。4桁ならそのまま。
 * 地方で走る馬は2〜12歳くらいなので、50以下は2000年代とみなす。
 */
function toBirthYear(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return null;
  if (n >= 1000) return n;
  if (n >= 100) return null;
  return n <= 50 ? 2000 + n : 1900 + n;
}

function parseYear(text) {
  const n = parseInt(String(text || '').trim(), 10);
  return Number.isInteger(n) ? n : null;
}

/**
 * 馬名検索の結果ページから、すべての行を
 * [{ jbisId, name, birthYear, sex, trainerName, sireName, damName }] で返す。
 * 種牡馬だけでなく競走馬・繁殖牝馬の行もすべて返す。
 */
function parseRacehorseSearch(html) {
  const $ = cheerio.load(html);
  const rows = [];
  $('.jc-between > a.txt-link').each((_, a) => {
    const m = ($(a).attr('href') || '').match(/^\/horse\/(\d{10})\/$/);
    if (!m) return;
    const row = $(a).closest('.jc-between').parent();
    const centers = row.children('.jc-center');
    const lefts = row.children('.jc-left');
    const trainer = lefts.eq(0).find('a').first().text().trim() || null;
    rows.push({
      jbisId: m[1],
      name: $(a).text().trim(),
      birthYear: parseYear(centers.eq(0).text()),
      sex: centers.eq(1).text().trim() || null,
      trainerName: trainer,
      sireName: lefts.eq(1).text().trim() || null,
      damName: lefts.eq(2).text().trim() || null,
    });
  });
  return rows;
}

/**
 * 検索結果から出馬表の馬に当たる1頭を選ぶ。
 * 1. 名前と生年が同じで、母も同じ馬が1頭だけ → search_dam
 * 2. 母で決まらない（表記違いなど）とき、名前と生年が同じで、父も同じ馬が1頭だけ → search_sire
 * どちらでもなければ { hit: null, reason: 'not_found' | 'ambiguous', candidates }。
 *
 * @param {object[]} rows parseRacehorseSearch の結果
 * @param {{ horseName: string, birthYear: number|null, damName: string, sireName?: string }} horse
 */
function pickRacehorse(rows, horse) {
  const sameName = rows.filter((r) => nameKey(r.name) === nameKey(horse.horseName));
  const sameYear = sameName.filter((r) => horse.birthYear == null || r.birthYear === horse.birthYear);

  const byDam = sameYear.filter((r) => nameKey(r.damName) === nameKey(horse.damName));
  if (byDam.length === 1) return { hit: byDam[0], method: 'search_dam' };

  if (horse.sireName) {
    const bySire = sameYear.filter((r) => nameKey(r.sireName) === nameKey(horse.sireName));
    if (bySire.length === 1) return { hit: bySire[0], method: 'search_sire' };
  }

  const candidates = byDam.length || sameYear.length;
  return { hit: null, reason: candidates > 1 ? 'ambiguous' : 'not_found', candidates };
}

module.exports = { nameKey, toBirthYear, parseRacehorseSearch, pickRacehorse };
