'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 本番の logs/jbis-cooldown.json を書かないように、休みファイルを一時フォルダへ向ける
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jbis-cooldown-'));
process.env.JBIS_COOLDOWN_FILE = path.join(tmp, 'cooldown.json');

const throttle = require('../../../scripts/lib/jbis-throttle');
const { fetchHtml } = require('../../../scripts/lib/ranking/jbis-ranking');
const { looksLikeSearchResult, isBlockError } = require('../../../scripts/fetch-horse-master');

// テストでは待たない（休みの記録 markBlocked だけ本物を使う）
const calls = { wait: 0, done: 0 };
const limiter = { ...throttle, waitForRateLimit: async () => { calls.wait += 1; }, markDone: () => { calls.done += 1; } };

test.afterEach(() => fs.rmSync(process.env.JBIS_COOLDOWN_FILE, { force: true }));

test('markBlocked のあとは waitForRateLimit が休み中エラーを投げる', async () => {
  assert.equal(throttle.readCooldown(), null);
  throttle.markBlocked('HTTP 403', 1);
  assert.equal(throttle.readCooldown().reason, 'HTTP 403');
  await assert.rejects(throttle.waitForRateLimit(), (e) => e.code === 'JBIS_COOLDOWN' && isBlockError(e));
});

test('休みの期限が過ぎていれば休みなし', () => {
  fs.writeFileSync(process.env.JBIS_COOLDOWN_FILE, JSON.stringify({ until: '2000-01-01T00:00:00Z', reason: 'old' }));
  assert.equal(throttle.readCooldown(), null);
});

test('fetchHtml: 403 はやり直さずに止め、休みを入れる', async () => {
  let calls = 0;
  const axiosClient = { get: async () => { calls += 1; const e = new Error('Forbidden'); e.response = { status: 403 }; throw e; } };
  await assert.rejects(fetchHtml('https://example.invalid/', { axiosClient, retryDelayMs: 0, limiter }), (e) => e.blocked === true);
  assert.equal(calls, 1);
  assert.equal(throttle.readCooldown().reason, 'HTTP 403');
});

test('fetchHtml: タイムアウトなどはやり直すが、やり直しも間隔の制御を通る', async () => {
  let gets = 0;
  const axiosClient = { get: async () => { gets += 1; const e = new Error('timeout'); e.code = 'ECONNABORTED'; throw e; } };
  calls.wait = 0;
  calls.done = 0;
  await assert.rejects(fetchHtml('https://example.invalid/', { axiosClient, retryDelayMs: 0, retryMax: 3, limiter }));
  assert.equal(gets, 3);
  assert.equal(calls.wait, 2);  // 2回目・3回目の前に待つ
  assert.equal(calls.done, 3);  // 応答（失敗）のたびに時刻を残す
  assert.equal(throttle.readCooldown(), null);
});

test('looksLikeSearchResult: 検索結果ページと確認ページを見分ける', () => {
  assert.equal(looksLikeSearchResult('<title>検索結果｜馬情報｜JBISサーチ（JBIS-Search）</title>'), true);
  assert.equal(looksLikeSearchResult('<title>Just a moment...</title>'), false);
  assert.equal(looksLikeSearchResult(undefined), false);
});
