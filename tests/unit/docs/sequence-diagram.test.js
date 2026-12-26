const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadModule, SequenceBuilder, createWalker } = require('../../../scripts/lib/docs/js-sequence');
const { generate, OUT_FILE } = require('../../../scripts/gen-sequence-diagram');

test('docs/diagrams/prediction-sequence.md が最新（古ければ npm run docs:diagram で生成し直す）', () => {
  const current = fs.readFileSync(OUT_FILE, 'utf8');
  assert.equal(current, generate(), 'シーケンス図が古くなっています。npm run docs:diagram を実行してください');
});

test('生成した図に予想の主な流れが入っている', () => {
  const md = generate();
  assert.equal((md.match(/```mermaid/g) || []).length, 3);
  assert.match(md, /PredictRaceUseCase->>MySqlPredictionRepository: findRaceInfo\(raceId\)/);
  assert.match(md, /par 同時に実行（Promise\.all）/);
  assert.match(md, /loop racingFormRows の要素ごとにコールバック/);
  assert.match(md, /31=高知、32=佐賀/);
  assert.match(md, /PredictRaceUseCase->>scoring: calculatePrediction/);
});

test('エンジン: 注入した依存・Promise.all・if・コールバックのループを図にする', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seq-'));
  fs.writeFileSync(path.join(dir, 'helper.js'), [
    'function eachHorse(rows, fetch) { return Promise.all(rows.map(r => fetch(r.name))); }',
    'module.exports = { eachHorse };',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'use-case.js'), [
    "const { eachHorse } = require('./helper');",
    'class UseCase {',
    '  async run(id) {',
    '    const [a, b] = await Promise.all([this.repo.findA(id), this.repo.findB(id)]);',
    "    if (!a) throw new Error('none');",
    '    const results = await eachHorse(a, (name) => this.repo.findByName(name));',
    '    return results;',
    '  }',
    '}',
    'module.exports = { UseCase };',
  ].join('\n'));

  const seq = new SequenceBuilder();
  const caller = seq.participant('main');
  const self = seq.participant('UseCase');
  const mod = loadModule(path.join(dir, 'use-case.js'));
  const walker = createWalker({
    seq,
    thisProps: new Map([['repo', 'Repo']]),
    fileLabel: (f) => path.basename(f, '.js'),
  });
  walker.walkStatements({ mod, self, caller, isEntry: true }, mod.classes.get('UseCase').methods.get('run').body.body);
  const out = seq.render();

  assert.match(out, /par 同時に実行（Promise\.all）\n\s+UseCase->>Repo: findA\(id\)\n\s+Repo-->>UseCase: a\n\s+and b\n\s+UseCase->>Repo: findB\(id\)/);
  assert.match(out, /alt !a\n\s+UseCase-->>main: throw Error\n\s+end/);
  assert.match(out, /UseCase->>helper: eachHorse\(a, callback\)\n\s+loop rows の要素ごとにコールバック\n\s+helper->>Repo: findByName\(name\)\n\s+end\n\s+helper-->>UseCase: results/);
  assert.match(out, /UseCase-->>main: results/);
  fs.rmSync(dir, { recursive: true, force: true });
});
