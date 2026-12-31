#!/usr/bin/env node
/**
 * mcp-analysis-server.js
 * 回収率ランキングを MCP（Model Context Protocol）のツールとして出す。stdio で動く。DB（analysis_runner）を読む。
 *
 * ツール:
 *   roi_ranking       種牡馬・母父・系統・厩舎・騎手・枠・馬場などの軸で、期間を指定して単勝・複勝回収率のランキングを返す
 *   list_dimensions   roi_ranking で使える軸（列）の一覧
 *
 * 起動（クライアントの設定に書く）:
 *   command: node   args: ["<このリポジトリ>/scripts/mcp-analysis-server.js"]
 *
 * 集計の元は analysis_runner（node scripts/build-analysis-runner.js で作り直す。結果バッチの後に自動で作り直す）。
 * 安全のため、SQL の条件は受け取らない。軸と絞り込みは roi-ranking.js の DIMENSIONS の列に限る。
 * stdout はプロトコル専用。ログは stderr に出す。
 */

'use strict';

const readline = require('readline');
const { fetchRanking, DIMENSIONS, HEAD } = require('./roi-ranking');

const SERVER_INFO = { name: 'localvenue-analysis', version: '1.0.0' };
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';
const SORTS = ['roi', 'exmax', 'place', 'win'];

const TOOLS = [
  {
    name: 'roi_ranking',
    title: '回収率ランキング',
    description:
      '地方競馬（ばんえいを除く）の出走馬を、指定した軸でまとめて単勝回収率・複勝回収率・勝率のランキングを返す。' +
      '回収率は「該当する全頭の単勝（複勝）を100円ずつ買ったときの払戻の合計÷購入額」。' +
      '「最高除く」はいちばん高い単勝1本を除いた回収率で、1本の大穴頼みかどうかを見る目安。' +
      '例: 12月の種牡馬別 → by=["sire"], from="2026-12-01"。大井の不良馬場の父の系統別 → by=["sire_line"], venue="大井", filters={"track_condition":["不良"]}。' +
      '使える軸は list_dimensions で確認できる。',
    inputSchema: {
      type: 'object',
      properties: {
        by: { type: 'array', items: { type: 'string', enum: Object.keys(DIMENSIONS) }, minItems: 1, maxItems: 3, description: '集計の軸（掛け合わせは最大3つ）。例: ["sire"], ["track_condition","sire_line"]' },
        from: { type: 'string', description: '開始日（YYYY-MM-DD か YYYYMMDD）。省略時はデータの最初から' },
        to: { type: 'string', description: '終了日（YYYY-MM-DD か YYYYMMDD）。省略時はデータの最後まで' },
        venue: { type: 'string', description: '会場名（例: 大井、川崎、高知）。省略時は全会場（ばんえいを除く）' },
        filters: {
          type: 'object',
          description: '絞り込み。{ 列名: 値 か 値の配列 }。列は by と同じ一覧から。例: {"track_condition":["重","不良"],"race_class":"C3"}',
          additionalProperties: { anyOf: [{ type: ['string', 'number'] }, { type: 'array', items: { type: ['string', 'number'] } }] },
        },
        min_runs: { type: 'integer', minimum: 1, description: 'この出走数以上の行だけ並べる（既定 30）' },
        top: { type: 'integer', minimum: 1, maximum: 200, description: '上位何件まで（既定 20）' },
        sort: { type: 'string', enum: SORTS, description: 'roi=単勝回収率（既定）、exmax=最高払戻を除いた単勝回収率、place=複勝回収率、win=勝率' },
      },
      required: ['by'],
    },
  },
  {
    name: 'list_dimensions',
    title: 'ランキングの軸の一覧',
    description: 'roi_ranking の by と filters に使える列名と、その意味を返す。',
    inputSchema: { type: 'object', properties: {} },
  },
];

const COLS = ['runs', 'wins', 'win_rate', 'top3_rate', 'win_roi', 'win_roi_ex_max', 'place_roi', 'big_wins', 'max_payout'];

function toOpts(args = {}) {
  const by = Array.isArray(args.by) ? args.by : [args.by].filter(Boolean);
  if (!by.length) throw new Error('by を1つ以上指定してください');
  for (const c of by) if (!Object.prototype.hasOwnProperty.call(DIMENSIONS, c)) throw new Error(`by に使えない列: ${c}（list_dimensions を参照）`);
  if (by.length > 3) throw new Error('by は最大3つまで');
  if (args.sort && !SORTS.includes(args.sort)) throw new Error(`sort は ${SORTS.join('|')}`);
  return {
    by: by.join(','),
    from: args.from,
    to: args.to,
    venue: args.venue || undefined,
    filters: args.filters || {},
    min: args.min_runs ?? 30,
    top: args.top ?? 20,
    sort: args.sort || 'roi',
  };
}

function formatRanking({ by, base, rows }, args) {
  const cond = [
    args.venue ? `会場: ${args.venue}` : '会場: 全会場（ばんえい除く）',
    `期間: ${args.from || '最初'} 〜 ${args.to || '最後'}`,
    args.filters && Object.keys(args.filters).length ? `絞り込み: ${JSON.stringify(args.filters)}` : null,
    `出走 ${args.min_runs ?? 30} 以上`,
  ].filter(Boolean).join(' / ');
  const head = ['順位', ...by.map((c) => DIMENSIONS[c] || c), ...COLS.map((c) => HEAD[c])];
  const lines = [
    cond,
    `対象 ${base.runs} 頭（全体の単回収 ${base.win_roi}% / 複回収 ${base.place_roi}%）`,
    '',
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r, i) => `| ${[i + 1, ...by.map((c) => r[c]), ...COLS.map((c) => r[c])].join(' | ')} |`),
  ];
  if (!rows.length) lines.push('（条件に合う行がありません。min_runs を下げるか期間を広げてください）');
  return lines.join('\n');
}

/**
 * 1つの JSON-RPC メッセージを処理し、返すべき応答（無ければ null）を返す。getConn は DB 接続を返す関数。
 */
async function handleMessage(msg, { getConn }) {
  const isRequest = msg && Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== null;
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  const toolError = (text) => reply({ content: [{ type: 'text', text: `エラー: ${text}` }], isError: true });

  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return isRequest ? fail(-32600, 'Invalid Request') : null;
  }
  if (!isRequest) return null;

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
      const args = msg.params?.arguments || {};
      if (name === 'list_dimensions') {
        const text = Object.entries(DIMENSIONS).map(([k, v]) => `${k}: ${v}`).join('\n');
        return reply({ content: [{ type: 'text', text }], structuredContent: { dimensions: DIMENSIONS }, isError: false });
      }
      if (name !== 'roi_ranking') return fail(-32602, `Unknown tool: ${name}`);
      let opts;
      try {
        opts = toOpts(args);
      } catch (e) {
        return toolError(e.message);
      }
      try {
        const result = await fetchRanking(await getConn(), opts);
        return reply({
          content: [{ type: 'text', text: formatRanking(result, args) }],
          structuredContent: { base: result.base, rows: result.rows },
          isError: false,
        });
      } catch (e) {
        return toolError(e.message);
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

function main() {
  const mysql = require('mysql2/promise');
  const config = require('../config/config');
  let pool = null;
  const getConn = async () => {
    if (!pool) pool = mysql.createPool({ ...config.mysql, connectionLimit: 2 });
    return pool;
  };
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  let pending = Promise.resolve();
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
    // 届いた順に返す
    pending = pending.then(async () => {
      for (const m of messages) {
        try {
          const out = await handleMessage(m, { getConn });
          if (out) send(out);
        } catch (e) {
          process.stderr.write(`[mcp] ${e.stack || e}\n`);
          if (m && m.id != null) send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: 'Internal error' } });
        }
      }
    });
  });
  rl.on('close', () => {
    pending.finally(async () => {
      if (pool) await pool.end().catch(() => {});
      process.exit(0);
    });
  });
  process.stderr.write(`[mcp] ${SERVER_INFO.name} ready\n`);
}

if (require.main === module) main();

module.exports = { handleMessage, TOOLS, toOpts, formatRanking };
