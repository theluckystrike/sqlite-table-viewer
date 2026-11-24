'use strict';
// PRO7B (0.4.16): Zovo Pro tool "Batch Edit a Column" (batchEdit). Core on real data (sql.js and a real database): the
// selected rows or the rows in view, a value / NULL / a SQL expression, the preview, one staged change with Undo,
// nothing in the file before Save, Save writes a backup then the new file. Host flow with the real src/pro.js counter:
// 1 free try counted when the change is staged, then the Pro panel on every later use (any table, tab or file);
// Escape, Cancel and errors use no try; Pro on never asks. Wiring: commands, row, menus, protocol, README, CHANGELOG.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const initSqlJs = require('sql.js/dist/sql-wasm.js');
const { openSession } = require('../src/core/session');
const { exprProblem } = require('../src/core/batchedit');
const { validateWebviewMessage } = require('../src/core/protocol');
const { createPro, TOOLS, TRIES_KEY } = require('../src/pro');
const { createBatchEdit } = require('../src/batchEdit');
const { TOOLS: ROW } = require('../src/reach1Tools');
const W = require('../src/core/writeback');
const pkg = require('../package.json');
const config = require('../src/license/config');

const root = path.join(__dirname, '..');
let SQL;
test.before(async () => { SQL = await initSqlJs({ wasmBinary: fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')) }); });

function shopBytes() {
  const db = new SQL.Database();
  db.run(`CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT, city TEXT, score INTEGER, email TEXT NOT NULL DEFAULT '', full TEXT GENERATED ALWAYS AS (name || '@' || city) VIRTUAL);
    CREATE TABLE codes(code TEXT PRIMARY KEY, label TEXT) WITHOUT ROWID;
    CREATE TABLE checked(id INTEGER PRIMARY KEY, n INTEGER CHECK (n < 100));
    CREATE VIEW v AS SELECT * FROM customers;
    INSERT INTO customers(id, name, city, score, email) VALUES (1,'ann','Oslo',10,' a@x '),(2,'bo','Rome',20,'b@x'),(3,'cy','Oslo',30,' c@x'),(4,'di','Lima',40,'d@x'),(5,'ed','Oslo',50,'e@x');
    INSERT INTO codes VALUES ('007','bond'),('7','seven');
    INSERT INTO checked VALUES (1, 10), (2, 95);`);
  const b = db.export();
  db.close();
  return b;
}
const reply = out => out.find(m => m.type === 'hostReply');
const num = v => (typeof v === 'bigint' ? Number(v) : v);
const rows = (s, sql) => s.all(sql).rows.map(r => r.map(num));

class Emitter { constructor() { this.fns = []; this.event = fn => { this.fns.push(fn); return { dispose() {} }; }; } fire(v) { this.fns.forEach(f => f(v)); } dispose() {} }
function uriOf(s) { const u = { scheme: s.split(':')[0], path: s.replace(/^[a-z]+:(\/\/)?/, '/').replace(/^\/+/, '/'), toString: () => s }; u.fsPath = u.path; return u; }
function doc(uriStr, text) {
  const d = { uri: uriOf(uriStr), languageId: 'sql', text };
  d.getText = range => (range ? text.slice(d.offsetAt(range.start), d.offsetAt(range.end)) : text);
  d.offsetAt = p => { const lines = text.split('\n'); let o = 0; for (let i = 0; i < p.line; i++) o += lines[i].length + 1; return o + p.character; };
  d.positionAt = o => { const before = text.slice(0, o).split('\n'); return { line: before.length - 1, character: before[before.length - 1].length }; };
  return d;
}
function fakeVscode(script) {
  const store = new Map();
  const shown = { info: [], error: [], warn: [], status: [], picks: [], inputs: [] };
  const v = {
    shown, store,
    EventEmitter: Emitter,
    Uri: { parse: s => uriOf(String(s)), file: p => uriOf('file://' + p) },
    Range: class { constructor(a, b, c, d) { this.start = typeof a === 'object' ? a : { line: a, character: b }; this.end = typeof a === 'object' ? b : { line: c, character: d }; } },
    Position: class { constructor(l, c) { this.line = l; this.character = c; } },
    CodeLens: class { constructor(range, command) { this.range = range; this.command = command; } },
    CompletionItem: class { constructor(label, kind) { this.label = label; this.kind = kind; } },
    CompletionList: class { constructor(items) { this.items = items; } },
    CompletionItemKind: { Class: 6, Interface: 7, Field: 4 },
    ViewColumn: { Active: -1, Beside: -2 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    commands: { registerCommand: () => ({ dispose() {} }), executeCommand: async () => {} },
    languages: { registerCodeLensProvider: () => ({ dispose() {} }), registerCompletionItemProvider: () => ({ dispose() {} }) },
    workspace: {
      getConfiguration: () => ({ get: (k, d) => d }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      findFiles: async () => [],
      openTextDocument: async u => script.docs.get(String(u)),
      fs: { stat: async () => ({ size: 1 }) },
    },
    window: {
      activeTextEditor: null,
      visibleTextEditors: [],
      showInformationMessage: m => { shown.info.push(m); return Promise.resolve(); },
      showErrorMessage: m => { shown.error.push(m); return Promise.resolve(); },
      showWarningMessage: (m, opts, ...b) => { shown.warn.push(m); return Promise.resolve(script.warn ? script.warn(m, b) : undefined); },
      setStatusBarMessage: m => { shown.status.push(m); return { dispose() {} }; },
      showQuickPick: async (items, o) => { shown.picks.push(o && o.title); return script.pick ? script.pick(items, o) : undefined; },
      showInputBox: async o => { shown.inputs.push(o.title); return script.input ? script.input(o) : undefined; },
      showOpenDialog: async () => (script.open ? script.open() : undefined),
      showTextDocument: async d => editorOf(d),
      onDidChangeActiveTextEditor: () => ({ dispose() {} }),
    },
  };
  return v;
}
function editorOf(d, sel) {
  const pos = sel || { line: 0, character: 0 };
  return { document: d, viewColumn: 1, selection: { isEmpty: true, active: pos, start: pos, end: pos } };
}
function fakeContext() {
  const g = new Map();
  const w = new Map();
  return {
    subscriptions: [],
    globalState: { get: (k, d) => (g.has(k) ? g.get(k) : d), update: async (k, v) => { g.set(k, v); } },
    workspaceState: { get: (k, d) => (w.has(k) ? w.get(k) : d), update: async (k, v) => { w.set(k, v); } },
    g, w,
  };
}
function fakeLicense(isPro = false) {
  const asked = [];
  // requirePro: with Pro on the module only checks the key (no dialog) and says yes; without Pro it is the Pro panel,
  // and the user closes it (Cancel).
  const lic = { asked, ready: Promise.resolve(), pro: isPro, isPro() { return this.pro; }, requirePro: async (name, detail) => { asked.push([name, detail]); return lic.pro; }, onDidChange() { return { dispose() {} }; }, handleUri: async () => false };
  return lic;
}
/** A viewer tab whose worker is a real Session in this process. */
function realTab(uriStr, bytes) {
  const s = openSession(SQL, bytes || shopBytes());
  const sent = [];
  const t = {
    uri: uriOf(uriStr), session: s, sent, focus: null, local: true, editing: false, whenReady: Promise.resolve({ ok: true }),
    panel: { active: true, visible: true, viewColumn: 2, reveal() {} },
    request: async m => { sent.push(m.type); const out = s.handle({ ...m, hostReq: 1 }); return reply(out) || { ok: false, message: 'no reply' }; },
    enableEditing: async () => { s.enableEditing({}); t.editing = true; return true; },
  };
  return t;
}
function tabsOf(list) {
  return { all: () => list, forUri: u => list.find(t => t.uri.toString() === String(u)) || null, active: () => list[0] || null, waitFor: async u => list.find(t => t.uri.toString() === String(u)) || null };
}

function setup({ isPro = false, script = {} } = {}) {
  const sc = Object.assign({ docs: new Map() }, script);
  const v = fakeVscode(sc);
  const ctx = fakeContext();
  const lic = fakeLicense(isPro);
  const pro = createPro({ vscode: v, context: ctx, license: lic });
  const tabs = ['file:///w/shop.db', 'file:///w/b.db'].map(u => realTab(u, shopBytes()));
  const be = createBatchEdit({ vscode: v, pro, tabs: tabsOf(tabs) });
  return { v, sc, ctx, lic, pro, tabs, be };
}
/** Answers for the dialogs: column name, rows ('selection'|'view'), mode, typed text, and go/cancel at the preview. */
function answers({ column, scope = 'view', mode = 'value', text = 'X', go = true }) {
  return {
    pick: (items, o) => {
      const t = (o && o.title) || '';
      if (/which column/.test(t)) return items.find(i => i.label === column);
      if (/which rows/.test(t)) return items.find(i => i.scope === scope);
      if (/set it to/.test(t)) return items.find(i => i.mode === mode);
      return items.find(i => i.go === go);
    },
    input: () => text,
  };
}

// ---------------------------------------------------------------- core
test('core: the expression check allows one expression and refuses a second statement', () => {
  for (const ok of ["upper(name)", "price * 1.1", "name || ';' || city", "trim(email) -- ; comment", "[a;b] + 1", "'it''s; fine'", "/* ; */ 1"]) assert.equal(exprProblem(ok), '', ok);
  for (const bad of ["1; DROP TABLE customers", "upper(name);", "'open", "/* open", '']) assert.notEqual(exprProblem(bad), '', bad);
});

test('core: info, preview and apply on the selected rows; Undo takes it back; the bytes on disk never change before Save', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'customers' });
  const info = reply(s.handle({ type: 'batchInfo', r0: 1, r1: 2, col: 1, version: s.version, hostReq: 1 }));
  assert.equal(info.ok, true);
  assert.deepEqual([info.table, info.inView, info.total, info.selected, info.filtered], ['customers', 5, 5, 2, false]);
  assert.ok(info.columns.find(c => c.name === 'full').generated);
  const op = { col: 1, scope: 'selection', r0: 1, r1: 2, mode: 'value', value: { t: 'auto', v: 'Zed' } };
  const p = reply(s.handle({ type: 'batchPreview', op, hostReq: 2 }));
  assert.equal(p.ok, true);
  assert.equal(p.count, 2);
  assert.deepEqual(p.sample, [["'bo'", "'Zed'"], ["'cy'", "'Zed'"]]);
  assert.match(p.label, /Batch edit customers\.name = 'Zed' on 2 selected rows/);
  // preview changes nothing; apply needs editing on
  assert.deepEqual(rows(s, 'SELECT name FROM customers ORDER BY id').map(r => r[0]), ['ann', 'bo', 'cy', 'di', 'ed']);
  assert.equal(reply(s.handle({ type: 'batchApply', op, hostReq: 3 })).ok, false);
  s.enableEditing({});
  const out = s.handle({ type: 'batchApply', op, hostReq: 4 });
  assert.equal(reply(out).ok, true);
  assert.equal(reply(out).changed, 2);
  assert.ok(out.some(m => m.type === 'pending' && m.items.length === 1 && /^UPDATE "customers" SET "name" = 'Zed' WHERE/.test(m.items[0].sql)));
  assert.ok(out.some(m => m.type === 'flash' && /2 rows changed in customers\.name\. Staged: Undo takes it back, Save writes it \(backup first\)/.test(m.message)));
  assert.deepEqual(rows(s, 'SELECT name FROM customers ORDER BY id').map(r => r[0]), ['ann', 'Zed', 'Zed', 'di', 'ed']);
  s.handle({ type: 'undo' });
  assert.deepEqual(rows(s, 'SELECT name FROM customers ORDER BY id').map(r => r[0]), ['ann', 'bo', 'cy', 'di', 'ed']);
  assert.equal(s.pendingMessage().items.length, 0);
});

test('core: every row in view follows the filter and the sort; a SQL expression and NULL; typed values keep the column type', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'customers' });
  s.handle({ type: 'filter', global: '', columns: { 2: '=Oslo' } });
  const info = reply(s.handle({ type: 'batchInfo', col: 3, hostReq: 1 }));
  assert.deepEqual([info.inView, info.total, info.filtered, info.selected], [3, 5, true, 0]);
  s.enableEditing({});
  let r = reply(s.handle({ type: 'batchApply', op: { col: 3, scope: 'view', mode: 'expr', expr: 'score * 2 + 1' }, hostReq: 2 }));
  assert.equal(r.changed, 3);
  assert.deepEqual(rows(s, 'SELECT score FROM customers ORDER BY id').map(x => x[0]), [21, 20, 61, 40, 101]);
  r = reply(s.handle({ type: 'batchApply', op: { col: 4, scope: 'view', mode: 'expr', expr: 'trim(email)' }, hostReq: 3 }));
  assert.deepEqual(rows(s, 'SELECT email FROM customers ORDER BY id').map(x => x[0]), ['a@x', 'b@x', 'c@x', 'd@x', 'e@x']);
  // typed value: '007' stays text in a TEXT column, 42 is a number in an INTEGER column
  r = reply(s.handle({ type: 'batchApply', op: { col: 3, scope: 'view', mode: 'value', value: { t: 'auto', v: '42' } }, hostReq: 4 }));
  assert.deepEqual(rows(s, "SELECT typeof(score) FROM customers WHERE city = 'Oslo'").map(x => x[0]), ['integer', 'integer', 'integer']);
  r = reply(s.handle({ type: 'batchApply', op: { col: 2, scope: 'view', mode: 'null' }, hostReq: 5 }));
  assert.equal(r.ok, true);
  // the filter was on city; NULL removed the rows from view, the other two stay
  assert.deepEqual(rows(s, 'SELECT city FROM customers ORDER BY id').map(x => x[0]), [null, 'Rome', null, 'Lima', null]);
  assert.equal(s.pendingMessage().items.length, 4);
  // no filter: every row of the table
  s.handle({ type: 'filter', global: '', columns: {} });
  r = reply(s.handle({ type: 'batchApply', op: { col: 1, scope: 'view', mode: 'expr', expr: 'upper(name)' }, hostReq: 6 }));
  assert.equal(r.changed, 5);
  assert.match(r.label, /on all 5 rows/);
});

test('core: refusals stage nothing: constraint, bad expression, second statement, generated column, view, query, no key', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'checked' });
  s.enableEditing({});
  let r = reply(s.handle({ type: 'batchApply', op: { col: 1, scope: 'view', mode: 'expr', expr: 'n + 10' }, hostReq: 1 }));
  assert.equal(r.ok, false);
  assert.match(r.message, /CHECK constraint refused the change[\s\S]*Nothing was staged/);
  assert.deepEqual(rows(s, 'SELECT n FROM checked ORDER BY id').map(x => x[0]), [10, 95], 'the whole UPDATE rolled back');
  r = reply(s.handle({ type: 'batchPreview', op: { col: 1, scope: 'view', mode: 'expr', expr: 'nope(n)' }, hostReq: 2 }));
  assert.match(r.message, /The expression does not run: no such function: nope/);
  r = reply(s.handle({ type: 'batchApply', op: { col: 1, scope: 'view', mode: 'expr', expr: '1; DELETE FROM checked' }, hostReq: 3 }));
  assert.match(r.message, /no semicolon/);
  r = reply(s.handle({ type: 'batchApply', op: { col: 1, scope: 'view', mode: 'value', value: { t: 'auto', v: 'abc' } }, hostReq: 4 }));
  assert.equal(r.ok, false, 'a text in an INTEGER CHECK column breaks the CHECK');
  assert.equal(rows(s, 'SELECT count(*) FROM checked')[0][0], 2);
  s.handle({ type: 'openTable', name: 'customers' });
  r = reply(s.handle({ type: 'batchApply', op: { col: 5, scope: 'view', mode: 'null' }, hostReq: 5 }));
  assert.match(r.message, /generated column/);
  r = reply(s.handle({ type: 'batchApply', op: { col: 4, scope: 'view', mode: 'null' }, hostReq: 6 }));
  assert.match(r.message, /email cannot be NULL[\s\S]*Nothing was staged/);
  s.handle({ type: 'openTable', name: 'v' });
  assert.match(reply(s.handle({ type: 'batchInfo', hostReq: 7 })).message, /Views are read-only/);
  s.handle({ type: 'runSql', sql: 'SELECT 1 AS a' });
  assert.match(reply(s.handle({ type: 'batchInfo', hostReq: 8 })).message, /Query results and lists are read-only/);
  assert.equal(s.pendingMessage().items.length, 0);
});

test('core: WITHOUT ROWID tables use the primary key; 7 and 007 stay apart', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'codes' });
  s.enableEditing({});
  const all = rows(s, 'SELECT code FROM codes ORDER BY code').map(x => x[0]);
  const i = all.indexOf('007');
  const r = reply(s.handle({ type: 'batchApply', op: { col: 1, scope: 'selection', r0: i, r1: i, mode: 'value', value: { t: 'auto', v: 'agent' } }, hostReq: 1 }));
  assert.equal(r.changed, 1);
  assert.deepEqual(rows(s, 'SELECT code, label FROM codes ORDER BY code'), [['007', 'agent'], ['7', 'seven']]);
});

test('core: Save after a batch edit writes a backup copy first, then the new file; the old file is untouched before Save', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pro7b-'));
  try {
    const file = path.join(dir, 'shop.db');
    fs.writeFileSync(file, shopBytes());
    const before = fs.readFileSync(file);
    const s = openSession(SQL, new Uint8Array(before));
    s.handle({ type: 'openTable', name: 'customers' });
    s.enableEditing({});
    assert.equal(reply(s.handle({ type: 'batchApply', op: { col: 2, scope: 'view', mode: 'value', value: { t: 'auto', v: 'Bergen' } }, hostReq: 1 })).changed, 5);
    assert.ok(fs.readFileSync(file).equals(before), 'nothing written before Save');
    // the worker's Save (src/worker.js save()): look at the file, build the image, then writeback.safeWrite
    const baseline = W.fingerprint(file);
    assert.equal(W.checkWritable(file, baseline).ok, true);
    const img = s.buildImage();
    assert.equal(img.ok, true);
    const r = W.safeWrite(file, img.bytes, { baseline, backup: 'nextToFile' });
    assert.ok(r.backup && fs.existsSync(r.backup));
    const bak = fs.readdirSync(dir).find(f => /^shop\.db\.\d{8}-\d{6}\.bak$/.test(f));
    assert.ok(bak, 'backup copy next to the file');
    assert.ok(fs.readFileSync(path.join(dir, bak)).equals(before), 'the backup holds the old bytes');
    const check = new SQL.Database(fs.readFileSync(file));
    assert.deepEqual(check.exec('SELECT DISTINCT city FROM customers')[0].values, [['Bergen']]);
    assert.equal(check.exec('PRAGMA integrity_check')[0].values[0][0], 'ok');
    check.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('protocol: the webview can ask for Batch edit (host-gated) and send its selection, never batchInfo/Preview/Apply', () => {
  assert.deepEqual(validateWebviewMessage({ type: 'batchEdit', row: 1, col: 2, version: 3, r0: 0, r1: 4 }), { type: 'batchEdit', row: 1, col: 2, version: 3, r0: 0, r1: 4 });
  assert.deepEqual(validateWebviewMessage({ type: 'batchEdit', row: null }), { type: 'batchEdit', row: null, col: null, version: null });
  assert.deepEqual(validateWebviewMessage({ type: 'focus', row: 1, col: 2, version: 3, r0: 1, r1: 3 }), { type: 'focus', row: 1, col: 2, version: 3, r0: 1, r1: 3 });
  assert.deepEqual(validateWebviewMessage({ type: 'focus', row: 1, col: 2, version: 3 }), { type: 'focus', row: 1, col: 2, version: 3 });
  assert.equal(validateWebviewMessage({ type: 'batchEdit', row: 'x', col: 2, version: 3 }), null);
  for (const t of ['batchInfo', 'batchPreview', 'batchApply']) assert.equal(validateWebviewMessage({ type: t, op: { col: 0, scope: 'view', mode: 'null' } }), null, t);
});

// ---------------------------------------------------------------- the real edit host (real-app gate find)
test('editHost exports enableEditing: the tab (Batch edit, "Enable editing and run" of a .sql run) turns on editing', async () => {
  const { createEditHost } = require('../src/editHost');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pro7b-eh-'));
  try {
    const file = path.join(dir, 'shop.db');
    fs.writeFileSync(file, shopBytes());
    let host = null;
    const posted = [];
    const w = { postMessage: m => { posted.push(m.type); if (m.type === 'enableEditing') setImmediate(() => host.onWorker({ type: 'pending', editing: true, items: [] })); } };
    const v = { workspace: { getConfiguration: () => ({ get: (k, d) => d }) }, window: { showWarningMessage: async () => undefined, showInformationMessage: async () => undefined } };
    host = createEditHost({ vscode: v, uri: { scheme: 'file', fsPath: file, path: file }, name: 'shop.db', pro: {}, toWebview: () => {}, getWorker: () => w, reload: () => {} });
    assert.equal(typeof host.enableEditing, 'function');
    assert.equal(await host.enableEditing(), true);
    assert.equal(host.editing, true);
    assert.deepEqual(posted, ['enableEditing']);
    assert.equal(await host.enableEditing(), true, 'already on: no second message');
    assert.deepEqual(posted, ['enableEditing']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const ext = fs.readFileSync(path.join(root, 'src/extension.js'), 'utf8');
  assert.match(ext, /enableEditing: \(\) => editHost\.enableEditing\(\)/);
});

// ---------------------------------------------------------------- host flow with the real counter
test('Batch edit: 1 free try counted when the change is staged, then the Pro panel; table A then file B asks; A again asks', async () => {
  const env = setup({ script: answers({ column: 'city', scope: 'selection', text: 'Paris' }) });
  const tab = env.tabs[0];
  tab.session.handle({ type: 'openTable', name: 'customers' });
  assert.equal(await env.be.run(tab, { row: 0, col: 2, version: tab.session.version, r0: 0, r1: 1 }), true);
  assert.equal(tab.editing, true, 'editing turned on through the same path as the button');
  assert.deepEqual(rows(tab.session, 'SELECT city FROM customers ORDER BY id').map(x => x[0]), ['Paris', 'Paris', 'Oslo', 'Lima', 'Oslo']);
  assert.equal(env.pro.triesLeft('batchEdit'), 0);
  assert.equal(env.lic.asked.length, 0, 'no panel on the free try');
  assert.match(env.v.shown.status[0], /Batch edit a column is a Zovo Pro tool\. Free try 1 of 1 used/);
  // file B: the panel, nothing changes
  const tabB = env.tabs[1];
  tabB.session.handle({ type: 'openTable', name: 'customers' });
  assert.equal(await env.be.run(tabB, { row: 0, col: 2, version: tabB.session.version, r0: 0, r1: 1 }), false);
  assert.equal(env.lic.asked.length, 1);
  assert.equal(env.lic.asked[0][0], 'Batch edit a column');
  assert.equal(env.lic.asked[0][1].toolId, 'batchEdit');
  assert.deepEqual(rows(tabB.session, 'SELECT city FROM customers ORDER BY id').map(x => x[0]), ['Oslo', 'Rome', 'Oslo', 'Lima', 'Oslo']);
  // A again, and the palette / row command
  assert.equal(await env.be.run(tab, { row: 0, col: 2, version: tab.session.version, r0: 0, r1: 1 }), false);
  assert.equal(await env.be.command(tab.uri), false);
  assert.equal(env.lic.asked.length, 3);
  assert.equal(tab.session.pendingMessage().items.length, 1, 'only the free try was staged');
  // Pro unlocked in the panel: the tool runs
  env.lic.pro = true;
  assert.equal(await env.be.run(tabB, { row: 0, col: 2, version: tabB.session.version, r0: 0, r1: 1 }), true);
});

test('Batch edit: Escape at any step, Cancel at the preview, a refused change or no table use no try; Pro on never asks', async () => {
  for (const step of ['column', 'rows', 'mode', 'text', 'preview']) {
    const a = answers({ column: 'city', scope: 'view', text: 'Paris', go: step !== 'preview' });
    const pick = a.pick;
    a.pick = (items, o) => {
      const t = (o && o.title) || '';
      if ((step === 'column' && /which column/.test(t)) || (step === 'rows' && /which rows/.test(t)) || (step === 'mode' && /set it to/.test(t))) return undefined;
      return pick(items, o);
    };
    if (step === 'text') a.input = () => undefined;
    const env = setup({ script: a });
    const tab = env.tabs[0];
    tab.session.handle({ type: 'openTable', name: 'customers' });
    assert.equal(await env.be.run(tab, { row: 0, col: 2, version: tab.session.version, r0: 0, r1: 0 }), false, step);
    assert.equal(env.pro.triesLeft('batchEdit'), 1, step);
    assert.equal(tab.session.pendingMessage().items.length, 0, step);
    assert.deepEqual(rows(tab.session, 'SELECT city FROM customers ORDER BY id').map(x => x[0]), ['Oslo', 'Rome', 'Oslo', 'Lima', 'Oslo'], step);
  }
  // a refused change (NOT NULL) and a view
  const env = setup({ script: answers({ column: 'email', scope: 'view', mode: 'null' }) });
  const tab = env.tabs[0];
  tab.session.handle({ type: 'openTable', name: 'customers' });
  assert.equal(await env.be.run(tab, { row: 0, col: 4, version: tab.session.version }), false);
  assert.match(env.v.shown.error.pop(), /Batch edit: customers\.email cannot be NULL\. Nothing was staged\./);
  tab.session.handle({ type: 'openTable', name: 'v' });
  assert.equal(await env.be.run(tab, null), false);
  assert.match(env.v.shown.info.pop(), /Views are read-only/);
  assert.equal(env.pro.triesLeft('batchEdit'), 1);
  // a bad expression: "Change it" asks again; Escape there ends it
  let n = 0;
  const env2 = setup({ script: Object.assign(answers({ column: 'name', scope: 'view', mode: 'expr' }), { input: () => (n++ === 0 ? 'nope(name)' : 'upper(name)'), warn: () => 'Change it' }) });
  const t2 = env2.tabs[0];
  t2.session.handle({ type: 'openTable', name: 'customers' });
  assert.equal(await env2.be.run(t2, { row: 0, col: 1, version: t2.session.version }), true);
  assert.match(env2.v.shown.warn[0], /The expression does not run/);
  assert.deepEqual(rows(t2.session, 'SELECT name FROM customers ORDER BY id').map(x => x[0]), ['ANN', 'BO', 'CY', 'DI', 'ED']);
  // Pro on: never asks, never counts
  const envP = setup({ isPro: true, script: answers({ column: 'score', scope: 'view', mode: 'expr', text: 'score + 1' }) });
  const tp = envP.tabs[0];
  tp.session.handle({ type: 'openTable', name: 'customers' });
  for (let i = 0; i < 3; i++) assert.equal(await envP.be.run(tp, { row: 0, col: 3, version: tp.session.version }), true);
  assert.deepEqual(rows(tp.session, 'SELECT score FROM customers ORDER BY id').map(x => x[0]), [13, 23, 33, 43, 53]);
  assert.equal(envP.ctx.g.get(TRIES_KEY), undefined);
  assert.ok(envP.lic.asked.every(a => a[0] === 'Batch edit a column'), 'Pro on: the module only checks the key');
});

test('Batch edit: the palette and row command use the focus and selection the webview sent; with no viewer it only explains', async () => {
  const env = setup({ script: answers({ column: 'name', scope: 'selection', text: 'Q' }) });
  const tab = env.tabs[0];
  tab.session.handle({ type: 'openTable', name: 'customers' });
  tab.focus = { row: 3, col: 1, version: tab.session.version, r0: 3, r1: 4 };
  assert.equal(await env.be.command(tab.uri), true);
  assert.deepEqual(rows(tab.session, 'SELECT name FROM customers ORDER BY id').map(x => x[0]), ['ann', 'bo', 'cy', 'Q', 'Q']);
  const none = setup({ script: answers({ column: 'name' }) });
  const nb = createBatchEdit({ vscode: none.v, pro: none.pro, tabs: tabsOf([]) });
  assert.equal(await nb.command(undefined), false);
  assert.match(none.v.shown.info.pop(), /Open a database in SQLite Editor/);
  assert.equal(none.pro.triesLeft('batchEdit'), 1);
});

// ---------------------------------------------------------------- wiring
test('wiring: TOOLS, Pro tools row, Zovo Pro tab, palette command with (Pro), menus; the gate is only in batchEdit.js', () => {
  assert.ok(TOOLS.batchEdit && TOOLS.batchEdit.name === 'Batch edit a column');
  assert.ok(ROW.some(t => t.id === 'batchEdit' && t.view === 'sqliteTableViewer.batchEdit' && t.menu === false));
  assert.ok(config.pro_info.tools.some(t => t.id === 'batchEdit' && t.title && t.line));
  const cmds = new Map(pkg.contributes.commands.map(c => [c.command, c]));
  assert.match(cmds.get('sqliteTableViewer.batchEdit').title, /\(Pro, 1 free try\)$/); // REACH2 palette title
  assert.equal(cmds.get('sqliteTableViewer.zovoPro.batchEdit').title, 'Zovo Pro: Batch Edit a Column');
  const pal = pkg.contributes.menus.commandPalette;
  assert.ok(pal.some(m => m.command === 'sqliteTableViewer.batchEdit' && m.when === 'sqliteTableViewer.proVisible'));
  assert.ok(pal.some(m => m.command === 'sqliteTableViewer.zovoPro.batchEdit' && m.when === 'false'));
  assert.ok(!pkg.activationEvents.includes('*'));
  const src = fs.readFileSync(path.join(root, 'src/batchEdit.js'), 'utf8');
  assert.ok(src.indexOf('pro.allow(TOOL)') > 0 && src.lastIndexOf('pro.spend(TOOL)') > src.indexOf("type: 'batchApply'"), 'allow before the work, spend after the change is staged');
  const ext = fs.readFileSync(path.join(root, 'src/extension.js'), 'utf8');
  assert.ok(!/allow\(/.test(ext) && !/spend\(/.test(ext), 'the viewer itself never asks for Pro');
  // free editing paths have no gate
  const editing = fs.readFileSync(path.join(root, 'src/core/editing.js'), 'utf8');
  assert.ok(!/allow|spend|pro\./.test(editing), 'cell edit, rows, SQL box writes and Save are not gated');
  const ed = fs.readFileSync(path.join(root, 'src/webview/edit.js'), 'utf8');
  assert.match(ed, /'Batch edit a column' \+ \(p\.licensed \? '' : ' \(PRO\)'\)/);
});

test('wiring: nothing about Batch edit runs on activation or when a database opens', () => {
  const ext = fs.readFileSync(path.join(root, 'src/extension.js'), 'utf8');
  const act = ext.slice(ext.indexOf('function activate('));
  const head = act.slice(0, act.indexOf('registerCustomEditorProvider'));
  const calls = head.match(/batchEdit\.(run|command|onWebview)\(/g) || [];
  const wrapped = head.match(/arg => batchEdit\.command\(arg\)/g) || [];
  assert.equal(calls.length, wrapped.length, 'on activate it is only registered (a function for the DB tools pick), never called');
  const be = fs.readFileSync(path.join(root, 'src/batchEdit.js'), 'utf8');
  assert.ok(!/onDid|setTimeout|setInterval/.test(be), 'no listener or timer: only a click starts it');
});

test('wiring: README and CHANGELOG name the tool; the free list still has editing, Save and the SQL tab', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /\| Batch edit a column \(Pro\) \|/);
  assert.match(readme, /editing cells and rows, Save with a backup/);
  assert.match(readme, /The SQL tab in the viewer stays free/);
  const ch = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  assert.match(ch, /^## 0\.4\.16[\s\S]*Batch edit a column/m);
  assert.equal(pkg.version, '0.4.19'); // LANE12 (was 0.4.18)
});
