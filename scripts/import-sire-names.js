#!/usr/bin/env node
/**
 * import-sire-names.js
 * CSV に並んだ種牡馬名（例: JBIS のファーストシーズンサイアーランキングの CSV）を、sire_master に登録する。
 * CSV には JBIS の馬IDが無いので、名前から ID を引く:
 *   1. sire_master の sire_name / form_name に同じ名前があれば、もう登録済み
 *   2. sire_ranking / juvenile_sire_ranking に同名が1頭だけいればその sire_id
 *   3. それでもなければ JBIS の馬名検索（完全一致・「種」タグのある行）
 * 名前・生年月日・父・母・AEI は登録しない。あとで fetch-sire-details.js が jbis_id から埋める。
 *
 * Usage:
 *   node scripts/import-sire-names.js <csv> [--column=種牡馬名] [--dry-run]
 *
 * CSV の文字コードは UTF-8 / CP932（Shift_JIS）のどちらでもよい。
 */

'use strict';

const fs = require('fs');
const iconv = require('iconv-lite');
const mysql = require('mysql2/promise');
const { getOpt } = require('./lib/shared/cli-utils');
const { splitCsvLine } = require('./lib/ranking/jbis-ranking');
const {
  buildHorseSearchUrl,
  isSameSireName,
  parseHorseSearchResult,
  pickSireFromSearch,
  sireBaseName,
  toJbisId,
} = require('./lib/ranking/sire-aei');
const { createJbisFetcher } = require('./lib/ranking/sire-details');

function decodeCsv(buf) {
  const utf8 = buf.toString('utf8');
  return utf8.includes('�') ? iconv.decode(buf, 'CP932') : utf8;
}

/**
 * CSV の指定した列の名前を、重複を除いて順に返す。
 */
function readSireNames(text, column) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const header = splitCsvLine(lines[0]).map((h) => h.trim());
  const idx = header.indexOf(column);
  if (idx < 0) throw new Error(`列「${column}」がありません。見出し: ${header.join(', ')}`);
  const names = lines.slice(1).map((l) => (splitCsvLine(l)[idx] || '').trim()).filter(Boolean);
  return [...new Set(names)];
}

async function findRegistered(conn, name) {
  const [rows] = await conn.query('SELECT * FROM sire_master WHERE sire_name = ? OR form_name = ?', [name, name]);
  return rows[0] || null;
}

async function findInRankings(conn, name) {
  const [rows] = await conn.query(
    `SELECT DISTINCT sire_id, sire_name FROM (
       SELECT sire_id, sire_name FROM sire_ranking
       UNION ALL
       SELECT sire_id, sire_name FROM juvenile_sire_ranking
     ) AS r WHERE sire_name LIKE ?`,
    [`${sireBaseName(name).replace(/[%_]/g, '\\$&').slice(0, 8)}%`]
  );
  const hits = rows.filter((r) => isSameSireName(r.sire_name, name));
  const ids = [...new Set(hits.map((r) => toJbisId(r.sire_id)))];
  return ids.length === 1 ? { jbisId: ids[0], name: hits[0].sire_name, method: 'ranking' } : null;
}

async function main() {
  const file = process.argv[2];
  if (!file || file.startsWith('--')) {
    console.error('Usage: node scripts/import-sire-names.js <csv> [--column=種牡馬名] [--dry-run]');
    process.exit(1);
  }
  const column = getOpt('column', '種牡馬名');
  const dryRun = process.argv.includes('--dry-run');
  const names = readSireNames(decodeCsv(fs.readFileSync(file)), column);
  console.log(`[INFO] ${file} の「${column}」列から ${names.length} 頭`);

  const config = require('../config/config.js');
  const conn = await mysql.createConnection({ ...config.mysql, charset: 'utf8mb4' });
  const jbis = createJbisFetcher();
  const stats = { already: 0, added: 0, missing: [], errors: 0 };

  try {
    for (const name of names) {
      try {
        const registered = await findRegistered(conn, name);
        if (registered) {
          stats.already += 1;
          continue;
        }
        let sire = await findInRankings(conn, name);
        if (!sire) {
          const hit = pickSireFromSearch(parseHorseSearchResult(await jbis.fetchJbis(buildHorseSearchUrl(sireBaseName(name)))), name);
          if (hit) sire = { jbisId: hit.jbisId, name: hit.name, method: 'search' };
        }
        if (!sire) {
          stats.missing.push(name);
          console.log(`[MISS] ${name} JBISで見つからない`);
          continue;
        }
        if (dryRun) {
          console.log(`[DRY] ${name} → ${sire.jbisId} ${sire.name} (${sire.method})`);
          continue;
        }
        const [res] = await conn.execute(
          'INSERT IGNORE INTO sire_master (jbis_id, sire_name, match_method) VALUES (?, ?, ?)',
          [sire.jbisId, sire.name, sire.method]
        );
        if (res.affectedRows) {
          stats.added += 1;
          console.log(`[ADD] ${name} → ${sire.jbisId} (${sire.method})`);
        } else {
          stats.already += 1;
        }
      } catch (e) {
        stats.errors += 1;
        console.error(`[ERROR] ${name}: ${e.message || e}`);
      }
    }
  } finally {
    await conn.end();
  }

  console.log(`[DONE] 登録済み ${stats.already} / 追加 ${stats.added} / 見つからない ${stats.missing.length} / エラー ${stats.errors} / JBISアクセス ${jbis.count}`);
  if (stats.missing.length) console.log(`[DONE] 見つからない: ${stats.missing.join(', ')}`);
  if (stats.added) console.log('[NEXT] 生年月日・父・母・AEI は node scripts/fetch-sire-details.js で埋まります');
}

if (require.main === module) {
  main().catch((e) => {
    console.error('[FATAL]', e.message || e);
    process.exit(1);
  });
}

module.exports = { decodeCsv, readSireNames };
