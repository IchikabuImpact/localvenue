'use strict';

/**
 * 調べもの用API（高配当・傾向・馬の戦績）の引数の読み取りと、小さいローカルモデル向けの文章作り。
 *
 * @copyright © 2026 IchikabuImpact
 * @license Commercial use prohibited without permission.
 */

const { formatDateJa } = require('./racecard-text');
const { MAX_LIMIT, TREND_KEYS } = require('./research-repository');

const RESEARCH_USAGE = [
  '調べもの用API（LAN内専用・開発用DBを読むだけ）',
  '',
  '  GET /upsets  高配当が出たレース',
  '    month=YYYYMM（または from=YYYYMMDD&to=YYYYMMDD。省略時は直近30日）',
  '    bet=win|place|quinella（単勝/複勝/馬連でも可。既定 win）',
  '    min=最低配当（円。既定 10000 = 万馬券）  venue=競馬場名  limit=件数（最大30）',
  '  GET /trends  回収率と穴勝ちの傾向',
  '    by=sire|jockey|trainer|venue|distance（種牡馬/騎手/調教師/競馬場/距離でも可。既定 sire）',
  '    month= / from= / to=（省略時は直近90日）  venue=競馬場名  new_sire=1（新種牡馬だけ）',
  '    min_starts=最少出走数（既定 20）  sort=win_roi|upset  limit=件数（最大30）',
  '  GET /horse   1頭の戦績  name=馬名',
  '',
  '  どれも format=text で文章だけを返します。',
].join('\n');

const BET_ALIASES = { win: 'win', 単勝: 'win', place: 'place', 複勝: 'place', quinella: 'quinella', 馬連: 'quinella' };
const BET_NAMES = { win: '単勝', place: '複勝', quinella: '馬連' };
const TREND_ALIASES = {
  sire: 'sire', 種牡馬: 'sire', 父: 'sire',
  jockey: 'jockey', 騎手: 'jockey',
  trainer: 'trainer', 調教師: 'trainer', 厩舎: 'trainer',
  venue: 'venue', 競馬場: 'venue',
  distance: 'distance', 距離: 'distance',
};
const TREND_NAMES = { sire: '種牡馬', jockey: '騎手', trainer: '調教師', venue: '競馬場', distance: '距離' };

const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}`;
const yen = (n) => `${Number(n).toLocaleString('ja-JP')}円`;

/** 日本時間の今日（Date。UTC の各値が日本時間の年月日になる） */
function todayJst(now = new Date()) {
  const j = new Date(now.getTime() + 9 * 3600 * 1000);
  return new Date(Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate()));
}

function isValidYmd(s) {
  if (!/^\d{8}$/.test(s)) return false;
  const y = Number(s.slice(0, 4)), m = Number(s.slice(4, 6)), d = Number(s.slice(6, 8));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * 期間を読む。month=YYYYMM（「11月」「11」も可。未来の月なら前の年）か from/to。どちらも無ければ直近 defaultDays 日。
 * @returns {{ ok: true, from: string, to: string, label: string } | { ok: false, error: string }}
 */
function parsePeriod(query, { now = new Date(), defaultDays = 30 } = {}) {
  const today = todayJst(now);
  const monthIn = String(query.month ?? '').trim().replace(/月$/, '');
  if (monthIn) {
    let y, m;
    if (/^\d{6}$/.test(monthIn)) {
      y = Number(monthIn.slice(0, 4));
      m = Number(monthIn.slice(4, 6));
    } else if (/^\d{1,2}$/.test(monthIn)) {
      m = Number(monthIn);
      y = today.getUTCFullYear();
      if (m > today.getUTCMonth() + 1) y -= 1;
    }
    if (!y || !m || m < 1 || m > 12) return { ok: false, error: `month=${monthIn} は YYYYMM（例: 202611）か「11月」で指定してください` };
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { ok: true, from: `${y}${pad2(m)}01`, to: `${y}${pad2(m)}${pad2(last)}`, label: `${y}年${m}月` };
  }
  const fromIn = String(query.from ?? '').trim();
  const toIn = String(query.to ?? '').trim();
  if (fromIn || toIn) {
    const to = toIn || ymd(today);
    const from = fromIn || to;
    if (!isValidYmd(from) || !isValidYmd(to)) return { ok: false, error: 'from / to は YYYYMMDD の8桁で指定してください（例: 20261101）' };
    if (from > to) return { ok: false, error: 'from が to より後になっています' };
    return { ok: true, from, to, label: `${formatDateJa(from)}〜${formatDateJa(to)}` };
  }
  const start = new Date(today.getTime() - (defaultDays - 1) * 86400000);
  return { ok: true, from: ymd(start), to: ymd(today), label: `直近${defaultDays}日（${formatDateJa(ymd(start))}〜${formatDateJa(ymd(today))}）` };
}

function parseVenue(query, venues) {
  const v = String(query.venue ?? query.baba ?? '').trim();
  if (!v) return { ok: true, babaCode: null, venueName: null };
  const hit = /^\d{1,2}$/.test(v) ? venues.find((x) => x.code === Number(v)) : venues.find((x) => x.name === v);
  if (!hit) return { ok: false, error: `venue=${v} は分かりません。競馬場名（例: 大井、佐賀）で指定してください` };
  return { ok: true, babaCode: hit.code, venueName: hit.name };
}

function parseLimit(query, def) {
  const n = Number(query.limit ?? def);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_LIMIT) : def;
}

function parseUpsetsQuery(query, venues, opts = {}) {
  const period = parsePeriod(query, { ...opts, defaultDays: 30 });
  if (!period.ok) return period;
  const venue = parseVenue(query, venues);
  if (!venue.ok) return venue;
  const bet = BET_ALIASES[String(query.bet ?? 'win').trim()];
  if (!bet) return { ok: false, error: `bet=${query.bet} は win / place / quinella（単勝 / 複勝 / 馬連）で指定してください` };
  const minIn = query.min ?? 10000;
  const minPayout = Number(minIn);
  if (!Number.isInteger(minPayout) || minPayout < 100) return { ok: false, error: `min=${minIn} は100以上の整数（円）で指定してください` };
  return { ok: true, ...period, ...venue, bet, minPayout, limit: parseLimit(query, 20) };
}

function parseTrendsQuery(query, venues, opts = {}) {
  const period = parsePeriod(query, { ...opts, defaultDays: 90 });
  if (!period.ok) return period;
  const venue = parseVenue(query, venues);
  if (!venue.ok) return venue;
  const by = TREND_ALIASES[String(query.by ?? 'sire').trim()];
  if (!by || !TREND_KEYS[by]) return { ok: false, error: `by=${query.by} は sire / jockey / trainer / venue / distance で指定してください` };
  const newSire = ['1', 'true', 'yes'].includes(String(query.new_sire ?? '').toLowerCase());
  // 新種牡馬 = 初年度産駒が今の2歳。birthyear は2桁で入っている
  const newSireFirstCrop = newSire ? (todayJst(opts.now).getUTCFullYear() - 2) % 100 : null;
  const minStarts = Number(query.min_starts ?? (newSire ? 5 : 20));
  if (!Number.isInteger(minStarts) || minStarts < 1) return { ok: false, error: 'min_starts は1以上の整数で指定してください' };
  const sort = String(query.sort ?? 'win_roi') === 'upset' ? 'upset' : 'win_roi';
  return { ok: true, ...period, ...venue, by, newSire, newSireFirstCrop, minStarts, sort, limit: parseLimit(query, 15) };
}

function parseHorseQuery(query) {
  const name = String(query.name ?? '').trim();
  if (!name) return { ok: false, error: 'name=馬名 を指定してください' };
  if (name.length > 30) return { ok: false, error: 'name が長すぎます' };
  return { ok: true, name, limit: parseLimit(query, 10) };
}

/**
 * race_id（YYYYMMDDRRBB）から「2026年11月3日(火) 大井11R」を作る。
 * 年を省くと、小さいモデルが勝手に年を補って間違えることがあるので、年まで書く。
 */
function raceLabel(raceId, venues) {
  const id = String(raceId);
  const y = Number(id.slice(0, 4)), m = Number(id.slice(4, 6)), d = Number(id.slice(6, 8));
  const wd = formatDateJa(id.slice(0, 8)).match(/（(.)）/)[1];
  const code = Number(id.slice(10, 12));
  const venue = venues.find((v) => v.code === code)?.name || `馬場${code}`;
  return `${y}年${m}月${d}日(${wd}) ${venue}${Number(id.slice(8, 10))}R`;
}

function raceDetail(r) {
  const parts = [r.title, r.distance ? `${r.distance}m` : null, r.trackCondition].filter(Boolean);
  return parts.length ? ` ${parts.join(' ')}` : '';
}

function buildUpsetsText(q, rows, venues) {
  const where = q.venueName ? `${q.venueName}・` : '';
  const head = `${where}${q.label}の${BET_NAMES[q.bet]}で${yen(q.minPayout)}以上の配当（配当の高い順、${rows.length}件）`;
  if (!rows.length) return `${head}\n該当するレースはありませんでした。\n`;
  const lines = [head, ''];
  rows.forEach((r, i) => {
    const pop = r.popularity ? `（${r.popularity}番人気）` : '';
    lines.push(`${i + 1}. ${raceLabel(r.raceId, venues)}${raceDetail(r)}: ${BET_NAMES[q.bet]} ${yen(r.payout)}${pop}`);
    for (const h of r.horses) {
      const who = [h.jockey && `騎手 ${h.jockey}`, h.trainer && `調教師 ${h.trainer}`, h.sire && `父 ${h.sire}`].filter(Boolean).join(' / ');
      const pos = h.position ? `${h.position}着 ` : '';
      lines.push(`   ${pos}${h.number}番 ${h.name || '(名前不明)'}${who ? `（${who}）` : ''}`);
    }
  });
  lines.push('', '※人気は払戻の人気順（馬連は組み合わせの人気）。データは毎晩本番から同期した開発用DB。');
  return lines.join('\n') + '\n';
}

function buildTrendsText(q, rows, venues) {
  const name = TREND_NAMES[q.by];
  const where = q.venueName ? `${q.venueName}・` : '';
  const filter = q.newSire ? '新種牡馬（初年度産駒が今の2歳）の産駒、' : '';
  const order = q.sort === 'upset' ? '穴勝ちの多い順' : '単勝回収率の高い順';
  const head = `${where}${q.label}の${name}別成績（${filter}${q.minStarts}走以上、${order}、${rows.length}件）`;
  if (!rows.length) return `${head}\n条件に合うデータはありませんでした。\n`;
  const keyText = (k) => {
    if (q.by === 'venue') return venues.find((v) => v.code === Number(k))?.name || `馬場${k}`;
    if (q.by === 'distance') return `${k}m`;
    return k;
  };
  const lines = [head, ''];
  rows.forEach((r, i) => {
    const best = r.bestWin ? ` 最高単勝${yen(r.bestWin)}` : '';
    lines.push(`${i + 1}. ${keyText(r.key)}: ${r.starts}走 ${r.wins}勝 3着内${r.top3} | 単勝回収率${r.winRoi}% 複勝回収率${r.placeRoi}% | 穴勝ち${r.upsetWins}回${best}`);
  });
  lines.push('', '※回収率は全出走に100円ずつ賭けた場合の戻り。穴勝ちは単勝1,000円（10倍）以上で勝った回数。');
  return lines.join('\n') + '\n';
}

function buildHorseText(q, runs, venues) {
  if (!runs.length) return `「${q.name}」の出走記録は見つかりませんでした。馬名を正確に（カタカナで）指定してください。\n`;
  const first = runs[0];
  const lines = [`${q.name} の戦績（新しい順、${runs.length}走）`];
  const who = [first.sire && `父 ${first.sire}`, first.trainer && `調教師 ${first.trainer}`].filter(Boolean).join(' / ');
  if (who) lines.push(who);
  lines.push('');
  for (const r of runs) {
    const pos = r.position ? `${r.position}着/${r.fieldSize}頭` : `着順なし/${r.fieldSize}頭`;
    const win = r.winPayout ? ` 単勝${yen(r.winPayout)}${r.winPopularity ? `（${r.winPopularity}番人気）` : ''}` : '';
    lines.push(`- ${raceLabel(r.raceId, venues)}${raceDetail(r)}: ${pos}${win}${r.jockey ? ` 騎手 ${r.jockey}` : ''}`);
  }
  lines.push('', '※単勝配当と人気は勝ったレースだけ分かります。');
  return lines.join('\n') + '\n';
}

module.exports = {
  RESEARCH_USAGE,
  buildHorseText,
  buildTrendsText,
  buildUpsetsText,
  parseHorseQuery,
  parsePeriod,
  parseTrendsQuery,
  parseUpsetsQuery,
  raceLabel,
};
