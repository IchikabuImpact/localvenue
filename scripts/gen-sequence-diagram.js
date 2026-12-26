#!/usr/bin/env node
/**
 * gen-sequence-diagram.js
 * 予想ロジックのシーケンス図（Mermaid）をソースコードから自動生成して docs/diagrams/prediction-sequence.md に書き出す。
 *
 * Usage:
 *   node scripts/gen-sequence-diagram.js          // 生成して書き出す（npm run docs:diagram）
 *   node scripts/gen-sequence-diagram.js --check  // 書き出さずに、今のファイルが最新かだけ調べる（古ければ exit 1）
 *
 * 解析の中身は scripts/lib/docs/js-sequence.js。DB も実データも使わない。
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { loadModule, SequenceBuilder, createWalker, walkTree } = require('./lib/docs/js-sequence');

const ROOT = path.join(__dirname, '..');
const SCRIPTS_DIR = __dirname;
const PREDICTION_DIR = path.join(SCRIPTS_DIR, 'lib/prediction');
const OUT_FILE = path.join(ROOT, 'docs/diagrams/prediction-sequence.md');

const rel = (from, file) => path.relative(from, file).split(path.sep).join('/');
const scriptLabel = (file) => rel(SCRIPTS_DIR, file);
const predictionLabel = (file) => rel(PREDICTION_DIR, file).replace(/\.js$/, '');

// 会場コード → 会場名（ブラウザと共用の変換表）
function venueName(code) {
  const { VENUES } = require(path.join(ROOT, 'public/js/race-id-converter.js'));
  const v = VENUES[code] || VENUES[Number(code)];
  return v ? v.name : '?';
}

// new ClassName({ prop: new Impl(...) }) から this.prop → Impl の対応を読む
function injectedDependencies(file, className) {
  const mod = loadModule(file);
  const map = new Map();
  walkTree(mod.ast.program, (n) => {
    if (n.type !== 'NewExpression' || n.callee.type !== 'Identifier' || n.callee.name !== className) return undefined;
    const arg = n.arguments[0];
    if (!arg || arg.type !== 'ObjectExpression') return undefined;
    for (const p of arg.properties) {
      if (p.type === 'ObjectProperty' && p.value.type === 'NewExpression' && p.value.callee.type === 'Identifier') {
        map.set(p.key.name, p.value.callee.name);
      }
    }
    return false;
  });
  return map;
}

// (async () => { ... })() の本体
function iifeBody(file) {
  const mod = loadModule(file);
  let body = null;
  walkTree(mod.ast.program, (n) => {
    if (body) return false;
    if (n.type === 'CallExpression' && /FunctionExpression$/.test(n.callee.type)) {
      body = n.callee.body.body;
      return false;
    }
    return undefined;
  });
  if (!body) throw new Error(`${file} に即時実行の関数が見つかりません`);
  return { mod, body };
}

// ─── ① 朝の予想バッチ全体（cron/yosou.sh → daily-yosou-batch.js → 001〜005） ───
function buildBatchDiagram() {
  const seq = new SequenceBuilder();
  const cron = seq.participant('cron/yosou.sh', 'actor');
  const shell = fs.readFileSync(path.join(ROOT, 'cron/yosou.sh'), 'utf8').split('\n');
  const openIfs = [];

  for (const line of shell) {
    const indent = line.match(/^\s*/)[0].length;
    if (/^\s*fi\b/.test(line)) {
      if (openIfs.length && openIfs[openIfs.length - 1] === indent) {
        openIfs.pop();
        seq.close();
      }
      continue;
    }
    const nodeRun = line.match(/^\s*(if !\s+)?node scripts\/(\S+\.js)/);
    if (nodeRun) {
      const script = nodeRun[2];
      const id = seq.participant(script);
      seq.msg(cron, id, `node ${script}`);
      if (script === 'daily-yosou-batch.js') walkBatch(seq, id, cron);
      seq.ret(id, cron, '終了コード');
      if (nodeRun[1]) {
        seq.open('alt', `${path.basename(script)} が失敗したとき`);
        openIfs.push(indent);
      }
      continue;
    }
    const bashRun = line.match(/^\s*bash\s+\S*?(cron\/[\w.-]+\.sh)/);
    if (bashRun) {
      const id = seq.participant(bashRun[1]);
      seq.msg(cron, id, `bash ${bashRun[1]}（git push で公開）`);
    }
  }
  return seq.render();
}

function walkBatch(seq, batchId, cronId) {
  const { mod, body } = iifeBody(path.join(SCRIPTS_DIR, 'daily-yosou-batch.js'));
  const walker = createWalker({
    seq,
    ignoreFns: new Set(['log', 'parseYmdOrToday']),
    loopHelpers: { eachLimit: (args) => `${args[0]} ごと（同時に ${args[1]} 件まで）` },
    fileLabel: scriptLabel,
    callNotes: { '005-predict-race.js': '1レースの予想。中身は ② の図' },
  });
  walker.walkStatements({ mod, self: batchId, caller: cronId, isEntry: true }, body);
}

// ─── ② 1レースの予想（005-predict-race.js → PredictRaceUseCase.execute） ───
function buildPredictDiagram() {
  const seq = new SequenceBuilder();
  const entryFile = path.join(SCRIPTS_DIR, '005-predict-race.js');
  const useCaseFile = path.join(PREDICTION_DIR, 'predict-race-use-case.js');
  const caller = seq.participant('005-predict-race.js');
  const self = seq.participant('PredictRaceUseCase');
  const mod = loadModule(useCaseFile);
  const execute = mod.classes.get('PredictRaceUseCase').methods.get('execute');

  const walker = createWalker({
    seq,
    thisProps: injectedDependencies(entryFile, 'PredictRaceUseCase'),
    ignoreThis: new Set(['logger', 'now']),
    fileLabel: predictionLabel,
    describeDynamic: (pattern, codes) =>
      `${pattern} を読み込む。今あるのは ${codes.map((c) => `${c}=${venueName(c)}`).join('、') || 'なし'}。無い会場は何も足さない`,
    callNotes: { calculatePrediction: '中身は ③ の図' },
  });
  seq.msg(caller, self, 'execute({ raceId, year })');
  walker.walkStatements({ mod, self, caller, isEntry: true }, execute.body.body);
  return seq.render();
}

// ─── ③ スコア計算（scoring.calculatePrediction の中） ───
function buildScoringDiagram() {
  const seq = new SequenceBuilder();
  const caller = seq.participant('PredictRaceUseCase');
  const self = seq.participant('scoring');
  const mod = loadModule(path.join(PREDICTION_DIR, 'scoring.js'));
  const fn = mod.functions.get('calculatePrediction');

  const walker = createWalker({
    seq,
    fileLabel: predictionLabel,
    // 名前の正規化など、図にすると読みにくくなるだけの小さな関数は省く
    ignoreFns: new Set(['norm', 'headN', 'summerConfig']),
  });
  seq.msg(caller, self, 'calculatePrediction({ racingFormRows, satellites, scoringFactors, ... })');
  walker.walkStatements({ mod, self, caller, isEntry: true }, fn.body.body);
  return seq.render();
}

function generate() {
  const block = (s) => ['```mermaid', s, '```'].join('\n');
  return [
    '# 予想ロジックのシーケンス図',
    '',
    '> このファイルは `node scripts/gen-sequence-diagram.js`（`npm run docs:diagram`）でソースコードから自動生成しています。手で編集しないでください。',
    '> 予想のコードを変えたら生成し直してください（`npm test` で古いままだと失敗します）。',
    '',
    'スコアの中身（各ファクターの点数・条件）は [PREDICTION_SCORING.md](../PREDICTION_SCORING.md) を見てください。',
    '',
    '## 図の読み方',
    '',
    '| 記号 | 意味 |',
    '| --- | --- |',
    '| `->>` 実線の矢印 | 呼び出し |',
    '| `-->>` 点線の矢印 | 戻り値（受け取る変数名）・終了・例外 |',
    '| `par` / `and` | 同時に実行（`Promise.all`） |',
    '| `alt` / `else` | 条件分岐（`if`） |',
    '| `opt` | 条件を満たすときだけ・コールバック・`finally` |',
    '| `loop` | 繰り返し（レースごと・馬ごと） |',
    '',
    'ソースに書かれた順に並べています。コードを静的に読んだ結果なので、実行時にしか決まらない分岐（どの馬が加点されるか等）は描いていません。',
    '',
    '## ① 朝の予想バッチ全体',
    '',
    '`cron/yosou.sh` から `daily-yosou-batch.js` を通って、レースごとに出馬表の取り込み（004）と予想（005）を実行するまで。',
    '',
    block(buildBatchDiagram()),
    '',
    '## ② 1レースの予想',
    '',
    '`005-predict-race.js` が `PredictRaceUseCase.execute()` を呼んでから、予想を DB に保存するまで。',
    '',
    block(buildPredictDiagram()),
    '',
    '## ③ スコア計算',
    '',
    '`scoring.js` の `calculatePrediction()` の中。出走馬1頭ずつコアスコアを出し、加点（期間限定・馬別ルール）とサテライトを足して並べ替える。',
    '',
    block(buildScoringDiagram()),
    '',
  ].join('\n');
}

function main() {
  const md = generate();
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : '';
    if (current !== md) {
      console.error(`${rel(ROOT, OUT_FILE)} が古くなっています。node scripts/gen-sequence-diagram.js で生成し直してください`);
      process.exit(1);
    }
    console.log(`${rel(ROOT, OUT_FILE)} は最新です`);
    return;
  }
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, md);
  console.log(`[GEN] ${rel(ROOT, OUT_FILE)}`);
}

if (require.main === module) main();

module.exports = { generate, OUT_FILE };
