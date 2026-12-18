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

module.exports = { ...converter, loadSiteUrl };
