'use strict';

const MODEL_VERSION = 'yosou-v1';
const DEFAULT_SCORING_CONFIG = Object.freeze({
  summerBonus: {
    startYmd: '20260701',
    endYmd: '20260930',
    fastTrackConditions: ['良', '稍重'],
    wetTrackConditions: ['重', '不良'],
    fastTrackSireRules: [
      { name: 'ジョーカプチーノ', pct: 12 },
      { name: 'ガルボ', pct: 10 },
      { name: 'ルヴァンスレーヴ', pct: 10 },
      { name: 'ナダル', pct: 10 },
      { name: 'フォーウィールドライブ', pct: 10 },
      { name: 'ダノンレジェンド', pct: 10 },
      { name: 'リアルスティール', pct: 10 },
      { name: 'マクフィ', pct: 10 },
    ],
    fastTrackBroodmareSireRules: [
      { name: 'マンハッタンカフェ', pct: 10 },
      { name: 'ジョーカプチーノ', pct: 10 },
      { name: 'ゴールドアリュール', pct: 8 },
      { name: 'サウスヴィグラス', pct: 8 },
      { name: 'シンボリクリスエス', pct: 5 },
      { name: 'シーザリオ', pct: 5 },
    ],
    wetTrackSireRules: [
      { name: 'ルヴァンスレーヴ', pct: 10 },
      { name: 'ナダル', pct: 10 },
      { name: 'キズナ', pct: 5 },
      { name: 'ディーマジェスティ', pct: 5 },
      { name: 'アルアイン', pct: 5 },
      { name: 'ダノンプレミアム', pct: 5 },
      { name: 'ミッキーアイル', pct: 5 },
    ],
    wetTrackBroodmareSireRules: [
      { name: 'マンハッタンカフェ', pct: 8 },
      { name: 'ゴールドアリュール', pct: 8 },
      { name: 'ディープインパクト', pct: 5 },
      { name: 'ダイワメジャー', pct: 5 },
      { name: 'サウスヴィグラス', pct: 5 },
      { name: 'キングカメハメハ', pct: 5 },
      { name: 'フレンチデピュティ', pct: 5 },
      { name: 'フジキセキ', pct: 5 },
      { name: 'Frankel', pct: 5 },
      { name: 'フランケル', pct: 5 },
      { name: 'Galileo', pct: 5 },
      { name: 'ガリレオ', pct: 5 },
      { name: 'Harbinger', pct: 5 },
      { name: 'ハービンジャー', pct: 5 },
      { name: 'TheGurkha', pct: 5 },
      { name: 'The Gurkha', pct: 5 },
      { name: 'ザグルカ', pct: 5 },
    ],
    damFamilyRules: [
      { name: 'ニキーヤ', pct: 5 },
      { name: 'ラバヤデール', pct: 5 },
      { name: 'リープオブフェイス', pct: 5 },
      { name: 'ファームフェイス', pct: 5 },
      { name: 'ヌチバナ', pct: 5 },
      { name: 'ハマオリ', pct: 5 },
      { name: 'エウリディーチェ', pct: 5 },
      { name: 'ギャラクシーソウル', pct: 5 },
      { name: 'バレエブラン', pct: 5 },
      { name: 'オリエントチャーム', pct: 5 },
      { name: 'ガーネットチャーム', pct: 5 },
      { name: 'ピクシーチャーム', pct: 5 },
      { name: 'クィーンチャーム', pct: 5 },
      { name: 'オリエントワークス', pct: 5 },
      { name: 'チャームザワールド', pct: 5 },
      { name: 'エレガントチャーム', pct: 5 },
      { name: 'アルヴェント', pct: 5 },
    ],
    weightAllowance: {
      pct: 3,
      minDiffKg: 2,
      smallFillyMaxWeight: 450,
      threeYearOldFilly: true,
    },
    youngRace: {
      maxAge: 3,
      minYoungHorseRatio: 0.6,
      sireBoostPct: 30,
      juvenileSireRankingBonusPct: 15,
    },
  },
});

const norm  = s => (s || '').replace(/\s+/g, ' ').replace(/[ 　\t]/g, '').trim();
const headN = (s, n) => Array.from(s || '').slice(0, n).join('');

function scoringConfigOrDefault(scoringConfig) {
  return scoringConfig || DEFAULT_SCORING_CONFIG;
}

function summerConfig(scoringConfig) {
  return scoringConfigOrDefault(scoringConfig).summerBonus || {};
}

function asSet(values) {
  return values instanceof Set ? values : new Set(values || []);
}

// 全角英数字→半角変換
const toHalf = s => (s || '').replace(/[Ａ-Ｚａ-ｚ０-９]/g, c =>
  String.fromCharCode(c.charCodeAt(0) - 0xFEE0)
);

/**
 * レース名からクラスレベル(1〜5)を抽出する。
 * 重賞/特別=5, A/B1=4, B2/B3=3, C1/C2=2, C3/C4/新馬=1, 不明=null
 */
function parseRaceClassLevel(title) {
  if (!title) return null;
  const t = toHalf(title);
  if (/重賞|グランプリ|ダービー|オークス|Jpn[I1]|GI/.test(t)) return 5;
  if (/B1[^0-9]|B1$/.test(t))  return 4;
  if (/A[1-4]?/.test(t))        return 4;
  if (/B[23]/.test(t))          return 3;
  if (/C[12]/.test(t))          return 2;
  if (/C[34]/.test(t) || /新馬|未格付|2歳|3歳新/.test(t)) return 1;
  if (/\bA\b/.test(t))          return 4;
  if (/\bB\b/.test(t))          return 3;
  if (/\bC\b/.test(t))          return 2;
  return null;
}

/**
 * レースクラスレベルから JBIS未登録調教師のフォールバックスコアを計算する。
 * 「クラスレベル -1 段階」として扱う（上位クラスでも未登録=一段落ちる）。
 *   Lv5→60, Lv4→40, Lv3→20, Lv2→10, Lv1/不明→10
 *
 * Lv1（C3/C4/新馬）のみ 10→20 に引き上げ中（2026-08-23〜1週間試験運用）。
 * このクラス帯は無名調教師の馬が大穴を出す傾向が観測されたため、
 * 無名調教師へのペナルティを緩めて穴馬を拾いやすくする狙い。
 * 様子を見て元の10に戻すか本採用するか判断する。
 */
function trainerFallbackScore(raceClassLevel) {
  if (raceClassLevel === 1) return 20;
  const SCORES = { 5: 60, 4: 40, 3: 20, 2: 10, 1: 10 };
  const level = Math.max(1, (raceClassLevel || 2) - 1);
  return SCORES[level] ?? 10;
}

/**
 * クラス別の調教師スコア乗数を返す。
 * 上位クラス（重賞/A/B1）は評価そのまま。
 * 下級クラスほど調教師のJBISランキングと実際の勝率の相関が薄れるため抑える。
 *   Lv5/4 → 1.0（そのまま）
 *   Lv3   → 0.8（B2/B3）
 *   Lv2   → 0.6（C1/C2）
 *   Lv1   → 0.4（C3/C4/新馬）
 *   不明  → 0.7
 */
function trainerClassMultiplier(raceClassLevel) {
  const TABLE = { 5: 1.0, 4: 1.0, 3: 0.8, 2: 0.6, 1: 0.4 };
  return TABLE[raceClassLevel] ?? 0.7;
}

function customScore(horse) {
  let bonus = 0;
  if (horse.horse_number % 2 === 0) bonus += horse.horse_number;
  const m = (horse.sex_age || '').match(/(\d+)/);
  if (m) {
    const age = parseInt(m[1], 10);
    if (age === 2) bonus += 40;
    else if (age === 3) bonus += 30;
    else if (age === 4) bonus += 20;
  }
  return bonus >>> 0;
}

function parseAge(sexAge) {
  const m = String(sexAge || '').match(/(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

function isYoungRace(racingFormRows, raceTitle, scoringConfig = DEFAULT_SCORING_CONFIG) {
  const cfg = summerConfig(scoringConfig).youngRace || {};
  const maxAge = cfg.maxAge ?? 3;
  const ages = (racingFormRows || [])
    .map(row => parseAge(row.sex_age))
    .filter(Number.isFinite);
  if (!ages.length) return /2歳|3歳|新馬/.test(raceTitle || '');
  const youngCount = ages.filter(age => age <= maxAge).length;
  const ratio = youngCount / ages.length;
  return ratio >= (cfg.minYoungHorseRatio ?? 0.6) || /2歳|3歳|新馬/.test(raceTitle || '');
}

function isSummerBodyWeightMonth(raceId) {
  const month = Number(String(raceId || '').slice(4, 6));
  return month >= 7 && month <= 9;
}

function summerBodyWeightMultiplier({ raceId, sexAge, horseWeightDiff }) {
  if (!isSummerBodyWeightMonth(raceId)) return 1;
  if (horseWeightDiff == null || horseWeightDiff === '') return 1;

  const diff = Number(horseWeightDiff);
  if (!Number.isFinite(diff)) return 1;

  const sex = String(sexAge || '').trim().charAt(0);
  if (sex === '牝') {
    const age = Number((String(sexAge || '').match(/(\d+)/) || [])[1]);
    const positiveUpper = age >= 2 && age <= 4 ? 15 : 7;
    if (diff >= 5 && diff <= positiveUpper) return 1.05;
    if (diff <= -7) return 0.95;
  }

  if (sex === '牡' && diff <= -10) return 0.95;
  return 1;
}

function buildPrefixMaxScore(rows, nameKey) {
  const prefixMax = new Map();
  for (const r of rows) {
    const key = headN(norm(r[nameKey]), 3);
    // >>> 0 は負の数を巨大な正整数に変換するバグがあるため Math.max を使う
    const val = Math.max(0, Number(r.score) || 0);
    const cur = prefixMax.get(key) || 0;
    if (val > cur) prefixMax.set(key, val);
  }
  return prefixMax;
}

function buildSireRows(rows) {
  return rows
    .map(r => ({ sire_name: norm(r.sire_name), score: Math.max(0, Number(r.score) || 0) }))
    .filter(r => r.sire_name.length > 0)
    .sort((a, b) => b.sire_name.length - a.sire_name.length);
}

function findSireScore(sireRows, sireText) {
  const S = norm(sireText);
  if (!S) return 0;
  for (const r of sireRows) {
    const R = r.sire_name;
    if (S.startsWith(R) || R.startsWith(S)) return r.score;
  }
  return 0;
}

function buildNameMaxScore(rows, nameKey) {
  const nameMax = new Map();
  for (const r of rows || []) {
    const key = norm(r[nameKey]);
    if (!key) continue;
    const val = Math.max(0, Number(r.score) || 0);
    const cur = nameMax.get(key) || 0;
    if (val > cur) nameMax.set(key, val);
  }
  return nameMax;
}

function isLimitedSireBonusActive(raceId, scoringConfig = DEFAULT_SCORING_CONFIG) {
  const cfg = summerConfig(scoringConfig);
  const ymd = String(raceId || '').slice(0, 8);
  return /^\d{8}$/.test(ymd)
    && cfg.startYmd
    && cfg.endYmd
    && ymd >= cfg.startYmd
    && ymd <= cfg.endYmd;
}

function matchesLimitedBonusSire(sireText, scoringConfig = DEFAULT_SCORING_CONFIG) {
  const cfg = summerConfig(scoringConfig);
  return matchBloodRules([
    ...(cfg.fastTrackSireRules || []),
    ...(cfg.wetTrackSireRules || []),
  ], sireText).matched;
}

function matchesLimitedBonusBroodmareSire(broodmareSireText, scoringConfig = DEFAULT_SCORING_CONFIG) {
  const cfg = summerConfig(scoringConfig);
  return matchBloodRules([
    ...(cfg.fastTrackBroodmareSireRules || []),
    ...(cfg.wetTrackBroodmareSireRules || []),
  ], broodmareSireText).matched;
}

function matchBloodRules(rules, bloodText) {
  const blood = norm(bloodText);
  if (!blood) return { matched: false, pct: 0 };

  let pct = 0;
  for (const rule of rules || []) {
    const target = norm(rule.name);
    if (blood.startsWith(target) || target.startsWith(blood)) pct = Math.max(pct, rule.pct);
  }
  return { matched: pct > 0, pct };
}

function pctBonus(coreScore, pct) {
  return Math.round(coreScore * pct / 100);
}

function summerTrackType(trackCondition, scoringConfig = DEFAULT_SCORING_CONFIG) {
  const cfg = summerConfig(scoringConfig);
  if (asSet(cfg.wetTrackConditions).has(trackCondition)) return 'wet';
  if (asSet(cfg.fastTrackConditions).has(trackCondition)) return 'fast';
  return 'fast';
}

function limitedSireBonus(coreScore, raceId, sireText, trackCondition = '良', scoringConfig = DEFAULT_SCORING_CONFIG) {
  // 夏場に強い父系血統を、良/稍重と重/不良で分けて9月末まで加点する。
  const cfg = summerConfig(scoringConfig);
  if (!isLimitedSireBonusActive(raceId, scoringConfig)) return 0;
  const rules = summerTrackType(trackCondition, scoringConfig) === 'wet'
    ? cfg.wetTrackSireRules
    : cfg.fastTrackSireRules;
  const match = matchBloodRules(rules, sireText);
  if (!match.matched) return 0;
  return pctBonus(coreScore, match.pct);
}

function limitedBroodmareSireBonus(coreScore, raceId, broodmareSireText, trackCondition = '良', scoringConfig = DEFAULT_SCORING_CONFIG) {
  // 夏場に強い母父血統を、良/稍重と重/不良で分けて9月末まで加点する。
  const cfg = summerConfig(scoringConfig);
  if (!isLimitedSireBonusActive(raceId, scoringConfig)) return 0;
  const rules = summerTrackType(trackCondition, scoringConfig) === 'wet'
    ? cfg.wetTrackBroodmareSireRules
    : cfg.fastTrackBroodmareSireRules;
  const match = matchBloodRules(rules, broodmareSireText);
  if (!match.matched) return 0;
  return pctBonus(coreScore, match.pct);
}

function summerDamFamilyBonus(coreScore, raceId, damText, scoringConfig = DEFAULT_SCORING_CONFIG) {
  // ニキーヤ牝系は父/母父では拾えないため、dam欄に出た場合だけ控えめに加点する。
  const cfg = summerConfig(scoringConfig);
  if (!isLimitedSireBonusActive(raceId, scoringConfig)) return 0;
  const match = matchBloodRules(cfg.damFamilyRules, damText);
  if (!match.matched) return 0;
  return pctBonus(coreScore, match.pct);
}

function summerWeightAllowanceBonus(coreScore, raceId, carriedWeight, raceMaxCarriedWeight, sexAge, horseWeight, scoringConfig = DEFAULT_SCORING_CONFIG) {
  const cfg = summerConfig(scoringConfig);
  const weightCfg = cfg.weightAllowance || {};
  if (!isLimitedSireBonusActive(raceId, scoringConfig)) return 0;
  if (carriedWeight == null || carriedWeight === '') return 0;
  if (raceMaxCarriedWeight == null || raceMaxCarriedWeight === '') return 0;
  const weight = Number(carriedWeight);
  const maxWeight = Number(raceMaxCarriedWeight);
  if (!Number.isFinite(weight) || !Number.isFinite(maxWeight)) return 0;
  if (maxWeight - weight < (weightCfg.minDiffKg ?? 2)) return 0;

  const sex = String(sexAge || '').trim().charAt(0);
  const age = Number((String(sexAge || '').match(/(\d+)/) || [])[1]);
  const bodyWeight = Number(horseWeight);
  const isSmallFilly = sex === '牝' && Number.isFinite(bodyWeight) && bodyWeight <= (weightCfg.smallFillyMaxWeight ?? 450);
  const isThreeYearOldFilly = !!weightCfg.threeYearOldFilly && sex === '牝' && age === 3;
  if (!isSmallFilly && !isThreeYearOldFilly) return 0;

  return pctBonus(coreScore, weightCfg.pct ?? 3);
}

function buildDefaultScoringFactors(scoringConfig = DEFAULT_SCORING_CONFIG) {
  return [
    {
      name: 'summerSire',
      compute: ({ coreScore, raceId, row, trackCondition }) =>
        limitedSireBonus(coreScore, raceId, row.sire, trackCondition, scoringConfig),
    },
    {
      name: 'summerBroodmareSire',
      compute: ({ coreScore, raceId, row, trackCondition }) =>
        limitedBroodmareSireBonus(coreScore, raceId, row.broodmare_sire, trackCondition, scoringConfig),
    },
    {
      name: 'summerDamFamily',
      compute: ({ coreScore, raceId, row }) =>
        summerDamFamilyBonus(coreScore, raceId, row.dam, scoringConfig),
    },
    {
      name: 'summerWeightAllowance',
      compute: ({ coreScore, raceId, row, raceContext }) =>
        summerWeightAllowanceBonus(
          coreScore,
          raceId,
          row.carried_weight,
          raceContext.raceMaxCarriedWeight,
          row.sex_age,
          row.horse_weight,
          scoringConfig
        ),
    },
  ];
}

function applyScoringFactors({ factors, row, coreScore, raceContext }) {
  let totalBonus = 0;
  const breakdown = {};
  for (const factor of factors || []) {
    const raw = typeof factor.compute === 'function'
      ? factor.compute({ row, coreScore, raceContext, ...raceContext })
      : 0;
    const bonus = Math.max(0, Number(raw) || 0);
    totalBonus += bonus;
    breakdown[factor.name] = bonus;
  }
  return { totalBonus, breakdown };
}

/**
 * satellites: プラグイン型サテライトファクターの配列。
 * 各要素は { name: string, bonuses: Map<horse_number, number> }。
 * calculatePrediction はコアスコアにボーナスを加算するだけで、
 * ファクターのロジック自体は各satellites/**ファイルに閉じている。
 */
function calculatePrediction({
  raceId,
  racingFormRows,
  jockeyRows,
  trainerRows,
  sireRows,
  juvenileSireRows = [],
  weather       = null,
  trackCondition = null,
  raceTitle     = null,
  satellites    = [],
  paceType      = null,
  scoringConfig = DEFAULT_SCORING_CONFIG,
  scoringFactors = null,
  generatedAt   = new Date().toISOString(),
}) {
  const jrPrefixMax = buildPrefixMaxScore(jockeyRows, 'jockey_name');
  const trPrefixMax = buildPrefixMaxScore(trainerRows, 'trainer_name');
  const normalizedSireRows = buildSireRows(sireRows);
  const juvenileSireScores = buildSireRows(juvenileSireRows);

  // レースクラスから調教師スコア補正値を計算
  const classLevel  = parseRaceClassLevel(raceTitle);
  const trFallback  = trainerFallbackScore(classLevel);
  const trMultiplier = trainerClassMultiplier(classLevel);
  const carriedWeights = racingFormRows
    .map(row => Number(row.carried_weight))
    .filter(Number.isFinite);
  const raceMaxCarriedWeight = carriedWeights.length ? Math.max(...carriedWeights) : null;
  const configuredFactors = scoringFactors || buildDefaultScoringFactors(scoringConfig);
  const raceContext = {
    raceId,
    babaCode: Number(String(raceId || '').slice(10, 12)),
    racingFormRows,
    trackCondition,
    weather,
    raceTitle,
    raceClass: classLevel,
    raceMaxCarriedWeight,
  };
  const youngRace = isYoungRace(racingFormRows, raceTitle, scoringConfig);
  const youngRaceConfig = summerConfig(scoringConfig).youngRace || {};

  const calc = racingFormRows.map(row => {
    const jScore = jrPrefixMax.get(headN(norm(row.jockey),  3)) || 0;
    const tJbis  = trPrefixMax.get(headN(norm(row.trainer), 3)) || 0;
    // JBIS登録あり→そのスコア、未登録→クラスフォールバック。その後クラス乗数を適用
    const tRaw   = tJbis > 0 ? tJbis : trFallback;
    const tScore = Math.round(tRaw * trMultiplier);
    const sScore = findSireScore(normalizedSireRows, row.sire) || 0;
    const cScore = customScore({ horse_number: row.horse_number, sex_age: row.sex_age });
    const youngSireBoost = youngRace
      ? Math.round(sScore * ((youngRaceConfig.sireBoostPct ?? 30) / 100))
      : 0;
    const juvenileSireRankScore = youngRace
      ? findSireScore(juvenileSireScores, row.sire)
      : 0;
    const juvenileSireRankBonus = Math.round(
      juvenileSireRankScore * ((youngRaceConfig.juvenileSireRankingBonusPct ?? 15) / 100)
    );
    // @seq-note coreScore = 騎手 + 調教師 + 種牡馬 + カスタム + 若駒レース補正
    const coreScore = jScore + tScore + sScore + cScore + youngSireBoost + juvenileSireRankBonus;
    // @seq-note scoringFactors（期間限定ボーナス4種と馬別ルール）を1つずつ compute して足す
    const factorResult = applyScoringFactors({
      factors: configuredFactors,
      row,
      coreScore,
      raceContext,
    });
    let satelliteBonus = factorResult.totalBonus;
    const satelliteBreakdown = { ...factorResult.breakdown };
    // @seq-note satellites のボーナスを足す（capPct があれば coreScore の%で上限）
    for (const s of satellites) {
      const raw = s.bonuses.get(row.horse_number) || 0;
      const bonus = s.capPct != null
        ? Math.min(raw, Math.round(coreScore * s.capPct / 100))
        : raw;
      satelliteBonus += bonus;
      satelliteBreakdown[s.name] = bonus;
    }
    let total = (coreScore + satelliteBonus) >>> 0;
    if (total === 0) total += row.horse_number;
    const bodyweightMultiplier = summerBodyWeightMultiplier({
      raceId,
      sexAge: row.sex_age,
      horseWeightDiff: row.horse_weight_diff,
    });
    const totalBeforeBodyweight = total;
    total = Math.max(0, Math.round(total * bodyweightMultiplier));
    return {
      horse_number: row.horse_number,
      horse_name:   row.horse_name,
      score: total,
      breakdown: {
        jockey: jScore, trainer: tScore,
        trainerJbis: tJbis, trainerMultiplier: trMultiplier,
        sire: sScore, custom: cScore,
        youngRace,
        youngSireBoost,
        juvenileSireRank: juvenileSireRankScore,
        juvenileSireRankingBonus: juvenileSireRankBonus,
        ...satelliteBreakdown,
        bodyweightMultiplier,
        bodyweightAdjustment: total - totalBeforeBodyweight,
        horseWeightDiff: row.horse_weight_diff ?? null,
      },
    };
  });

  // @seq-note スコアの高い順に並べ、先頭を best（◎）にする
  calc.sort((a, b) => b.score - a.score || a.horse_number - b.horse_number);
  const best = calc[0];

  return {
    model: MODEL_VERSION,
    race_id: raceId,
    items: calc,
    best,
    weather,
    trackCondition,
    raceClass: classLevel,
    paceType,
    generatedAt,
  };
}

module.exports = {
  MODEL_VERSION,
  DEFAULT_SCORING_CONFIG,
  norm,
  headN,
  toHalf,
  parseRaceClassLevel,
  trainerFallbackScore,
  trainerClassMultiplier,
  customScore,
  parseAge,
  isYoungRace,
  isSummerBodyWeightMonth,
  summerBodyWeightMultiplier,
  buildPrefixMaxScore,
  buildSireRows,
  buildNameMaxScore,
  findSireScore,
  isLimitedSireBonusActive,
  matchesLimitedBonusSire,
  matchesLimitedBonusBroodmareSire,
  matchBloodRules,
  summerTrackType,
  limitedSireBonus,
  limitedBroodmareSireBonus,
  summerDamFamilyBonus,
  summerWeightAllowanceBonus,
  buildDefaultScoringFactors,
  applyScoringFactors,
  calculatePrediction,
};
