'use strict';

/**
 * js-sequence.js
 * JavaScript のソースを静的解析（@babel/parser）して、Mermaid のシーケンス図を組み立てる小さなエンジン。
 *
 * 読み取るもの（ソースに書かれた順番）:
 *   - this.<注入された依存>.<メソッド>()   → その依存（例: MySqlPredictionRepository）への呼び出し
 *   - require した関数の呼び出し            → そのモジュールへの呼び出し
 *   - 同じファイルの関数の呼び出し          → 自分自身への呼び出し
 *   - Promise.all([...])                     → par（同時に実行）
 *   - if / 三項演算子                         → alt / opt
 *   - コールバック（関数を引数で渡す）       → 呼び出し先がループの中で呼ぶなら loop、そうでなければ opt
 *   - try { } finally { }                    → finally を opt で囲む
 *   - require(`./${x}/index.js`) のような動的読み込み → 実在する候補をメモに書く
 *   - 関数の直前のコメントの `@seq-note 文章` → メモに書く
 *
 * 静的解析なので、実行時にしか決まらない呼び出し先は追わない。
 */

const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const { VISITOR_KEYS } = require('@babel/types');

const ITERATION_METHODS = new Set(['map', 'forEach', 'filter', 'some', 'every', 'reduce', 'flatMap', 'find']);

// ─── ソースの読み込みと、モジュール単位の情報 ─────────────────────────

const moduleCache = new Map();

function loadModule(file) {
  const abs = path.resolve(file);
  if (moduleCache.has(abs)) return moduleCache.get(abs);
  const code = fs.readFileSync(abs, 'utf8').replace(/^#!.*\n/, (m) => ' '.repeat(m.length - 1) + '\n');
  const ast = parser.parse(code, { sourceType: 'script', allowReturnOutsideFunction: true });
  const mod = { file: abs, dir: path.dirname(abs), code, ast, requires: new Map(), functions: new Map(), classes: new Map(), objects: new Map() };

  for (const stmt of ast.program.body) {
    if (stmt.type === 'FunctionDeclaration' && stmt.id) mod.functions.set(stmt.id.name, stmt);
    if (stmt.type === 'ClassDeclaration' && stmt.id) {
      const methods = new Map();
      for (const m of stmt.body.body) {
        if (m.type === 'ClassMethod' && m.key.type === 'Identifier') methods.set(m.key.name, m);
      }
      mod.classes.set(stmt.id.name, { node: stmt, methods });
    }
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations) {
      const req = requireTarget(d.init, mod.dir);
      if (req !== undefined) {
        if (d.id.type === 'Identifier') mod.requires.set(d.id.name, { file: req, exportName: null });
        if (d.id.type === 'ObjectPattern') {
          for (const p of d.id.properties) {
            if (p.type !== 'ObjectProperty') continue;
            mod.requires.set(p.value.name, { file: req, exportName: p.key.name });
          }
        }
        continue;
      }
      if (d.id.type === 'Identifier' && d.init && d.init.type === 'ObjectExpression') mod.objects.set(d.id.name, d.init);
      if (d.id.type === 'Identifier' && d.init && /FunctionExpression$/.test(d.init.type)) mod.functions.set(d.id.name, d.init);
    }
  }
  moduleCache.set(abs, mod);
  return mod;
}

// require('x') の解決先。プロジェクト内のファイルなら絶対パス、パッケージなら null、require でなければ undefined
function requireTarget(init, dir) {
  if (!init || init.type !== 'CallExpression') return undefined;
  if (init.callee.type !== 'Identifier' || init.callee.name !== 'require') return undefined;
  const arg = init.arguments[0];
  if (!arg || arg.type !== 'StringLiteral') return null;
  if (!arg.value.startsWith('.')) return null;
  try {
    return require.resolve(path.resolve(dir, arg.value));
  } catch {
    return null;
  }
}

function src(mod, node) {
  return mod.code.slice(node.start, node.end);
}

function exportedFunction(mod, name) {
  if (!name) return null;
  if (mod.functions.has(name)) return mod.functions.get(name);
  return null;
}

// 再帰的に子ノードをたどる（親の並びを stack で渡す）
function walkTree(node, visit, stack = []) {
  if (!node || typeof node.type !== 'string') return;
  if (visit(node, stack) === false) return;
  const keys = VISITOR_KEYS[node.type] || [];
  stack.push(node);
  for (const k of keys) {
    const child = node[k];
    if (Array.isArray(child)) child.forEach((c) => walkTree(c, visit, stack));
    else walkTree(child, visit, stack);
  }
  stack.pop();
}

// ─── 図の組み立て ────────────────────────────────────────────────

function sanitizeText(text) {
  return String(text)
    .replace(/\s+/g, ' ')
    .replace(/;/g, ',')
    .replace(/#/g, '#35;')
    .trim();
}

function truncate(text, max) {
  const s = String(text).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

class SequenceBuilder {
  constructor() {
    this.participants = new Map(); // id → { label, kind }
    this.lines = [];
    this.depth = 0;
    this.blockStack = [];
  }

  participant(label, kind = 'participant') {
    const id = String(label).replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');
    if (!this.participants.has(id)) this.participants.set(id, { label, kind });
    return id;
  }

  push(line, isContent = true) {
    this.lines.push({ text: `${'  '.repeat(this.depth + 1)}${line}`, isContent });
  }

  msg(from, to, text) {
    this.push(`${from}->>${to}: ${sanitizeText(text)}`);
  }

  ret(from, to, text) {
    this.push(`${from}-->>${to}: ${sanitizeText(text)}`);
  }

  note(over, text) {
    this.push(`Note over ${over}: ${sanitizeText(text)}`);
  }

  open(keyword, label = '') {
    this.blockStack.push(this.lines.length);
    this.push(`${keyword}${label ? ` ${sanitizeText(label)}` : ''}`, false);
    this.depth++;
  }

  mid(keyword, label = '') {
    this.depth--;
    this.push(`${keyword}${label ? ` ${sanitizeText(label)}` : ''}`, false);
    this.depth++;
  }

  close() {
    this.depth--;
    const start = this.blockStack.pop();
    const hasContent = this.lines.slice(start).some((l) => l.isContent);
    if (!hasContent) {
      this.lines.length = start;
      return;
    }
    this.push('end', false);
  }

  get size() {
    return this.lines.length;
  }

  render() {
    const out = ['sequenceDiagram', '  autonumber'];
    for (const [id, p] of this.participants) {
      out.push(`  ${p.kind} ${id} as ${sanitizeText(p.label)}`);
    }
    for (const l of this.lines) out.push(l.text);
    return out.join('\n');
  }
}

// ─── 解析本体 ────────────────────────────────────────────────────

/**
 * @param {object} opts
 * @param {SequenceBuilder} opts.seq
 * @param {object} opts.mod          解析中のモジュール（loadModule の結果）
 * @param {string} opts.self         今の処理をしている participant の id
 * @param {string} opts.caller       呼び出し元の participant の id（return / throw の行き先）
 * @param {Map<string,string>} [opts.thisProps]  this.<prop> → participant の label
 * @param {Set<string>} [opts.ignoreThis]        無視する this.<prop>（logger など）
 * @param {Set<string>} [opts.ignoreFns]         無視する関数名
 * @param {Object<string,Function>} [opts.loopHelpers] 関数名 → (argsLabel) => ループの説明
 * @param {Function} opts.fileLabel  ファイルの絶対パス → participant の label
 * @param {Function} [opts.describeDynamic] 動的 require の候補一覧 → メモの文章
 * @param {Object<string,string>} [opts.callNotes] 呼び出し先の名前（関数名・メソッド名・スクリプト名）→ 呼んだ直後に書くメモ
 */
function createWalker(opts) {
  const { seq } = opts;

  function ctxWith(ctx, patch) {
    return { ...ctx, ...patch };
  }

  function objectLabel(ctx, node, max = 4) {
    const keys = node.properties.map((p) => (p.type === 'SpreadElement' ? `...${src(ctx.mod, p.argument)}` : p.key && (p.key.name || p.key.value)));
    return `{ ${keys.slice(0, max).join(', ')}${keys.length > max ? ', …' : ''} }`;
  }

  function argsLabel(ctx, args) {
    return args
      .map((a) => {
        if (/Function/.test(a.type)) return 'callback';
        if (a.type === 'ObjectExpression') return objectLabel(ctx, a);
        return truncate(src(ctx.mod, a), 40);
      })
      .join(', ');
  }

  function valueLabel(ctx, node) {
    if (node.type === 'ObjectExpression') return objectLabel(ctx, node, 6);
    return truncate(src(ctx.mod, node), 30);
  }

  function assignedNames(ctx, pattern) {
    if (!pattern) return null;
    if (pattern.type === 'Identifier') return pattern.name;
    if (pattern.type === 'ObjectPattern') return `{ ${pattern.properties.map((p) => (p.value && p.value.name) || src(ctx.mod, p)).join(', ')} }`;
    if (pattern.type === 'ArrayPattern') return `[${pattern.elements.map((e) => (e ? e.name : '')).join(', ')}]`;
    return truncate(src(ctx.mod, pattern), 30);
  }

  function conditionLabel(ctx, test) {
    const s = src(ctx.mod, test);
    if (/^typeof .+ === 'function'$/.test(s)) return 'メソッドがあるときだけ';
    return truncate(s, 50);
  }

  // 試しに書き出して、何か出力されるかを調べる
  function emits(ctx, fn) {
    const scratch = new SequenceBuilder();
    const w = createWalker({ ...opts, seq: scratch });
    fn(w, ctxWith(ctx, {}));
    return scratch.lines.some((l) => l.isContent);
  }

  function participantFor(label) {
    return seq.participant(label);
  }

  // ─ 呼び出し先の特定 ─
  function resolveCall(ctx, call) {
    const callee = call.callee;

    if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') {
      const method = callee.property.name;
      const obj = callee.object;
      if (obj.type === 'ThisExpression') {
        if (opts.ignoreThis && opts.ignoreThis.has(method)) return null;
        return { to: ctx.self, name: method, label: `${method}(${argsLabel(ctx, call.arguments)})` };
      }
      if (obj.type === 'MemberExpression' && obj.object.type === 'ThisExpression' && obj.property.type === 'Identifier') {
        const prop = obj.property.name;
        if (opts.ignoreThis && opts.ignoreThis.has(prop)) return null;
        const label = opts.thisProps && opts.thisProps.get(prop);
        if (!label) return null;
        return { to: participantFor(label), name: method, label: `${method}(${argsLabel(ctx, call.arguments)})` };
      }
      return null;
    }

    if (callee.type !== 'Identifier') return null;
    const name = callee.name;
    if (opts.ignoreFns && opts.ignoreFns.has(name)) return null;
    if (opts.loopHelpers && opts.loopHelpers[name]) {
      const plain = call.arguments.filter((a) => !/Function/.test(a.type));
      return { kind: 'loop', label: opts.loopHelpers[name](plain.map((a) => src(ctx.mod, a))) };
    }

    // 引数に SCRIPTS.xxx（path.join(BASE, 'xxx.js') を並べたオブジェクト）があれば、子プロセスとして実行するスクリプト
    for (const a of call.arguments) {
      const script = scriptPathOf(ctx, a);
      if (script) {
        const rest = call.arguments.filter((x) => x !== a);
        return { to: participantFor(script), name: script, label: `${name}(${argsLabel(ctx, rest)})`, childProcess: true };
      }
    }

    if (ctx.mod.functions.has(name)) {
      return { to: ctx.self, name, label: `${name}(${argsLabel(ctx, call.arguments)})` };
    }

    const req = ctx.mod.requires.get(name);
    if (req && req.file) {
      const target = loadModule(req.file);
      const fnNode = exportedFunction(target, req.exportName || name);
      return {
        to: participantFor(opts.fileLabel(req.file)),
        name: req.exportName || name,
        label: `${req.exportName || name}(${argsLabel(ctx, call.arguments)})`,
        target,
        fnNode,
      };
    }
    return null;
  }

  function scriptPathOf(ctx, node) {
    if (node.type !== 'MemberExpression' || node.object.type !== 'Identifier' || node.property.type !== 'Identifier') return null;
    const obj = ctx.mod.objects.get(node.object.name);
    if (!obj) return null;
    for (const p of obj.properties) {
      if (p.type !== 'ObjectProperty' || p.key.name !== node.property.name) continue;
      const lit = [];
      walkTree(p.value, (n) => {
        if (n.type === 'StringLiteral' && /\.js$/.test(n.value)) lit.push(n.value);
      });
      if (lit.length) return lit[lit.length - 1];
    }
    return null;
  }

  // 呼び出し先の関数が、i 番目の引数（コールバック）をどこで呼ぶか
  function callbackUsage(target, fnNode, index) {
    if (!target || !fnNode) return null;
    const param = fnNode.params[index];
    if (!param || param.type !== 'Identifier') return null;
    let found = null;
    walkTree(fnNode.body, (n, stack) => {
      if (found) return false;
      if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier' || n.callee.name !== param.name) return undefined;
      for (let i = stack.length - 1; i >= 0; i--) {
        const s = stack[i];
        if (s.type === 'CallExpression' && s.callee.type === 'MemberExpression' && ITERATION_METHODS.has(s.callee.property.name)) {
          found = { loop: `${truncate(src(target, s.callee.object), 30)} の要素ごと` };
          return false;
        }
        if (/^For(Of|In)?Statement$/.test(s.type)) {
          found = { loop: `${truncate(src(target, s.right || s.test || s), 30)} の要素ごと` };
          return false;
        }
      }
      found = { loop: null };
      return false;
    });
    return found;
  }

  function dynamicRequireNote(target, fnNode) {
    if (!target || !fnNode) return null;
    let tpl = null;
    walkTree(fnNode.body, (n) => {
      if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'require' && n.arguments[0] && n.arguments[0].type === 'TemplateLiteral') {
        tpl = n.arguments[0];
        return false;
      }
      return undefined;
    });
    if (!tpl || tpl.quasis.length !== 2) return null;
    const prefix = tpl.quasis[0].value.cooked;
    const suffix = tpl.quasis[1].value.cooked;
    const base = path.resolve(target.dir, prefix || '.');
    const candidates = fs.readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory() && suffix.startsWith('/') && fs.existsSync(path.join(base, d.name, suffix.slice(1))))
      .map((d) => d.name)
      .sort();
    const pattern = `${prefix}<${src(target, tpl.expressions[0])}>${suffix}`;
    return opts.describeDynamic ? opts.describeDynamic(pattern, candidates) : `${pattern} を読み込む（${candidates.join(', ') || 'なし'}）`;
  }

  function seqNotes(target, fnNode) {
    if (!target || !fnNode) return [];
    const comments = (target.ast.comments || []).filter((c) => c.end <= fnNode.start && /^\s*$/.test(target.code.slice(c.end, fnNode.start)));
    const notes = [];
    for (const c of comments) {
      for (const m of c.value.matchAll(/@seq-note\s+([^\n*]+)/g)) notes.push(m[1].trim());
    }
    return notes;
  }

  // ─ 文 ─
  function walkStatements(ctx, stmts) {
    for (const s of stmts) walkStatement(ctx, s);
  }

  function walkStatement(ctx, s) {
    for (const c of s.leadingComments || []) {
      for (const m of c.value.matchAll(/@seq-note\s+([^\n*]+)/g)) seq.note(ctx.self, m[1].trim());
    }
    switch (s.type) {
      case 'VariableDeclaration':
        for (const d of s.declarations) if (d.init) walkExpr(ctx, d.init, { assign: d.id });
        return;
      case 'ExpressionStatement':
        walkExpr(ctx, s.expression, {});
        return;
      case 'BlockStatement':
        walkStatements(ctx, s.body);
        return;
      case 'IfStatement':
        walkIf(ctx, s);
        return;
      case 'TryStatement':
        walkStatement(ctx, s.block);
        if (s.handler) {
          seq.open('opt', '例外が起きたとき（catch）');
          walkStatement(ctx, s.handler.body);
          seq.close();
        }
        if (s.finalizer) {
          seq.open('opt', '最後に必ず実行（finally）');
          walkStatement(ctx, s.finalizer);
          seq.close();
        }
        return;
      case 'ReturnStatement':
        if (s.argument) walkExpr(ctx, s.argument, {});
        if (ctx.inLoopHelper) {
          seq.note(ctx.self, 'この回は終了して次へ（return）');
        } else if (ctx.isEntry) {
          seq.ret(ctx.self, ctx.caller, s.argument ? valueLabel(ctx, s.argument) : '終了（return）');
        }
        return;
      case 'ThrowStatement': {
        walkExpr(ctx, s.argument, {});
        const a = s.argument;
        const what = a.type === 'NewExpression' && a.callee.type === 'Identifier' ? a.callee.name : truncate(src(ctx.mod, a), 30);
        seq.ret(ctx.self, ctx.caller, `throw ${what}`);
        return;
      }
      case 'ForStatement':
      case 'ForOfStatement':
      case 'ForInStatement':
      case 'WhileStatement':
        seq.open('loop', truncate(src(ctx.mod, s.right || s.test || s), 40));
        walkStatement(ctx, s.body);
        seq.close();
        return;
      default:
        return;
    }
  }

  function walkIf(ctx, s) {
    seq.open('alt', conditionLabel(ctx, s.test));
    walkStatement(ctx, s.consequent);
    let alt = s.alternate;
    while (alt) {
      if (alt.type === 'IfStatement') {
        seq.mid('else', conditionLabel(ctx, alt.test));
        walkStatement(ctx, alt.consequent);
        alt = alt.alternate;
      } else {
        seq.mid('else', 'それ以外');
        walkStatement(ctx, alt);
        alt = null;
      }
    }
    seq.close();
  }

  // ─ 式 ─
  function walkExpr(ctx, e, { assign = null } = {}) {
    if (!e) return;
    switch (e.type) {
      case 'AwaitExpression':
        walkExpr(ctx, e.argument, { assign });
        return;
      case 'CallExpression':
        walkCall(ctx, e, assign);
        return;
      case 'ConditionalExpression': {
        const altEmits = emits(ctx, (w, c) => w.walkExpr(c, e.alternate, { assign }));
        seq.open(altEmits ? 'alt' : 'opt', conditionLabel(ctx, e.test));
        walkExpr(ctx, e.consequent, { assign });
        if (altEmits) {
          seq.mid('else', 'それ以外');
          walkExpr(ctx, e.alternate, { assign });
        }
        seq.close();
        return;
      }
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        return;
      default:
        for (const k of VISITOR_KEYS[e.type] || []) {
          const child = e[k];
          if (Array.isArray(child)) child.forEach((c) => c && walkExpr(ctx, c, {}));
          else if (child && typeof child.type === 'string') walkExpr(ctx, child, {});
        }
    }
  }

  function isPromiseCall(call, name) {
    const c = call.callee;
    return c.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === 'Promise' && c.property.name === name;
  }

  function walkCall(ctx, call, assign) {
    if ((isPromiseCall(call, 'all') || isPromiseCall(call, 'allSettled')) && call.arguments[0] && call.arguments[0].type === 'ArrayExpression') {
      const kind = call.callee.property.name;
      const elements = call.arguments[0].elements;
      const names = assign && assign.type === 'ArrayPattern' ? assign.elements : [];
      let first = true;
      seq.open('par', `同時に実行（Promise.${kind}）`);
      elements.forEach((el, i) => {
        const branchAssign = names[i] || null;
        if (!emits(ctx, (w, c) => w.walkExpr(c, el, { assign: branchAssign }))) return;
        if (!first) seq.mid('and', branchAssign ? branchAssign.name : '');
        first = false;
        walkExpr(ctx, el, { assign: branchAssign });
      });
      seq.close();
      return;
    }
    if (isPromiseCall(call, 'resolve')) {
      walkExpr(ctx, call.arguments[0], { assign });
      return;
    }

    const target = resolveCall(ctx, call);

    // 引数の中の呼び出しが先に評価される
    for (const a of call.arguments) if (!/Function/.test(a.type)) walkExpr(ctx, a, {});
    if (call.callee.type === 'MemberExpression' && !['ThisExpression', 'Identifier', 'MemberExpression'].includes(call.callee.object.type)) {
      walkExpr(ctx, call.callee.object, {});
    }

    const fnArgs = call.arguments.map((a, i) => [a, i]).filter(([a]) => /Function/.test(a.type));

    if (!target) {
      // 呼び出し先がわからない関数に渡したコールバック（racingFormRows.map(row => ...) など）は、その中身だけ描く
      for (const [fn] of fnArgs) {
        const label = call.callee.type === 'MemberExpression' && ITERATION_METHODS.has(call.callee.property.name)
          ? `${truncate(src(ctx.mod, call.callee.object), 30)} の要素ごと`
          : `${truncate(src(ctx.mod, call.callee), 30)} に渡した関数`;
        seq.open('loop', label);
        walkFunctionBody(ctxWith(ctx, { isEntry: false, inLoopHelper: false }), fn);
        seq.close();
      }
      return;
    }

    if (target.kind === 'loop') {
      seq.open('loop', target.label);
      for (const [fn] of fnArgs) walkFunctionBody(ctxWith(ctx, { inLoopHelper: true }), fn);
      seq.close();
      return;
    }

    seq.msg(ctx.self, target.to, target.label);
    if (opts.callNotes && opts.callNotes[target.name]) seq.note(target.to, opts.callNotes[target.name]);
    for (const n of seqNotes(target.target, target.fnNode)) seq.note(target.to, n);
    const dyn = dynamicRequireNote(target.target, target.fnNode);
    if (dyn) seq.note(target.to, dyn);

    for (const [fn, i] of fnArgs) {
      const usage = callbackUsage(target.target, target.fnNode, i);
      if (usage && usage.loop) seq.open('loop', `${usage.loop}にコールバック`);
      else seq.open('opt', 'コールバック');
      walkFunctionBody(ctxWith(ctx, { self: target.to, isEntry: false, inLoopHelper: false }), fn);
      seq.close();
    }

    if (assign && target.to !== ctx.self) seq.ret(target.to, ctx.self, assignedNames(ctx, assign));
  }

  function walkFunctionBody(ctx, fn) {
    if (fn.body.type === 'BlockStatement') walkStatements(ctx, fn.body.body);
    else walkExpr(ctx, fn.body, {});
  }

  return { walkStatements, walkStatement, walkExpr, walkFunctionBody, participantFor };
}

module.exports = { loadModule, SequenceBuilder, createWalker, src, walkTree };
