/**
 * @file  scripts/lib/jbis-throttle.js
 * @role  JBIS へのHTTPリクエストをキュー的に制御するスロットルモジュール
 *
 * 設計:
 *   - 状態管理: STATE_FILE（logs/jbis-throttle.json、再起動しても消えない）
 *   - リクエスト履歴: MySQL external_request_log テーブル（監査ログ）
 *   - レート制限: JBIS の robots.txt（Crawl-delay: 600）に合わせ、前のリクエストの応答が返ってから
 *     MIN_INTERVAL_MS(10分) + ランダムジッター(0〜100秒) 空ける → 1時間に最大6回、1日に最大約140回
 *     エラー時のやり直しも fetchHtml がこの待ちを通すので、やり直しで詰まることもない
 *   - 複数のバッチが同時に動いても、LOCK_FILE で順番を1つずつ取るので、同時に送ることはない
 *   - ブロック対策: 403 / 429 / 503 や確認ページが返ったら markBlocked() で
 *     COOLDOWN_FILE（logs/jbis-cooldown.json、再起動しても消えない）に「いつまで休むか」を書く。
 *     休み中は waitForRateLimit() が JbisCooldownError を投げ、JBIS を使う全バッチがアクセスしない。
 *
 * 使い方:
 *   const { waitForRateLimit, logRequest } = require('./lib/jbis-throttle');
 *
 *   await waitForRateLimit();           // リクエスト前に必ず呼ぶ
 *   const html = await fetchHtml(url);  // 実際のHTTPリクエスト
 *   await logRequest(url);              // リクエスト記録（失敗でも呼ぶ）
 *
 * @copyright © 2026 IchikabuImpact
 */

'use strict';

const fs     = require('fs');
const path   = require('path');
const mysql  = require('mysql2/promise');

// -------- 定数 --------
const SERVICE        = 'jbis';
const MIN_INTERVAL_MS = 600000;  // 最低間隔: 10分（robots.txt の Crawl-delay: 600）
const JITTER_MAX_MS   = 100000;  // ランダム上乗せ: 0〜100秒（間隔をそろえない）
const LOGS_DIR        = path.resolve(__dirname, '../../logs');
const STATE_FILE      = process.env.JBIS_THROTTLE_STATE_FILE || path.join(LOGS_DIR, 'jbis-throttle.json');
const LOCK_FILE       = `${STATE_FILE}.lock`;
const LOCK_STALE_MS   = 120000;  // 2分より古いロックは、落ちたプロセスの残りとみなして消す
const COOLDOWN_FILE   = process.env.JBIS_COOLDOWN_FILE || path.join(LOGS_DIR, 'jbis-cooldown.json');
const COOLDOWN_HOURS  = 24;  // ブロックされたら丸1日アクセスしない

class JbisCooldownError extends Error {
  constructor(cooldown) {
    super(`JBIS は ${cooldown.until} まで休み中（理由: ${cooldown.reason}）。早めたいときは ${COOLDOWN_FILE} を消す`);
    this.name = 'JbisCooldownError';
    this.code = 'JBIS_COOLDOWN';
  }
}

// -------- ブロック時の休み --------
function readCooldown(now = Date.now()) {
  try {
    const c = JSON.parse(fs.readFileSync(COOLDOWN_FILE, 'utf8'));
    if (c && Date.parse(c.until) > now) return c;
  } catch { /* ファイルが無い・壊れている → 休みなし */ }
  return null;
}

/**
 * ブロックされたしるしを受けたときに呼ぶ。hours 時間、JBIS へのアクセスを全バッチで止める。
 */
function markBlocked(reason, hours = COOLDOWN_HOURS) {
  const until = new Date(Date.now() + hours * 3600000).toISOString();
  try {
    fs.mkdirSync(path.dirname(COOLDOWN_FILE), { recursive: true });
    fs.writeFileSync(COOLDOWN_FILE, JSON.stringify({ until, reason, at: new Date().toISOString() }), 'utf8');
  } catch (e) {
    console.warn(`[throttle] 休みファイル書き込み失敗: ${e.message}`);
  }
  console.error(`[throttle] JBIS からブロックのしるし（${reason}）。${until} まで JBIS へのアクセスを止めます`);
}

// -------- 状態ファイル読み書き --------
function readState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    }
  } catch { /* ファイルが壊れていたら無視して初期値を使う */ }
  return { lastRequestAt: 0, totalCount: 0 };
}

function writeState(state) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state), 'utf8');
  } catch (e) {
    console.warn(`[throttle] 状態ファイル書き込み失敗（無視）: ${e.message}`);
  }
}

// -------- 順番取り（プロセス間） --------
function tryLock() {
  try {
    fs.mkdirSync(path.dirname(LOCK_FILE), { recursive: true });
    fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: 'wx' });
    return true;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    try {
      if (Date.now() - fs.statSync(LOCK_FILE).mtimeMs > LOCK_STALE_MS) fs.rmSync(LOCK_FILE, { force: true });
    } catch { /* 他のプロセスが先に消した */ }
    return false;
  }
}

function unlock() {
  try { fs.rmSync(LOCK_FILE, { force: true }); } catch { /* ignore */ }
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// -------- コアロジック --------
/**
 * レート制限を適用して待機する。リクエスト直前に await waitForRateLimit() を呼ぶこと。
 * 待ち終わったら、ほかのバッチに先を越されていないかを順番取りの中で確かめてから返る。
 * options はテスト用（時計・待ち・乱数の差し替え）。
 */
async function waitForRateLimit({ now = Date.now, sleep = defaultSleep, random = Math.random } = {}) {
  const jitter = Math.floor(random() * JITTER_MAX_MS);
  let logged = false;
  for (;;) {
    const cooldown = readCooldown(now());
    if (cooldown) throw new JbisCooldownError(cooldown);
    const elapsed = now() - (readState().lastRequestAt || 0);
    const wait = MIN_INTERVAL_MS + jitter - elapsed;
    if (wait > 0) {
      if (!logged) {
        console.log(`[throttle] JBIS 待ち ${Math.round(wait / 1000)}秒（前回の応答から ${Math.round(elapsed / 1000)}秒, jitter=${Math.round(jitter / 1000)}秒）`);
        logged = true;
      }
      await sleep(wait);
      continue;
    }
    if (!tryLock()) {
      await sleep(1000);
      continue;
    }
    try {
      const state = readState();
      // 待っている間にほかのバッチが送っていたら、もう一度待つ
      if (now() - (state.lastRequestAt || 0) < MIN_INTERVAL_MS) continue;
      writeState({ lastRequestAt: now(), totalCount: (state.totalCount || 0) + 1 });
      return;
    } finally {
      unlock();
    }
  }
}

/**
 * 応答が返ったとき（失敗でも）に呼ぶ。次の待ちを応答の時刻から数えるため。
 */
function markDone() {
  const state = readState();
  writeState({ ...state, lastRequestAt: Date.now() });
}

/**
 * リクエスト実行後に MySQL へ履歴を記録する。
 * @param {string} url  リクエストした URL
 * @param {boolean} success  成功フラグ（デフォルト true）
 */
async function logRequest(url, success = true) {
  let conn;
  try {
    const config = require('../../config/config.js');
    conn = await mysql.createConnection({
      host:     config.mysql.host     || 'localhost',
      user:     config.mysql.user,
      password: config.mysql.password,
      port:     config.mysql.port     || 3306,
      database: config.mysql.database,
      charset:  'utf8mb4',
    });
    await conn.execute(
      `INSERT INTO external_request_log (service, url, success) VALUES (?, ?, ?)`,
      [SERVICE, url, success ? 1 : 0]
    );
  } catch (e) {
    // ログ記録失敗はバッチ全体を止めない（警告のみ）
    console.warn(`[throttle] ログDB記録失敗（無視）: ${e.message}`);
  } finally {
    if (conn) { try { await conn.end(); } catch { /* ignore */ } }
  }
}

/**
 * 状態ファイルの内容をデバッグ表示する（任意）。
 */
function showState() {
  const s = readState();
  console.log(
    `[throttle] 状態: lastRequestAt=${new Date(s.lastRequestAt).toISOString()} ` +
    `totalCount=${s.totalCount}`
  );
}

module.exports = {
  waitForRateLimit, markDone, logRequest, showState, markBlocked, readCooldown, JbisCooldownError,
  MIN_INTERVAL_MS, JITTER_MAX_MS, COOLDOWN_FILE, STATE_FILE,
};
