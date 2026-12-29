'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 本番の logs/ を触らないように、状態・休みのファイルを一時フォルダへ向ける
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jbis-throttle-'));
process.env.JBIS_THROTTLE_STATE_FILE = path.join(tmp, 'state.json');
process.env.JBIS_COOLDOWN_FILE = path.join(tmp, 'cooldown.json');

const throttle = require('../../../scripts/lib/jbis-throttle');
const { previousYmd } = require('../../../scripts/fetch-horse-master');

// 待ちを実際には寝ず、時計を進めるだけにする
function fakeClock(start) {
  const c = { t: start, slept: [] };
  c.now = () => c.t;
  c.sleep = async (ms) => { c.slept.push(ms); c.t += ms; };
  return c;
}

test.beforeEach(() => fs.rmSync(process.env.JBIS_THROTTLE_STATE_FILE, { force: true }));

test('robots.txt の Crawl-delay: 600 に合わせ、間隔は10分以上・ゆらぎ100秒以内', () => {
  assert.equal(throttle.MIN_INTERVAL_MS, 600000);
  assert.equal(throttle.JITTER_MAX_MS, 100000);
});

test('前回の応答から10分たっていなければ、10分＋ゆらぎまで待つ', async () => {
  const c = fakeClock(1_000_000_000);
  fs.writeFileSync(process.env.JBIS_THROTTLE_STATE_FILE, JSON.stringify({ lastRequestAt: c.t - 60000 }));
  await throttle.waitForRateLimit({ now: c.now, sleep: c.sleep, random: () => 0.5 });
  assert.equal(c.t - (1_000_000_000 - 60000), 600000 + 50000);
  assert.equal(JSON.parse(fs.readFileSync(process.env.JBIS_THROTTLE_STATE_FILE, 'utf8')).lastRequestAt, c.t);
});

test('待っている間にほかのバッチが送ったら、もう一度10分待つ', async () => {
  const c = fakeClock(2_000_000_000);
  fs.writeFileSync(process.env.JBIS_THROTTLE_STATE_FILE, JSON.stringify({ lastRequestAt: c.t }));
  let first = true;
  const sleep = async (ms) => {
    c.t += ms;
    if (first) {
      // 1回目の待ちが終わる直前に、別のバッチが送った
      first = false;
      fs.writeFileSync(process.env.JBIS_THROTTLE_STATE_FILE, JSON.stringify({ lastRequestAt: c.t - 1000 }));
    }
  };
  const start = c.t;
  await throttle.waitForRateLimit({ now: c.now, sleep, random: () => 0 });
  assert.ok(c.t - start >= 600000 * 2 - 1000);
});

test('前日の日付', () => {
  assert.equal(previousYmd('20261229'), '20261228');
  assert.equal(previousYmd('20260101'), '20251231');
});

test('daysBefore は月・年をまたいでさかのぼる', () => {
  const { daysBefore } = require('../../../scripts/fetch-horse-master');
  assert.equal(daysBefore('20261230', 7), '20261223');
  assert.equal(daysBefore('20260103', 7), '20251227');
});

test('おまかせは 勝ち馬(当日) → 勝ち馬(直近7日) → 前走勝ち → 出走馬 → その他 の順', () => {
  const { autoSteps, targetFilter } = require('../../../scripts/fetch-horse-master');
  const steps = autoSteps('20261230');
  assert.deepEqual(steps.map((s) => s.mode), ['winners', 'winners', 'entries_won_last', 'entries', 'all']);
  assert.deepEqual(targetFilter('winners', steps[1].date, steps[1].fromDate).params, ['202612230000', '202612299999']);
  assert.throws(() => targetFilter('winners', '20261229', '2026122'), /YYYYMMDD/);
});
