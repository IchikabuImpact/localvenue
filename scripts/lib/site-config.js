'use strict';

// サイト名を変更する場合はここだけを書き換える
const SITE_BRAND = 'けんちゃん馬券156'; // 楽天競馬のペンネームと同じ
const SITE_AREA = '（地方競馬）';
const SITE_NAME = `${SITE_BRAND}${SITE_AREA}`;
const SITE_SUBTITLE = '恥ずかしい馬券 - 矛盾にあふれる人間の発想とロジカルなAIがぶつかり合ったものです';
const SITE_COPYRIGHT_YEAR = 2026;
// トップページの meta description（検索結果の説明文）
const SITE_DESCRIPTION = '楽天競馬の予想家「けんちゃん馬券156」の地方競馬（NAR）予想サイト。騎手・調教師・血統のデータとAIで全レースの本命◎を出し、的中と回収率を毎日公開しています。';

module.exports = { SITE_BRAND, SITE_AREA, SITE_NAME, SITE_SUBTITLE, SITE_COPYRIGHT_YEAR, SITE_DESCRIPTION };
