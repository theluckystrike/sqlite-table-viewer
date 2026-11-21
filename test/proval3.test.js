'use strict';
// PROVAL3 (0.4.9): two Zovo Pro tools, "Run SQL from .sql files" (sqlFiles) and "Follow foreign keys" (fkNav).
// Core logic on real data (sql.js and a real database), the try flow with the real src/pro.js counter (1 try, then
// the Pro panel; file A then file B; Escape and errors use no try; Pro on never asks), and the wiring.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js/dist/sql-wasm.js');
const { openSession } = require('../src/core/session');
const F = require('../src/core/sqlfile');
const { validateWebviewMessage } = require('../src/core/protocol');
const { createPro, TOOLS, TRIES_KEY } = require('../src/pro');
const { createSqlFiles } = require('../src/sqlFiles');
const { createFkNav } = require('../src/fkNav');
const { TOOLS: ROW } = require('../src/reach1Tools');
const pkg = require('../package.json');
const config = require('../src/license/config');

const root = path.join(__dirname, '..');
let SQL;
test.before(async () => { SQL = await initSqlJs({ wasmBinary: fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')) }); });

/** A shop database: customers <- orders <- items, a text key ('007' is not 7) and a 64-bit key. */
function shopBytes(extra = '') {
  const db = new SQL.Database();
  db.run(`CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE orders(id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), total REAL);
    CREATE TABLE items(order_id INTEGER, line INTEGER, sku TEXT, PRIMARY KEY(order_id, line), FOREIGN KEY(order_id) REFERENCES orders(id));
    CREATE TABLE notes(id INTEGER PRIMARY KEY, order_id INTEGER, line INTEGER, body TEXT, FOREIGN KEY(order_id, line) REFERENCES items(order_id, line));
    CREATE TABLE codes(code TEXT PRIMARY KEY, label TEXT);
    CREATE TABLE bigs(k INTEGER PRIMARY KEY, v TEXT);
    CREATE TABLE uses(id INTEGER PRIMARY KEY, code TEXT REFERENCES codes, big INTEGER REFERENCES bigs(k));
    INSERT INTO customers VALUES (1,'Ann'),(2,'Bo'),(3,'Cy');
    INSERT INTO orders VALUES (1,1,9.5),(2,1,3),(3,2,4),(4,NULL,1),(5,99,2);
    INSERT INTO items VALUES (1,1,'A'),(1,2,'B'),(2,1,'C');
    INSERT INTO notes VALUES (1,1,2,'fragile');
    INSERT INTO codes VALUES ('007','bond'),('7','seven');
    INSERT INTO bigs VALUES (9007199254740993,'big'),(9007199254740992,'near');
    INSERT INTO uses VALUES (1,'007',9007199254740993);${extra}`);
  const b = db.export();
  db.close();
  return b;
}
const reply = out => out.find(m => m.type === 'hostReply');
const meta = out => out.find(m => m.type === 'meta');

// ---------------------------------------------------------------- core: .sql text
test('sqlfile: statements split on ; outside strings, comments and trigger bodies (CASE ... END kept)', () => {
  const t = `-- header; not a statement
SELECT 1; /* a; b */ SELECT ';' AS x ;
CREATE TRIGGER tr AFTER INSERT ON a BEGIN
  UPDATE b SET v = CASE WHEN new.x THEN 1 ELSE 0 END;
  INSERT INTO c VALUES (1);
END;
select "semi;colon" from [we;ird]
`;
  const st = F.splitStatements(t);
  assert.deepEqual(st.map(s => s.line), [1, 1, 2, 6]);
  assert.equal(st[1].sql, "SELECT ';' AS x");
  assert.match(st[2].sql, /^CREATE TRIGGER[\s\S]*END$/);
  assert.equal(st[3].sql, 'select "semi;colon" from [we;ird]');
  assert.equal(t.slice(st[0].start, st[0].end), 'SELECT 1');
});

test('sqlfile: the statement under the cursor (inside, after its semicolon on the same line, on a blank line)', () => {
  const t = 'select 1;\n\nselect 2\n  from t;  \n\n\nselect 3';
  assert.equal(F.statementAt(t, 3).sql, 'select 1');
  assert.equal(F.statementAt(t, t.indexOf('from')).sql, 'select 2\n  from t');
  assert.equal(F.statementAt(t, t.indexOf(';  ') + 3).sql, 'select 2\n  from t', 'end of the line after the semicolon');
  assert.equal(F.statementAt(t, t.indexOf('\n\n\n') + 1).sql, 'select 3', 'a blank line runs the next one');
  assert.equal(F.statementAt('-- only a comment', 3), null);
});

test('sqlfile: parameters in SQLite numbering; strings, casts and e-mail addresses are not parameters', () => {
  const sql = "select * from t where a = :id and b > ? and c = ?5 and d = ? and e = :id and f = 'x:y ?' and g = @g and h = $h and i = 'a@b' and j = k::text";
  const p = F.findParams(sql);
  assert.deepEqual(p.slots.map(s => [s.index, s.label]), [[1, ':id'], [2, '?2'], [5, '?5'], [6, '?6'], [7, '@g'], [8, '$h']]);
  assert.equal(p.tokens.length, 7, ':id twice');
  const lit = { 1: F.literalOf('42').literal, 2: F.literalOf("O'Brien").literal, 5: F.literalOf('NULL').literal, 6: F.literalOf("'007'").literal, 7: F.literalOf("x'00ff'").literal, 8: F.literalOf('-1.5e3').literal };
  assert.equal(F.bindLiterals(sql, lit), "select * from t where a = 42 and b > 'O''Brien' and c = NULL and d = '007' and e = 42 and f = 'x:y ?' and g = x'00ff' and h = -1.5e3 and i = 'a@b' and j = k::text");
  assert.equal(F.literalOf('9007199254740993').literal, '9007199254740993', 'a 64-bit integer is put in exactly');
  assert.equal(F.literalOf("'it's'").ok, false);
  assert.equal(F.literalOf("x'0g'").ok, false);
  assert.throws(() => F.bindLiterals('select ?', {}), /No value/);
});

test('sqlfile: completion: tables and views, columns of the tables in the statement, columns after alias.', () => {
  const schema = [
    { name: 'orders', kind: 'table', columns: [{ name: 'id', type: 'INTEGER', pk: true }, { name: 'total', type: 'REAL' }] },
    { name: 'order items', kind: 'table', columns: [{ name: 'sku', type: 'TEXT' }, { name: 'group', type: '' }] },
    { name: 'v_top', kind: 'view', columns: [{ name: 'n', type: '' }] },
  ];
  const at = (sql, mark = '|') => F.completions(schema, sql.replace(mark, ''), sql.indexOf(mark));
  assert.deepEqual(at('select o.| from orders o').map(c => c.label), ['id', 'total']);
  assert.deepEqual(at('select oi.| from orders o join "order items" as oi on 1').map(c => [c.label, c.insert]), [['sku', 'sku'], ['group', '"group"']]);
  assert.deepEqual(at('select orders.| from orders').map(c => c.label), ['id', 'total']);
  const plain = at('select | from orders');
  assert.deepEqual(plain.filter(c => c.kind !== 'column').map(c => [c.label, c.kind, c.insert]), [['orders', 'table', 'orders'], ['order items', 'table', '"order items"'], ['v_top', 'view', 'v_top']]);
  assert.deepEqual(plain.filter(c => c.kind === 'column').map(c => c.label), ['id', 'total']);
  assert.deepEqual(F.tableRefs('select * from a, b bb where x').map(r => [r.table, r.alias]), [['a', null], ['b', 'bb']]);
  assert.deepEqual(at('select x.| from orders o'), [], 'an unknown name before the dot gives nothing');
});

// ---------------------------------------------------------------- core: worker session
test('session: a .sql batch gives one result set per SELECT, the last one shown; switching is free; BEGIN/COMMIT skipped', () => {
  const s = openSession(SQL, shopBytes());
  const out = s.handle({ type: 'sqlBatch', hostReq: 1, file: 'q.sql', statements: [
    { sql: 'BEGIN', line: 0 }, { sql: 'select * from customers', line: 1 }, { sql: 'select count(*) n from orders', line: 2 }, { sql: 'pragma table_info(orders)', line: 3 }, { sql: 'COMMIT', line: 4 }] });
  const r = reply(out);
  assert.equal(r.ok, true);
  assert.deepEqual({ ...r.summary, ms: 0 }, { ran: 3, results: 3, changes: 0, staged: 0, skipped: 2, ms: 0, ok: true });
  assert.ok(r.schema.some(t => t.name === 'orders' && t.columns.map(c => c.name).join() === 'id,customer_id,total'));
  const res = out.find(m => m.type === 'results').results;
  assert.deepEqual(res.items.map(i => [i.line, i.rows]), [[1, 3], [2, 1], [3, 3]]);
  assert.equal(res.active, 2);
  assert.equal(res.file, 'q.sql', 'the results bar names the .sql file');
  assert.equal(meta(out).source.kind, 'list');
  const sw = s.handle({ type: 'showResult', index: 0 });
  assert.equal(meta(sw).viewCount, 3);
  assert.equal(sw.find(m => m.type === 'results').results.active, 0);
  assert.equal(meta(sw).source.sql, 'select * from customers');
});

test('session: a failing statement stops the run with its line; the grid keeps the last good view; nothing after it runs', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'orders' });
  const out = s.handle({ type: 'sqlBatch', hostReq: 2, statements: [{ sql: 'select 1', line: 0 }, { sql: 'select * from nope', line: 7 }, { sql: 'select 2', line: 8 }] });
  const r = reply(out);
  assert.equal(r.ok, false);
  assert.equal(r.line, 7);
  assert.match(r.message, /no such table: nope/);
  assert.equal(r.summary.ran, 1);
  assert.equal(r.schema, undefined, 'no completion from a failed run');
  assert.equal(s.source.sql, 'select 1');
});

test('session: writes in a run need editing; with editing on they are staged (Undo, Save) like the SQL box', () => {
  const s = openSession(SQL, shopBytes());
  let r = reply(s.handle({ type: 'sqlBatch', hostReq: 3, statements: [{ sql: "insert into customers values (4,'Di')", line: 0 }] }));
  assert.equal(r.ok, false);
  assert.equal(r.needsEdit, true);
  s.enableEditing({});
  const out = s.handle({ type: 'sqlBatch', hostReq: 4, statements: [{ sql: "insert into customers values (4,'Di')", line: 0 }, { sql: "update customers set name = 'x' where id > 2", line: 1 }, { sql: 'select * from customers', line: 2 }] });
  r = reply(out);
  assert.equal(r.ok, true);
  assert.equal(r.summary.staged, 2);
  assert.equal(r.summary.changes, 3);
  assert.equal(out.find(m => m.type === 'pending').items.length, 2);
  assert.equal(meta(out).viewCount, 4);
  s.handle({ type: 'undo' });
  s.handle({ type: 'undo' });
  assert.equal(Number(s.one('select count(*) from customers')), 3, 'Undo takes the staged rows back');
});

test('session: the free SQL box is unchanged (one statement, read-only without editing)', () => {
  const s = openSession(SQL, shopBytes());
  assert.deepEqual(s.handle({ type: 'runSql', sql: 'select 42' }).map(m => m.type), ['meta', 'sqlDone']);
  assert.equal(s.handle({ type: 'runSql', sql: 'select 1; select 2' })[0].type, 'sqlError');
  assert.equal(s.handle({ type: 'runSql', sql: 'delete from orders' })[0].type, 'sqlError');
});

test('session: foreign keys: parent row, rows that point here, composite and exact keys (\'007\', 64-bit), Back, pins kept on reload', () => {
  const s = openSession(SQL, shopBytes());
  let m = meta(s.handle({ type: 'openTable', name: 'orders' }));
  assert.deepEqual(m.fk, { cols: { customer_id: 'customers(id)' }, referenced: 1, refTables: ['items'] });
  let r = reply(s.handle({ type: 'fkTargets', hostReq: 1, row: 0, col: 1, want: 'parent', version: s.version }));
  assert.deepEqual(r.targets.map(t => [t.kind, t.table, t.count, t.label]), [['parent', 'customers', 1, 'customers where id = 1']]);
  let out = s.handle({ type: 'fkOpen', hostReq: 2, target: r.targets[0], focus: { r: 0, c: 1 } });
  assert.equal(reply(out).ok, true);
  m = meta(out);
  assert.equal(m.source.name, 'customers');
  assert.equal(m.viewCount, 1);
  assert.deepEqual(m.pins, [{ column: 'id', value: '1' }]);
  assert.equal(m.nav, 1);
  assert.deepEqual(m.navFocus, { r: 0, c: 0 });
  r = reply(s.handle({ type: 'fkTargets', hostReq: 3, row: 0, col: 0, want: 'children', version: s.version }));
  assert.deepEqual(r.targets.map(t => [t.table, t.count]), [['orders', 2]]);
  s.handle({ type: 'fkOpen', hostReq: 4, target: r.targets[0], focus: { r: 0, c: 0 } });
  assert.equal(s.viewCount, 2);
  // composite key: items(order_id, line) <- notes
  s.handle({ type: 'openTable', name: 'notes' });
  r = reply(s.handle({ type: 'fkTargets', hostReq: 5, row: 0, col: 1, want: 'parent', version: s.version }));
  assert.deepEqual(r.targets[0].cols, ['order_id', 'line']);
  out = s.handle({ type: 'fkOpen', hostReq: 6, target: r.targets[0], focus: { r: 0, c: 1 } });
  assert.equal(meta(out).viewCount, 1);
  assert.equal(s.handle({ type: 'getRows', reqId: 1, start: 0, count: 5 })[0].rows[0].cells[2], 'B', 'items row (1, 2) is the one the note points to');
  // Back x3: notes (the view before the last jump; opening notes from the list was not a jump), customers pinned to
  // id 1 with its row in focus, then orders with every row
  m = meta(s.handle({ type: 'fkBack' }));
  assert.equal(m.source.name, 'notes');
  assert.deepEqual(m.navFocus, { r: 0, c: 1 });
  m = meta(s.handle({ type: 'fkBack' }));
  assert.equal(m.source.name, 'customers');
  assert.deepEqual(m.pins, [{ column: 'id', value: '1' }]);
  assert.deepEqual(m.navFocus, { r: 0, c: 0 });
  m = meta(s.handle({ type: 'fkBack' }));
  assert.equal(m.source.name, 'orders');
  assert.equal(m.pins, null);
  assert.equal(m.viewCount, 5);
  assert.deepEqual(s.handle({ type: 'fkBack' }), [], 'nothing left to go back to');
  // exact keys
  s.handle({ type: 'openTable', name: 'uses' });
  r = reply(s.handle({ type: 'fkTargets', hostReq: 7, row: 0, col: 0, want: 'all', version: s.version }));
  assert.deepEqual(r.targets.map(t => [t.table, t.count]).sort(), [['bigs', 1], ['codes', 1]]);
  out = s.handle({ type: 'fkOpen', hostReq: 8, target: r.targets.find(t => t.table === 'codes'), focus: { r: 0, c: 1 } });
  assert.equal(meta(out).viewCount, 1, "'007' finds '007', not '7'");
  s.handle({ type: 'fkBack' });
  out = s.handle({ type: 'fkOpen', hostReq: 9, target: r.targets.find(t => t.table === 'bigs'), focus: { r: 0, c: 2 } });
  assert.equal(meta(out).viewCount, 1, '9007199254740993 does not find 9007199254740992');
  assert.equal(s.handle({ type: 'getRows', reqId: 2, start: 0, count: 1 })[0].rows[0].cells[1], 'big');
  // a reload (new session from the file) keeps the pinned key
  const st = s.state();
  const s2 = openSession(SQL, shopBytes());
  assert.equal(meta(s2.restore(st)).viewCount, 1);
  // unpin is free and shows every row
  assert.equal(meta(s.handle({ type: 'fkUnpin' })).viewCount, 2);
});

test('session: NULL keys, missing parents and a changed view lead nowhere', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'orders' });
  let r = reply(s.handle({ type: 'fkTargets', hostReq: 1, row: 3, col: 1, want: 'parent', version: s.version }));
  assert.deepEqual(r.targets.map(t => [t.isNull, t.count]), [[true, 0]]);
  r = reply(s.handle({ type: 'fkTargets', hostReq: 2, row: 4, col: 1, want: 'parent', version: s.version }));
  assert.deepEqual(r.targets.map(t => [t.isNull, t.count]), [[false, 0]]);
  r = reply(s.handle({ type: 'fkTargets', hostReq: 3, row: 0, col: 2, want: 'parent', version: s.version }));
  assert.deepEqual(r.targets, [], 'total is not a key column');
  r = reply(s.handle({ type: 'fkTargets', hostReq: 4, row: 0, col: 1, want: 'parent', version: s.version - 1 }));
  assert.equal(r.ok, false);
  s.handle({ type: 'runSql', sql: 'select * from orders' });
  r = reply(s.handle({ type: 'fkTargets', hostReq: 5, row: 0, col: 1, want: 'parent', version: s.version }));
  assert.equal(r.ok, false, 'query results have no keys to follow');
});

test('session: the automatic first-table open does not replace a .sql run that reached a new tab first', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'sqlBatch', hostReq: 1, statements: [{ sql: 'select 7 as seven', line: 0 }] });
  const out = s.handle({ type: 'openTable', name: 'customers', auto: true });
  assert.equal(meta(out).source.kind, 'query');
  assert.equal(meta(s.handle({ type: 'openTable', name: 'customers' })).source.name, 'customers', 'a click still opens it');
});

test('protocol: the webview can ask for a jump and for free Back/Unpin/result switching, never for a run or a jump by itself', () => {
  assert.deepEqual(validateWebviewMessage({ type: 'fkParent', row: 1, col: 2, version: 3 }), { type: 'fkParent', row: 1, col: 2, version: 3 });
  assert.deepEqual(validateWebviewMessage({ type: 'fkChildren', row: 1, col: 0, version: 3 }), { type: 'fkChildren', row: 1, col: 0, version: 3 });
  assert.equal(validateWebviewMessage({ type: 'fkParent', row: -1, col: 2, version: 3 }), null);
  for (const t of ['sqlBatch', 'fkTargets', 'fkOpen', 'sqlSchema', 'hostReply']) assert.equal(validateWebviewMessage({ type: t, statements: [{ sql: 'select 1' }], target: {} }), null, t);
  assert.deepEqual(validateWebviewMessage({ type: 'showResult', index: 2 }), { type: 'showResult', index: 2 });
  assert.deepEqual(validateWebviewMessage({ type: 'focus', row: null }), { type: 'focus', row: null, col: null, version: null });
  assert.deepEqual(validateWebviewMessage({ type: 'openTable', name: 'a', auto: true }), { type: 'openTable', name: 'a', auto: true });
  assert.deepEqual(validateWebviewMessage({ type: 'openTable', name: 'a', auto: 'yes' }), { type: 'openTable', name: 'a' });
  assert.deepEqual(validateWebviewMessage({ type: 'runSql', sql: 'select 1' }), { type: 'runSql', sql: 'select 1' }, 'the free SQL box message is unchanged');
});

// ---------------------------------------------------------------- host flows with the real counter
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
function setup({ isPro = false, docs = {}, dbs = ['file:///w/shop.db', 'file:///w/b.db'], script = {} } = {}) {
  const sc = Object.assign({ docs: new Map() }, script);
  const v = fakeVscode(sc);
  for (const [u, text] of Object.entries(docs)) sc.docs.set(u, doc(u, text));
  const ctx = fakeContext();
  const lic = fakeLicense(isPro);
  const pro = createPro({ vscode: v, context: ctx, license: lic });
  const tabs = dbs.map(u => realTab(u));
  const T = tabsOf(tabs);
  const sqlFiles = createSqlFiles({ vscode: v, context: ctx, pro, tabs: T });
  const fk = createFkNav({ vscode: v, pro, tabs: T });
  return { v, sc, ctx, lic, pro, tabs, sqlFiles, fk, doc: u => sc.docs.get(u) };
}
const runOn = async (env, uri, offset) => env.sqlFiles.run('statement', { uri, offset: offset || 0 });
const pickFirstDb = items => items.find(i => i.uri && String(i.uri) === 'file:///w/shop.db');

test('Run SQL from .sql files: 1 free try, then the Pro panel (only on the click); .sql file A then file B asks; A again asks', async () => {
  const A = 'file:///w/a.sql';
  const B = 'file:///w/b.sql';
  const env = setup({ docs: { [A]: 'select * from customers where id = :id;\nselect 2;', [B]: 'select * from orders;' }, script: { pick: pickFirstDb, input: () => '1' } });
  assert.equal(env.pro.triesLeft('sqlFiles'), 1);
  assert.equal(await runOn(env, A), true, 'run 1 on file A completes');
  assert.equal(env.lic.asked.length, 0, 'no panel during the free try');
  assert.equal(env.tabs[0].session.viewCount, 1, 'the result is in the grid (:id = 1)');
  assert.equal(env.pro.triesLeft('sqlFiles'), 0);
  assert.deepEqual(env.ctx.g.get(TRIES_KEY), { sqlFiles: 1 });
  assert.match(env.v.shown.status[0], /Run SQL from \.sql files is a Zovo Pro tool\. Free try 1 of 1 used, that was the last one/);
  const sentBefore = env.tabs[0].sent.length;
  assert.equal(await runOn(env, B), false, 'file B: the Pro panel');
  assert.equal(env.lic.asked.length, 1);
  assert.equal(env.lic.asked[0][0], 'Run SQL from .sql files');
  assert.equal(env.lic.asked[0][1].toolId, 'sqlFiles');
  assert.equal(await runOn(env, A), false, 'file A again: the Pro panel too');
  assert.equal(env.lic.asked.length, 2);
  assert.equal(env.tabs[0].sent.length, sentBefore, 'nothing ran after the free try');
  assert.equal(await env.sqlFiles.run('file', { uri: A }), false, 'Run file is the same tool');
  assert.equal(await env.sqlFiles.runFileOn(env.tabs[1].uri), false, 'and so is the Pro tools row on another database');
  assert.equal(env.lic.asked.length, 4);
});

test('Run SQL from .sql files: Escape at the database pick or a parameter, Cancel at the editing question, an error or no statement use no try', async () => {
  const A = 'file:///w/a.sql';
  let answer;
  const env = setup({ docs: { [A]: 'select * from customers where id = ?;\ninsert into customers values (9, :n);\nselect * from nope;\n-- only a comment' }, script: { pick: items => (answer === 'esc-db' ? undefined : pickFirstDb(items)), input: () => (answer === 'esc-param' ? undefined : '5'), warn: () => (answer === 'cancel-edit' ? undefined : 'Enable editing and run') } });
  const text = env.doc(A).text;
  answer = 'esc-db';
  assert.equal(await runOn(env, A), false);
  answer = 'esc-param';
  assert.equal(await runOn(env, A), false);
  answer = 'cancel-edit';
  assert.equal(await runOn(env, A, text.indexOf('insert')), false);
  assert.equal(env.tabs[0].editing, false);
  answer = '';
  assert.equal(await runOn(env, A, text.indexOf('nope')), false, 'an error');
  assert.match(env.v.shown.error[0], /a\.sql, line 3: no such table: nope/);
  assert.equal(await runOn(env, A, text.indexOf('only')), false, 'no statement here');
  assert.equal(env.pro.triesLeft('sqlFiles'), 1, 'still 1 free try');
  assert.equal(env.lic.asked.length, 0);
  // the write runs after "Enable editing and run", staged, and uses the try
  assert.equal(await runOn(env, A, text.indexOf('insert')), true);
  assert.equal(env.tabs[0].editing, true);
  assert.equal(Number(env.tabs[0].session.one('select count(*) from customers where id = 9')), 1);
  assert.equal(env.pro.triesLeft('sqlFiles'), 0);
});

test('Run SQL from .sql files: the pick is remembered per file, parameters remember their last value, the run is one use', async () => {
  const A = 'file:///w/a.sql';
  const titles = [];
  const env = setup({ isPro: true, docs: { [A]: 'select :x, :x, ?;\nselect * from orders where id = :x;' }, script: { pick: pickFirstDb, input: o => { titles.push([o.title, o.value]); return '3'; } } });
  assert.equal(await env.sqlFiles.run('file', { uri: A }), true);
  assert.deepEqual(titles, [['Value for :x', ''], ['Value for ?2 in the statement on line 1', '']], ':x asked once for the whole file');
  assert.equal(String(env.sqlFiles.boundTo(env.doc(A))), 'file:///w/shop.db');
  assert.equal(env.v.shown.picks.length, 1);
  assert.equal(await env.sqlFiles.run('file', { uri: A }), true);
  assert.equal(env.v.shown.picks.length, 1, 'the database is not asked again');
  assert.deepEqual(titles.slice(2), [['Value for :x', '3'], ['Value for ?2 in the statement on line 1', '3']], 'last values come back');
  const res = env.tabs[0].session.resultsInfo();
  assert.deepEqual(res.items.map(i => i.rows), [1, 1]);
});

test('Run SQL from .sql files: Pro on never asks; completion appears only after a run and never uses a try or asks', async () => {
  const A = 'file:///w/a.sql';
  const env0 = setup({ docs: { [A]: 'select * from customers;' }, script: { pick: pickFirstDb } });
  const d = env0.doc(A);
  const pos = { line: 0, character: 7 };
  assert.equal(env0.sqlFiles.completer.provideCompletionItems(d, pos), undefined, 'nothing before a run');
  assert.equal(env0.lic.asked.length, 0);
  assert.equal(await runOn(env0, A), true);
  const list = env0.sqlFiles.completer.provideCompletionItems(d, pos);
  assert.ok(list.items.some(i => i.label === 'customers'));
  assert.ok(list.items.some(i => i.label === 'name' && /customers\.name TEXT/.test(i.detail)));
  for (let i = 0; i < 5; i++) env0.sqlFiles.completer.provideCompletionItems(d, pos);
  assert.equal(env0.lic.asked.length, 0, 'completion never opens the panel');
  assert.deepEqual(env0.ctx.g.get(TRIES_KEY), { sqlFiles: 1 }, 'completion never uses a try');
  const lens = env0.sqlFiles.lenses.provideCodeLenses(d);
  assert.deepEqual(lens.map(l => l.command.title), ['$(run-all) Run file on shop.db', '$(database) Change database', '$(play) Run on shop.db']);
  // Pro on: many runs, never a panel, nothing counted
  const env = setup({ isPro: true, docs: { [A]: 'select 1;' }, script: { pick: pickFirstDb } });
  for (let i = 0; i < 4; i++) assert.equal(await runOn(env, A), true);
  assert.equal(env.lic.asked.length, 4, 'with Pro on, requirePro is only the key check of the module (no dialog)');
  assert.equal(env.ctx.g.get(TRIES_KEY), undefined, 'Pro on counts nothing');
  // an unbound file: one lens that only picks a database (no run)
  const env2 = setup({ docs: { [A]: 'select 1;\nselect 2;' } });
  assert.deepEqual(env2.sqlFiles.lenses.provideCodeLenses(env2.doc(A)).map(l => l.command.command), ['sqliteTableViewer.sqlFile.pickDb']);
});

test('Follow foreign keys: 1 free try, then the Pro panel; table A then table B asks; A again asks; Back stays free', async () => {
  const env = setup({ script: { pick: items => items[0] } });
  const tab = env.tabs[0];
  tab.session.handle({ type: 'openTable', name: 'orders' });
  const at = (row, col) => ({ row, col, version: tab.session.version });
  assert.equal(await env.fk.follow(tab, 'parent', at(0, 1)), true, 'orders -> customers');
  assert.equal(tab.session.source.name, 'customers');
  assert.equal(env.pro.triesLeft('fkNav'), 0);
  assert.equal(env.lic.asked.length, 0);
  assert.match(env.v.shown.status[0], /Follow foreign keys is a Zovo Pro tool\. Free try 1 of 1 used/);
  // B: another table, another database tab
  const tabB = env.tabs[1];
  tabB.session.handle({ type: 'openTable', name: 'notes' });
  assert.equal(await env.fk.follow(tabB, 'parent', { row: 0, col: 1, version: tabB.session.version }), false);
  assert.equal(env.lic.asked.length, 1);
  assert.equal(env.lic.asked[0][0], 'Follow foreign keys');
  assert.equal(tabB.session.source.name, 'notes', 'no jump');
  // free Back in A, then A again asks
  tab.session.handle({ type: 'fkBack' });
  assert.equal(tab.session.source.name, 'orders');
  assert.equal(await env.fk.follow(tab, 'children', { row: 0, col: 0, version: tab.session.version }), false);
  assert.equal(await env.fk.command(tab.uri), false, 'the row / palette command asks too');
  assert.equal(env.lic.asked.length, 3);
  assert.equal(tab.session.source.name, 'orders');
});

test('Follow foreign keys: Escape in the list, a NULL key, a missing parent, no key column or no focus use no try; Pro on never asks', async () => {
  let pickIt = false;
  const env = setup({ script: { pick: items => (pickIt ? items[0] : undefined) } });
  const tab = env.tabs[0];
  tab.session.handle({ type: 'openTable', name: 'uses' });
  const v = () => tab.session.version;
  assert.equal(await env.fk.follow(tab, 'all', { row: 0, col: 0, version: v() }), false, 'Escape in the list of 2');
  tab.session.handle({ type: 'openTable', name: 'orders' });
  assert.equal(await env.fk.follow(tab, 'parent', { row: 3, col: 1, version: v() }), false, 'NULL key');
  assert.match(env.v.shown.info.pop(), /is NULL in this row/);
  assert.equal(await env.fk.follow(tab, 'parent', { row: 4, col: 1, version: v() }), false, 'missing parent');
  assert.match(env.v.shown.info.pop(), /No row in customers has id = 99/);
  assert.equal(await env.fk.follow(tab, 'parent', { row: 0, col: 2, version: v() }), false, 'not a key column');
  assert.equal(await env.fk.command(tab.uri), false, 'no cell selected yet');
  assert.match(env.v.shown.info.pop(), /Click a cell/);
  assert.equal(env.pro.triesLeft('fkNav'), 1);
  assert.equal(env.lic.asked.length, 0);
  // the palette/row path uses the focus the webview sent
  pickIt = true;
  tab.focus = { row: 0, col: 1, version: v() };
  assert.equal(await env.fk.command(tab.uri), true);
  assert.equal(env.pro.triesLeft('fkNav'), 0);
  // Pro on
  const envP = setup({ isPro: true, script: { pick: items => items[0] } });
  const t = envP.tabs[0];
  t.session.handle({ type: 'openTable', name: 'orders' });
  for (let i = 0; i < 3; i++) {
    assert.equal(await envP.fk.follow(t, 'parent', { row: 0, col: 1, version: t.session.version }), true);
    t.session.handle({ type: 'fkBack' });
  }
  assert.equal(envP.ctx.g.get(TRIES_KEY), undefined);
});

// ---------------------------------------------------------------- wiring
test('wiring: TOOLS, Pro tools row, Zovo Pro tab, palette commands with (Pro) and the same when clause, menus, setting', () => {
  assert.deepEqual(Object.keys(TOOLS), ['compare', 'erd', 'exportAll', 'sqlFiles', 'fkNav', 'sqlScript', 'batchEdit']); // PRO8 adds sqlScript; PRO7B adds batchEdit
  for (const id of ['sqlFiles', 'fkNav']) {
    assert.ok(TOOLS[id].name && TOOLS[id].detail, id);
    assert.ok(ROW.some(t => t.id === id), `${id} in the Pro tools row`);
    assert.ok(config.pro_info.tools.some(t => t.id === id && t.title && t.line), `${id} in the Zovo Pro tab`);
  }
  assert.equal(config.pro_info.triesKey, TRIES_KEY);
  assert.equal(pkg.version, '0.4.18'); // REACH2 (was 0.4.17) // PRO7B (was 0.4.15); CONV6 (was 0.4.12); BIZ1 (was 0.4.11); CONV4 (was 0.4.10)
  const cmds = new Map(pkg.contributes.commands.map(c => [c.command, c]));
  const pal = pkg.contributes.menus.commandPalette;
  for (const id of ['sqliteTableViewer.sqlFile.runStatement', 'sqliteTableViewer.sqlFile.runFile', 'sqliteTableViewer.followForeignKeys']) {
    assert.match(cmds.get(id).title, /\(Pro(, 1 free try)?\)$/, id); // REACH2: the tool's palette entries say "(Pro, 1 free try)"
    // REACH2: Run SQL Statement shows in the palette only in a .sql editor (one palette entry per tool elsewhere)
    assert.ok(pal.some(m => m.command === id && m.when === (id.endsWith('runStatement') ? 'editorLangId == sql && ' : '') + 'sqliteTableViewer.proVisible'), id);
  }
  for (const id of ['sqliteTableViewer.zovoPro.sqlFiles', 'sqliteTableViewer.zovoPro.fkNav', 'sqliteTableViewer.runSqlFileOnDatabase']) assert.ok(pal.some(m => m.command === id && m.when === 'false'), id);
  assert.equal(cmds.get('sqliteTableViewer.zovoPro.sqlFiles').title, 'Zovo Pro: Run .sql Files on the Database');
  assert.ok(pkg.contributes.menus['editor/context'].every(m => /editorLangId == sql/.test(m.when) && /proVisible/.test(m.when)));
  assert.equal(pkg.contributes.configuration.properties['sqliteTableViewer.sqlFileCodeLens'].default, true);
  // the gates: allow() before the work and spend() after it, in the tool modules only
  for (const [file, tool] of [['src/sqlFiles.js', 'TOOL'], ['src/fkNav.js', 'TOOL']]) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(src.indexOf(`pro.allow(${tool})`) > 0 && src.lastIndexOf(`pro.spend(${tool})`) > src.indexOf(`pro.allow(${tool})`), file);
  }
  const ext = fs.readFileSync(path.join(root, 'src/extension.js'), 'utf8');
  assert.ok(!/allow\(/.test(ext) && !/spend\(/.test(ext), 'the viewer itself never asks for Pro');
  assert.ok(/if \(msg\.type === 'runSql'\) \{/.test(ext), 'the free SQL box path is still there, with no gate');
  // completion and CodeLens code paths never call allow/spend
  const sf = fs.readFileSync(path.join(root, 'src/sqlFiles.js'), 'utf8');
  const comp = sf.slice(sf.indexOf('const completer'), sf.indexOf('let item = null'));
  assert.ok(!/allow|spend/.test(comp), 'completion and status never touch the tries');
  const editing = fs.readFileSync(path.join(root, 'src/core/editing.js'), 'utf8');
  assert.match(editing, /A NOT NULL foreign key column gets the first existing parent key/, 'the parent-key help while editing stays free (not gated)');
});

test('wiring: README first screen, the free and Pro table and the CHANGELOG name both tools', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const top = readme.slice(0, readme.indexOf('## More about it'));
  assert.match(top, /\.sql files/);
  assert.match(top, /foreign keys/);
  assert.match(readme, /\| Run SQL from \.sql files \(Pro\) \|/);
  assert.match(readme, /\| Follow foreign keys \(Pro\) \|/);
  assert.match(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), /^## 0\.4\.9[\s\S]*Run SQL from \.sql files[\s\S]*Follow foreign keys/m);
});
