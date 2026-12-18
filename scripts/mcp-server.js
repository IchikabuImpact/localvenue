#!/usr/bin/env node
/**
 * mcp-server.js
 * レースID・URL の変換を MCP（Model Context Protocol）のツールとして出す。stdio で動く。
 * LM Studio や Claude Code などの MCP クライアントから起動して使う。DB は使わない。
 *
 * ツール:
 *   convert_race_id  当サイトのレースID（12桁）/ 楽天の RACEID（18桁）/ 各サイトのURL のどれか1つから、
 *                    レース（日付・会場・R）と各サイトのURLを返す
 *
 * 起動（クライアントの設定に書く）:
 *   command: node   args: ["<このリポジトリ>/scripts/mcp-server.js"]
 *
 * 外部ライブラリは使わず、MCP の stdio（1行1メッセージの JSON-RPC 2.0）を直接話す。
 * stdout はプロトコル専用。ログは stderr に出す。
 */

'use strict';

const readline = require('readline');
const { convert, loadSiteUrl } = require('./lib/race-id/race-url-converter');

const SERVER_INFO = { name: 'localvenue-race-id', version: '1.0.0' };
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

const TOOLS = [
  {
    name: 'convert_race_id',
    title: 'レースID・URL変換',
    description:
      '地方競馬のレースを指す値を1つ受け取り、日付・会場・レース番号と、けんちゃん馬券☆WEB・楽天競馬（出馬表/結果）・' +
      '地方競馬情報サイト（出馬表）のURLを返す。受け付ける値: 当サイトのレースID 12桁（YYYYMMDD+R2桁+会場2桁）、' +
      '楽天競馬の RACEID 18桁、またはそれらのサイトのURL。',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: '例: 202612181121 / https://keiba.rakuten.co.jp/race_card/list/RACEID/202612182135100507/' },
      },
      required: ['input'],
    },
  },
];

function formatResult(r) {
  return [
    `${r.date} ${r.venue} ${r.race_no}R`,
    `レースID: ${r.race_id}`,
    `楽天 RACEID: ${r.rakuten_race_id}`,
    `けんちゃん馬券☆WEB: ${r.urls.kenchanbaken}`,
    `楽天 出馬表: ${r.urls.rakuten_race_card}`,
    `楽天 結果: ${r.urls.rakuten_result}`,
    `地方競馬情報サイト 出馬表: ${r.urls.keiba_go_jp_race_card}`,
  ].join('\n');
}

/**
 * 1つの JSON-RPC メッセージを処理し、返すべき応答（無ければ null）を返す。
 */
function handleMessage(msg, { siteUrl = null } = {}) {
  const isRequest = msg && Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== null;
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });

  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return isRequest ? fail(-32600, 'Invalid Request') : null;
  }
  if (!isRequest) return null; // notifications/initialized など、通知には返事をしない

  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: msg.params?.protocolVersion || DEFAULT_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = msg.params?.name;
      if (name !== 'convert_race_id') return fail(-32602, `Unknown tool: ${name}`);
      const r = convert(String(msg.params?.arguments?.input ?? ''), siteUrl);
      if (!r.ok) return reply({ content: [{ type: 'text', text: `エラー: ${r.error}` }], isError: true });
      return reply({ content: [{ type: 'text', text: formatResult(r) }], structuredContent: r, isError: false });
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

function main() {
  const siteUrl = loadSiteUrl();
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    const messages = Array.isArray(msg) ? msg : [msg];
    for (const m of messages) {
      try {
        const out = handleMessage(m, { siteUrl });
        if (out) send(out);
      } catch (e) {
        process.stderr.write(`[mcp] ${e.stack || e}\n`);
        if (m && m.id != null) send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: 'Internal error' } });
      }
    }
  });
  rl.on('close', () => process.exit(0));
  process.stderr.write(`[mcp] ${SERVER_INFO.name} ready (siteUrl=${siteUrl ? 'set' : 'none'})\n`);
}

if (require.main === module) main();

module.exports = { handleMessage, TOOLS };
