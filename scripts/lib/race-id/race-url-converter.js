'use strict';

/**
 * レースID・URL の相互変換（Node 側の入口）。
 * 本体はブラウザと共用の public/js/race-id-converter.js。出馬表API の /convert と MCP サーバーが使う。
 */

const path = require('path');

const converter = require(path.join(__dirname, '../../../public/js/race-id-converter.js'));

/**
 * 当サイトのトップURL。config/api.config.js → config/config.js の siteUrl の順に探し、無ければ null。
 */
function loadSiteUrl() {
  for (const file of ['../../../config/api.config.js', '../../../config/config.js']) {
    try {
      const cfg = require(path.join(__dirname, file));
      if (cfg && cfg.siteUrl) return String(cfg.siteUrl);
    } catch { /* 無ければ次へ */ }
  }
  return null;
}

/**
 * convert() の成功結果を、人が読む複数行のテキストにする（API・変換専用サーバー共用）。
 */
function formatConvertText(r) {
  return [
    `${r.date} ${r.venue} ${r.race_no}R`,
    `レースID: ${r.race_id}`,
    `楽天 RACEID: ${r.rakuten_race_id}`,
    `けんちゃん馬券☆WEB: ${r.urls.kenchanbaken}`,
    `楽天 出馬表: ${r.urls.rakuten_race_card}`,
    `楽天 結果: ${r.urls.rakuten_result}`,
    `地方競馬情報サイト 出馬表: ${r.urls.keiba_go_jp_race_card}`,
  ].join('\n') + '\n';
}

module.exports = { ...converter, loadSiteUrl, formatConvertText };
