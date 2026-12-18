#!/usr/bin/env node
/**
 * convert-server.js
 * レースID・URL 変換だけを返す小さなHTTPサーバー。公開サーバー（VPS）で動かす用。
 *
 * - DB を使わない。npm install も不要（Node 本体だけで動く）。
 * - 既定では 127.0.0.1 だけで待ち受ける。外からは nginx などの中継経由で呼ぶ。
 *
 * Usage:
 *   node scripts/convert-server.js
 *   curl "http://127.0.0.1:8133/convert?q=202612181121&format=text"
 *
 * 環境変数:
 *   CONVERT_HOST  待ち受けアドレス（既定 127.0.0.1）
 *   CONVERT_PORT  ポート（既定 8133）
 *   SITE_URL      当サイトのトップURL。無ければ config/api.config.js → config/config.js の siteUrl
 *   CONVERT_RATE_PER_MIN  1つのIPから1分間に受け付ける回数（既定 60。0 で無制限）
 *   CONVERT_TRUST_PROXY   1 にすると、127.0.0.1 から来た要求は X-Forwarded-For の最後の値を相手のIPとみなす
 *
 * @copyright © 2026 IchikabuImpact
 * @license Commercial use prohibited without permission.
 */

'use strict';

const http = require('node:http');
const { convert, loadSiteUrl, formatConvertText } = require('./lib/race-id/race-url-converter');

const MAX_QUERY_LENGTH = 2000;

const USAGE = [
  'レースID・URL の変換:',
  '  GET /convert?q=<入力>[&format=text]',
  '  q には 当サイトのレースID（12桁）/ 楽天の RACEID（18桁）/ 当サイト・楽天・keiba.go.jp のURL のどれかを入れる',
  '  URL を渡すときは curl --get --data-urlencode "q=<URL>" を使う',
].join('\n');

function send(res, status, contentType, body) {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'Content-Type': `${contentType}; charset=utf-8`,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buf);
}

const sendJson = (res, status, obj) => send(res, status, 'application/json', JSON.stringify(obj, null, 2) + '\n');
const sendText = (res, status, text) => send(res, status, 'text/plain', text);

/**
 * 1分ごとに区切って、IPごとの回数を数える簡単な制限。
 */
function createRateLimiter(perMinute, now = () => Date.now()) {
  let windowStart = 0;
  let counts = new Map();
  return (ip) => {
    if (!perMinute) return true;
    const t = now();
    if (t - windowStart >= 60_000) {
      windowStart = t;
      counts = new Map();
    }
    const n = (counts.get(ip) || 0) + 1;
    counts.set(ip, n);
    return n <= perMinute;
  };
}

function clientIp(req, trustProxy) {
  const remote = req.socket.remoteAddress || '';
  const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (trustProxy && isLoopback) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((v) => v.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
  }
  return remote;
}

/**
 * リクエストを処理する関数を作る。/convert と /api/convert のどちらでも受ける（中継の設定を単純にするため）。
 */
function createConvertHandler({ siteUrl = null, logger = console, ratePerMinute = 0, trustProxy = false, now } = {}) {
  const allow = createRateLimiter(ratePerMinute, now);
  return (req, res) => {
    try {
      if (!allow(clientIp(req, trustProxy))) {
        res.setHeader('Retry-After', '60');
        return sendJson(res, 429, { ok: false, error: '回数が多すぎます。1分ほど待ってください' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return sendJson(res, 405, { ok: false, error: 'GET だけを受け付けます' });
      }
      if ((req.url || '').length > MAX_QUERY_LENGTH) {
        return sendJson(res, 414, { ok: false, error: '入力が長すぎます' });
      }
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname.replace(/\/+$/, '') || '/';
      const asText = (url.searchParams.get('format') || '').toLowerCase() === 'text';

      if (pathname === '/healthz' || pathname === '/api/healthz') return sendText(res, 200, 'ok\n');

      if (pathname === '/' || pathname === '/api') {
        return asText ? sendText(res, 200, USAGE + '\n') : sendJson(res, 200, { ok: true, usage: USAGE });
      }

      if (pathname !== '/convert' && pathname !== '/api/convert') {
        return sendJson(res, 404, { ok: false, error: '見つかりません', usage: USAGE });
      }

      const r = convert(String(url.searchParams.get('q') || ''), siteUrl);
      if (!r.ok) {
        return asText
          ? sendText(res, 400, `エラー: ${r.error}\n\n${USAGE}\n`)
          : sendJson(res, 400, { ...r, usage: USAGE });
      }
      return asText ? sendText(res, 200, formatConvertText(r)) : sendJson(res, 200, r);
    } catch (e) {
      logger.error('[convert-server] failed:', e);
      return sendJson(res, 500, { ok: false, error: 'サーバーで問題が起きました' });
    }
  };
}

function main() {
  const host = process.env.CONVERT_HOST || '127.0.0.1';
  const port = Number(process.env.CONVERT_PORT) || 8133;
  const siteUrl = process.env.SITE_URL || loadSiteUrl();
  const rate = process.env.CONVERT_RATE_PER_MIN;
  const ratePerMinute = rate === undefined || rate === '' ? 60 : Math.max(0, Number(rate) || 0);
  const trustProxy = process.env.CONVERT_TRUST_PROXY === '1';
  const server = http.createServer(createConvertHandler({ siteUrl, ratePerMinute, trustProxy }));
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  server.listen(port, host, () => {
    console.log(`[convert-server] listening on http://${host}:${port} (siteUrl: ${siteUrl || 'なし'})`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (require.main === module) main();

module.exports = { createConvertHandler };
