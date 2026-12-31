/**
 * 種牡馬の系統（小系統・大系統）を決める。
 *
 * 見るのは「本人とその父」まで（馬から見て父と祖父、母父と母父の父）。それより上はたどらない。
 * 本人 → 父の順に LINE_MARKERS を探し、最初に当たった目印の系統を使う
 * （例: モーニン ← ヘニーヒューズ → ヘネシー系 / ノーザンダンサー系）。
 * 新しい種牡馬も、父が目印にあれば親の系統に入る。
 */

/** [目印の祖先名（日本語・英語の別表記を並べる）, 小系統, 大系統]。上ほど細かい系統を先に書く */
const LINE_MARKERS = [
  // サンデー系
  [['ゴールドアリュール', 'Gold Allure'], 'ゴールドアリュール系', 'サンデー系'],
  [['ディープインパクト', 'Deep Impact'], 'ディープインパクト系', 'サンデー系'],
  [['ステイゴールド', 'Stay Gold'], 'ステイゴールド系', 'サンデー系'],
  [['ハーツクライ', 'Heart\'s Cry'], 'ハーツクライ系', 'サンデー系'],
  [['ダイワメジャー', 'Daiwa Major'], 'ダイワメジャー系', 'サンデー系'],
  [['フジキセキ', 'Fuji Kiseki'], 'フジキセキ系', 'サンデー系'],
  [['アグネスタキオン', 'Agnes Tachyon'], 'アグネスタキオン系', 'サンデー系'],
  [['スペシャルウィーク', 'Special Week'], 'スペシャルウィーク系', 'サンデー系'],
  [['マンハッタンカフェ', 'Manhattan Cafe'], 'マンハッタンカフェ系', 'サンデー系'],
  [['ネオユニヴァース', 'Neo Universe'], 'ネオユニヴァース系', 'サンデー系'],
  [['ゼンノロブロイ', 'Zenno Rob Roy'], 'ゼンノロブロイ系', 'サンデー系'],
  [['サンデーサイレンス', 'Sunday Silence'], 'サンデー系その他', 'サンデー系'],
  // ミスプロ系
  [['キングカメハメハ', 'King Kamehameha', 'ロードカナロア', 'Lord Kanaloa'], 'キングカメハメハ系', 'ミスプロ系'],
  [['Kingmambo', 'キングマンボ', 'Lemon Drop Kid', 'キングズベスト', 'Kings Best', 'エルコンドルパサー'], 'キングマンボ系', 'ミスプロ系'],
  [['サウスヴィグラス', 'South Vigorous', 'エンドスウィープ', 'End Sweep', 'スウェプトオーヴァーボード', 'Swept Overboard', 'アドマイヤムーン'], 'エンドスウィープ系', 'ミスプロ系'],
  [['フォーティナイナー', 'Forty Niner', 'Distorted Humor', 'Flower Alley'], 'フォーティナイナー系', 'ミスプロ系'],
  [['Unbridled', 'アンブライドルド', 'Fappiano', 'ファピアノ', 'アメリカンファラオ', 'American Pharoah', 'Unbridled\'s Song', 'Empire Maker', 'エンパイアメーカー'], 'ファピアノ系', 'ミスプロ系'],
  [['Gone West', 'ゴーンウエスト', 'Raven\'s Pass', 'Elusive Quality', 'Speightstown'], 'ゴーンウエスト系', 'ミスプロ系'],
  [['Smart Strike', 'スマートストライク'], 'スマートストライク系', 'ミスプロ系'],
  [['Seeking the Gold', 'シーキングザゴールド', 'Dubai Millennium', 'Dubawi'], 'シーキングザゴールド系', 'ミスプロ系'],
  [['Mr. Prospector', 'Mr.Prospector', 'ミスタープロスペクター', 'Crafty Prospector', 'Fusaichi Pegasus', 'Street Cry', 'Machiavellian', 'Our Emblem', 'Woodman', 'アフリート', 'Afleet'], 'ミスプロ系その他', 'ミスプロ系'],
  // ノーザンダンサー系
  [['ヘネシー', 'Hennessy', 'ヘニーヒューズ', 'Henny Hughes', 'ヨハネスブルグ', 'Johannesburg', 'Scat Daddy', 'スキャットダディ'], 'ヘネシー系', 'ノーザンダンサー系'],
  [['Storm Cat', 'ストームキャット', 'Storm Bird', 'ストームバード', 'Giant\'s Causeway', 'Tale of the Cat', 'Harlan', 'Gio Ponti', 'Harlan\'s Holiday', 'Forestry', 'Into Mischief'], 'ストームキャット系', 'ノーザンダンサー系'],
  [['Danzig', 'ダンチヒ', 'Danehill', 'デインヒル', 'War Front', 'ウォーフロント', 'Helmet', 'Exceed And Excel', 'Dansili', 'Hard Spun', 'ハードスパン'], 'ダンチヒ系', 'ノーザンダンサー系'],
  [['Deputy Minister', 'デピュティミニスター', 'Vice Regent', 'フレンチデピュティ', 'French Deputy', 'クロフネ', 'Posse', 'Silver Deputy'], 'デピュティミニスター系', 'ノーザンダンサー系'],
  [['Sadler\'s Wells', 'サドラーズウェルズ', 'El Prado', 'Galileo', 'ガリレオ', 'Medaglia d\'Oro', 'Frankel', 'オペラハウス', 'Opera House', 'Montjeu', 'ローエングリン', 'Singspiel', 'In the Wings'], 'サドラーズウェルズ系', 'ノーザンダンサー系'],
  [['Nijinsky', 'ニジンスキー'], 'ニジンスキー系', 'ノーザンダンサー系'],
  [['Lyphard', 'リファール', 'ダンシングブレーヴ', 'Dancing Brave'], 'リファール系', 'ノーザンダンサー系'],
  [['Nureyev', 'ヌレイエフ'], 'ヌレイエフ系', 'ノーザンダンサー系'],
  [['Northern Dancer', 'ノーザンダンサー', 'Marju', 'Last Tycoon', 'Fairy King', 'Wild Again', 'Icecapade', 'Nearctic', 'Dyhim Diamond', 'Night Shift'], 'ノーザンダンサー系その他', 'ノーザンダンサー系'],
  // ヘイルトゥリーズン系（サンデー以外）
  [['Roberto', 'ロベルト', 'Kris S.', 'Silver Hawk', 'ブライアンズタイム', 'Brian\'s Time', 'シンボリクリスエス', 'タニノギムレット', 'グラスワンダー', 'Grass Wonder', 'スクリーンヒーロー'], 'ロベルト系', 'ヘイルトゥリーズン系'],
  [['Hail to Reason', 'ヘイルトゥリーズン', 'Halo', 'ヘイロー', 'Devil\'s Bag', 'Devil His Due', 'タイキシャトル', 'Taiki Shuttle'], 'ヘイルトゥリーズン系その他', 'ヘイルトゥリーズン系'],
  // その他（大系統が上のどれでもないもの）
  [['Macho Uno', 'Holy Bull'], 'ホーリーブル系', 'その他'],
  // ナスルーラ系
  [['A.P. Indy', 'エーピーインディ', 'Pulpit', 'Old Trieste', 'Seattle Slew', 'シアトルスルー', 'Tapit', 'マジェスティックウォリアー', 'Majestic Warrior', 'Lucky Pulpit', 'Mineshaft', 'Malibu Moon', 'Bernardini'], 'A.P.インディ系', 'ナスルーラ系'],
  [['Bold Ruler', 'ボールドルーラー', 'Grey Sovereign', 'Princely Gift', 'サクラバクシンオー', 'Nasrullah', 'ナスルーラ', 'Never Bend', 'Red God', 'トニービン', 'Tony Bin', 'Nashwan', 'Blushing Groom', 'Leroidesanimaux', 'Candy Stripes', 'Kaldoun', 'Smadoun', 'Caro'], 'ナスルーラ系その他', 'ナスルーラ系'],
];

function normName(s) {
  return String(s || '')
    .normalize('NFKC')
    .replace(/\(.*?\)/g, '')
    .replace(/[\s.'’\-]/g, '')
    .toLowerCase();
}

const MARKER_INDEX = new Map();
for (const [names, line, major] of LINE_MARKERS) {
  for (const n of names) MARKER_INDEX.set(normName(n), { line, major });
}

/**
 * sire_master の行から「名前 → 父の名前」の引き方を作る。
 */
function buildFatherLookup(sireRows) {
  const father = new Map();
  for (const s of sireRows) {
    if (!s.father_name) continue;
    father.set(normName(s.sire_name), s.father_name);
    if (s.form_name) father.set(normName(s.form_name), s.father_name);
  }
  return father;
}

/** 本人から父をたどった名前の並び（本人を含む、最大 maxDepth 代。既定は本人と父の2代） */
function ancestry(name, father, maxDepth = 2) {
  const out = [];
  const seen = new Set();
  let cur = name;
  while (cur && out.length < maxDepth) {
    const k = normName(cur);
    if (seen.has(k)) break;
    seen.add(k);
    out.push(String(cur));
    cur = father.get(k);
  }
  return out;
}

/** 父の名前（マスターに無ければ null） */
function fatherOf(name, father) {
  return name ? father.get(normName(name)) || null : null;
}

/** { line, major }。決まらなければ { line: 'その他', major: 'その他' } */
function sireLine(name, father, maxDepth = 2) {
  if (!name) return { line: null, major: null };
  for (const a of ancestry(name, father, maxDepth)) {
    const hit = MARKER_INDEX.get(normName(a));
    if (hit) return hit;
  }
  return { line: 'その他', major: 'その他' };
}

module.exports = { LINE_MARKERS, normName, buildFatherLookup, ancestry, fatherOf, sireLine };
