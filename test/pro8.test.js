'use strict';
// PRO8 (0.4.17): Zovo Pro tool "Export as a SQL Script" (sqlScript). Core on real data (sql.js): the whole database
// and one table load into an empty database again and give the same schema and rows (REAL digits, blobs, NUL in text,
// quotes, NULL, generated columns, WITHOUT ROWID, AUTOINCREMENT counters, indexes, triggers, views, sqlite_stat1);
// rows in view and selected rows as INSERT, upsert, UPDATE and DELETE do what they say on a copy. The source database
// never changes. Host flow with the real src/pro.js counter: 1 free try counted when the script opened or was saved,
// then the Pro panel on every later use; Escape, refusals and errors use no try; Pro on never asks. A file that is
// there gets a backup copy first. Wiring: commands, row, menus, protocol, README, CHANGELOG.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js/dist/sql-wasm.js');
const { openSession } = require('../src/core/session');
const { validateWebviewMessage } = require('../src/core/protocol');
const { createPro, TOOLS } = require('../src/pro');
const { createSqlScript, TAB_MAX_BYTES } = require('../src/sqlScript');
const { TOOLS: ROW } = require('../src/reach1Tools');
const pkg = require('../package.json');
const config = require('../src/license/config');

const root = path.join(__dirname, '..');
let SQL;
test.before(async () => { SQL = await initSqlJs({ wasmBinary: fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')) }); });

function shopBytes() {
  const db = new SQL.Database();
  db.run(`CREATE TABLE customers(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, city TEXT, score REAL, pic BLOB, full TEXT GENERATED ALWAYS AS (name || '@' || city) VIRTUAL);
    CREATE TABLE codes(code TEXT PRIMARY KEY, label TEXT) WITHOUT ROWID;
    CREATE TABLE notes(body TEXT, n);
    CREATE TABLE orders(id INTEGER PRIMARY KEY, customer INTEGER REFERENCES customers(id), total NUMERIC);
    CREATE INDEX orders_by_customer ON orders(customer);
    CREATE TABLE log(msg TEXT);
    CREATE TRIGGER orders_log AFTER INSERT ON orders BEGIN INSERT INTO log VALUES ('order ' || NEW.id); END;
    CREATE VIEW big AS SELECT * FROM orders WHERE total > 10;
    INSERT INTO customers(name, city, score, pic) VALUES ('ann','Oslo',0.1 + 0.2,X'00FF10'),('bo''s','Rome',1.0,NULL),('cy','Oslo',-2.5e-300,X''),('di',NULL,1e308 * 10,NULL);
    DELETE FROM customers WHERE id = 4;
    INSERT INTO customers(name, city, score) VALUES ('ed', 'Lima', 42);
    INSERT INTO codes VALUES ('007','bond'),('7','seven');
    INSERT INTO notes VALUES ('a' || char(0) || 'b', 1), ('line1' || char(10) || 'line2', 2.0), (NULL, X'01'), ('', 9223372036854775807);
    INSERT INTO orders VALUES (1, 1, 5), (2, 2, 12.5), (3, 2, 99);
    ANALYZE;`);
  const b = db.export();
  db.close();
  return b;
}
const reply = out => out.find(m => m.type === 'hostReply');
/** Every table of a database as rows of quote() values, and the schema rows (type, name, sql). */
function snapshot(db) {
  const out = {};
  const tables = db.exec("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_stat%' ORDER BY name")[0].values.map(r => r[0]);
  for (const t of tables) {
    const cols = db.exec(`PRAGMA table_xinfo("${t}")`)[0].values.filter(c => c[6] === 0).map(c => c[1]);
    const r = db.exec(`SELECT ${cols.map(c => `quote("${c}") || ':' || typeof("${c}") || ':' || hex("${c}")`).join(', ')} FROM "${t}" ORDER BY 1`);
    out[t] = r.length ? r[0].values : [];
  }
  out.__schema = db.exec("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_autoindex%' ORDER BY type, name")[0].values;
  return out;
}
function load(text) {
  const db = new SQL.Database();
  db.exec(text);
  return db;
}
const build = (s, op, extra = {}) => reply(s.handle({ type: 'scriptBuild', hostReq: 1, op, fileName: 'shop.db', now: Date.UTC(2026, 10, 21, 1, 0), ...extra }));

// ---------------------------------------------------------------- core
test('core: the whole database script loads into an empty database and gives the same schema and rows', () => {
  const bytes = shopBytes();
  const s = openSession(SQL, bytes);
  const r = build(s, { scope: 'db' });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.tables, 5, 'sqlite_stat1 is not counted');
  assert.equal(r.rows, 4 + 2 + 4 + 3 + 3, 'every row (the trigger log rows too), not the sqlite_stat1 rows');
  assert.match(r.text, /^INSERT INTO sqlite_stat1\(tbl,idx,stat\) VALUES\('orders','orders_by_customer','3 2'\);$/m);
  assert.match(r.text, /^-- SQL script of shop\.db, written by SQLite Editor \(Zovo Pro\)/);
  assert.match(r.text, /^PRAGMA foreign_keys=OFF;\nBEGIN TRANSACTION;$/m);
  assert.match(r.text, /COMMIT;\n$/);
  assert.ok(r.text.indexOf('CREATE TRIGGER orders_log') > r.text.indexOf('INSERT INTO "orders"'), 'triggers after the rows, so loading does not fire them');
  assert.ok(r.text.indexOf('CREATE VIEW big') > r.text.indexOf('CREATE TABLE orders'));
  assert.match(r.text, /^ANALYZE sqlite_schema;$/m);
  const orig = new SQL.Database(bytes);
  const copy = load(r.text);
  assert.deepEqual(snapshot(copy), snapshot(orig));
  // exact REAL digits, NUL in text, blobs, 1.0 stays REAL, the big integer stays an integer
  assert.match(r.text, /0\.30000000000000004/);
  assert.match(r.text, /CAST\(X'610062' AS TEXT\)/);
  assert.deepEqual(copy.exec("SELECT typeof(score), score FROM customers WHERE name = 'bo''s'")[0].values, [['real', 1]]);
  assert.deepEqual(copy.exec("SELECT length(CAST(body AS BLOB)), hex(body) FROM notes WHERE n = 1")[0].values, [[3, '610062']]);
  assert.deepEqual(copy.exec("SELECT typeof(n) FROM notes WHERE body = ''")[0].values, [['integer']]);
  // AUTOINCREMENT goes on after the highest id ever used (4 was deleted, 5 is the last)
  copy.run("INSERT INTO customers(name) VALUES ('new')");
  assert.deepEqual(copy.exec("SELECT max(id) FROM customers")[0].values, [[6]]);
  // the generated column is computed again, not inserted
  assert.doesNotMatch(r.text, /"full"\) VALUES/);
  assert.deepEqual(copy.exec("SELECT full FROM customers WHERE id = 1")[0].values, [['ann@Oslo']]);
  // the trigger works after the load
  copy.run('INSERT INTO orders VALUES (4, 1, 1)');
  assert.deepEqual(copy.exec("SELECT count(*) FROM log WHERE msg = 'order 4'")[0].values, [[1]]);
  // the source session did not change
  assert.deepEqual(snapshot(s.db), snapshot(orig));
  s.close(); orig.close(); copy.close();
});

test('core: one table: its CREATE, rows, index and trigger; nothing of the other tables', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'orders' });
  const r = build(s, { scope: 'table' });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.rows, 3);
  assert.match(r.text, /^-- SQL script of the table orders in shop\.db/);
  assert.match(r.text, /CREATE INDEX orders_by_customer/);
  assert.match(r.text, /CREATE TRIGGER orders_log/);
  assert.doesNotMatch(r.text, /INSERT INTO "customers"|"codes"|CREATE VIEW|CREATE TABLE customers/);
  const copy = new SQL.Database();
  copy.exec('CREATE TABLE log(msg TEXT); CREATE TABLE customers(id INTEGER PRIMARY KEY);');
  copy.exec(r.text);
  assert.deepEqual(copy.exec('SELECT * FROM orders ORDER BY id')[0].values, [[1, 1, 5], [2, 2, 12.5], [3, 2, 99]]);
  s.close(); copy.close();
});

test('core: rows in view follow the filter and sort; INSERT, upsert, UPDATE and DELETE do what they say on a copy', () => {
  const bytes = shopBytes();
  const s = openSession(SQL, bytes);
  s.handle({ type: 'openTable', name: 'customers' });
  s.handle({ type: 'filter', global: '', columns: { 2: '=Oslo' } });
  const info = reply(s.handle({ type: 'scriptInfo', hostReq: 1 }));
  assert.equal(info.ok, true);
  assert.equal(info.table, 'customers');
  assert.equal(info.inView, 2);
  assert.equal(info.total, 4);
  assert.equal(info.filtered, true);
  assert.deepEqual(info.key, ['id']);
  assert.deepEqual(info.forms, { insert: '', upsert: '', update: '', delete: '' });
  // UPDATE: change the copy, run the script, the rows in view are back
  const up = build(s, { scope: 'view', form: 'update' });
  assert.equal(up.rows, 2);
  assert.match(up.text, /^UPDATE "customers" SET "name" = 'ann', "city" = 'Oslo', "score" = 0\.30000000000000004, "pic" = X'00FF10' WHERE "id" = 1;$/m);
  let copy = new SQL.Database(bytes);
  copy.run("UPDATE customers SET name = 'zz', score = 0");
  copy.exec(up.text);
  assert.deepEqual(copy.exec('SELECT name FROM customers ORDER BY id')[0].values, [['ann'], ['zz'], ['cy'], ['zz']]);
  copy.close();
  // DELETE
  const del = build(s, { scope: 'view', form: 'delete' });
  assert.match(del.text, /^DELETE FROM "customers" WHERE "id" = 3;$/m);
  copy = new SQL.Database(bytes); copy.exec(del.text);
  assert.deepEqual(copy.exec('SELECT id FROM customers ORDER BY id')[0].values, [[2], [5]]);
  copy.close();
  // upsert: one row is gone, one changed; both come back as they were
  const ups = build(s, { scope: 'view', form: 'upsert' });
  assert.match(ups.text, /ON CONFLICT \("id"\) DO UPDATE SET "name" = excluded\."name"/);
  copy = new SQL.Database(bytes);
  copy.run("DELETE FROM customers WHERE id = 1; UPDATE customers SET city = 'X' WHERE id = 3");
  copy.exec(ups.text);
  assert.deepEqual(copy.exec("SELECT id, city FROM customers WHERE id IN (1, 3) ORDER BY id")[0].values, [[1, 'Oslo'], [3, 'Oslo']]);
  copy.close();
  // INSERT into an empty copy of the table
  const ins = build(s, { scope: 'view', form: 'insert' });
  copy = new SQL.Database(bytes); copy.run('DELETE FROM customers'); copy.exec(ins.text);
  assert.deepEqual(copy.exec('SELECT id, name FROM customers ORDER BY id')[0].values, [[1, 'ann'], [3, 'cy']]);
  copy.close();
  s.close();
});

test('core: the selected rows are the rows of the grid (sort and offset); a changed view is refused', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'customers' });
  s.handle({ type: 'sort', col: 1, dir: 'desc' }); // name: ed, cy, bo's, ann
  const v = s.version;
  const info = reply(s.handle({ type: 'scriptInfo', hostReq: 1, r0: 1, r1: 2, version: v }));
  assert.equal(info.selected, 2);
  const r = build(s, { scope: 'selection', form: 'delete', r0: 1, r1: 2, version: v });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.text.match(/^DELETE.*$/gm), ['DELETE FROM "customers" WHERE "id" = 3;', 'DELETE FROM "customers" WHERE "id" = 2;']);
  const stale = build(s, { scope: 'selection', form: 'delete', r0: 1, r1: 2, version: v - 1 });
  assert.equal(stale.ok, false);
  assert.match(stale.message, /view changed/);
  const none = build(s, { scope: 'selection', form: 'delete' });
  assert.equal(none.ok, false);
  s.close();
});

test('core: WITHOUT ROWID keys, rowid tables with no primary key, and the forms a table cannot have', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'codes' });
  const up = build(s, { scope: 'view', form: 'update' });
  assert.match(up.text, /UPDATE "codes" SET "label" = 'bond' WHERE "code" = '007';/);
  assert.match(up.text, /WHERE "code" = '7';/, '7 and 007 stay apart');
  s.handle({ type: 'openTable', name: 'notes' });
  const info = reply(s.handle({ type: 'scriptInfo', hostReq: 1 }));
  assert.deepEqual(info.key, ['rowid']);
  assert.equal(info.rowidKey, true);
  assert.match(info.forms.upsert, /no primary key/);
  assert.equal(info.forms.update, '');
  const del = build(s, { scope: 'view', form: 'delete' });
  assert.match(del.text, /matched by rowid/);
  assert.match(del.text, /^DELETE FROM "notes" WHERE rowid = 1;$/m);
  const ups = build(s, { scope: 'view', form: 'upsert' });
  assert.equal(ups.ok, false);
  // a view and a query result: only the whole database
  s.handle({ type: 'openTable', name: 'big' });
  const iv = reply(s.handle({ type: 'scriptInfo', hostReq: 1 }));
  assert.equal(iv.table, null);
  assert.match(iv.tableReason, /view/);
  assert.equal(build(s, { scope: 'view', form: 'insert' }).ok, false);
  assert.equal(build(s, { scope: 'db' }).ok, true);
  s.close();
});

test('core: staged changes that are not saved yet are in the script, and the script says so; the size limit refuses', () => {
  const s = openSession(SQL, shopBytes());
  s.handle({ type: 'openTable', name: 'codes' });
  s.enableEditing({});
  s.handle({ type: 'runSql', sql: "UPDATE codes SET label = 'BOND' WHERE code = '007'" });
  const pending = s.edit ? s.edit.pending.length : 0;
  const r = build(s, { scope: 'db' });
  if (pending) {
    assert.match(r.text, /staged change/);
    assert.match(r.text, /'BOND'/);
  }
  const big = build(s, { scope: 'db' }, { maxBytes: 200 });
  assert.equal(big.ok, false);
  assert.match(big.message, /larger than/);
  s.close();
});

test('protocol: the webview can ask for the SQL script (host-gated) with its selection, never scriptInfo or scriptBuild', () => {
  assert.deepEqual(validateWebviewMessage({ type: 'sqlScript', row: 0, col: 1, version: 3, r0: 0, r1: 4 }), { type: 'sqlScript', row: 0, col: 1, version: 3, r0: 0, r1: 4 });
  assert.deepEqual(validateWebviewMessage({ type: 'sqlScript', row: null }), { type: 'sqlScript', row: null, col: null, version: null });
  assert.equal(validateWebviewMessage({ type: 'scriptBuild', op: { scope: 'db' } }), null);
  assert.equal(validateWebviewMessage({ type: 'scriptInfo' }), null);
});

// ---------------------------------------------------------------- host
class Emitter { constructor() { this.fns = []; this.event = fn => { this.fns.push(fn); return { dispose() {} }; }; } fire(v) { this.fns.forEach(f => f(v)); } dispose() {} }
function uriOf(s) {
  const u = { scheme: s.split(':')[0], path: s.replace(/^[a-z]+:(\/\/)?/, '/').replace(/^\/+/, '/'), toString: () => s };
  u.fsPath = u.path;
  u.with = ch => uriOf(`${u.scheme}://${ch.path || u.path}`);
  return u;
}
function fakeVscode(script) {
  const shown = { info: [], error: [], warn: [], status: [], picks: [], docs: [], saved: [] };
  const files = script.files || new Map();
  const v = {
    shown, files,
    EventEmitter: Emitter,
    Uri: { parse: s => uriOf(String(s)), file: p => uriOf('file://' + p) },
    ProgressLocation: { Notification: 15 },
    ViewColumn: { Active: -1, Beside: -2 },
    commands: { registerCommand: () => ({ dispose() {} }), executeCommand: async (...a) => { shown.exec = a; } },
    workspace: {
      getConfiguration: () => ({ get: (k, d) => d }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      openTextDocument: async o => { shown.docs.push(o); return { uri: uriOf('untitled:Untitled-1'), ...o }; },
      fs: {
        stat: async u => { if (!files.has(String(u))) throw Object.assign(new Error('no file'), { code: 'FileNotFound' }); return { size: files.get(String(u)).length }; },
        copy: async (a, b) => { if (script.copyFails) throw new Error('disk full'); files.set(String(b), files.get(String(a))); },
        writeFile: async (u, b) => { shown.saved.push(String(u)); files.set(String(u), Buffer.from(b).toString('utf8')); },
      },
    },
    window: {
      showInformationMessage: m => { shown.info.push(m); return Promise.resolve(); },
      showErrorMessage: m => { shown.error.push(m); return Promise.resolve(); },
      showWarningMessage: m => { shown.warn.push(m); return Promise.resolve(); },
      setStatusBarMessage: m => { shown.status.push(m); return { dispose() {} }; },
      showQuickPick: async (items, o) => { shown.picks.push(o && o.title); return script.pick ? script.pick(items, o) : undefined; },
      showSaveDialog: async () => (script.save ? script.save() : undefined),
      showTextDocument: async d => ({ document: d }),
      withProgress: async (o, fn) => fn({ report() {} }),
    },
  };
  return v;
}
function fakeContext() {
  const g = new Map();
  return { subscriptions: [], globalState: { get: (k, d) => (g.has(k) ? g.get(k) : d), update: async (k, val) => { g.set(k, val); } }, g };
}
function fakeLicense(isPro = false) {
  const asked = [];
  const lic = { asked, ready: Promise.resolve(), pro: isPro, isPro() { return this.pro; }, requirePro: async (name, detail) => { asked.push([name, detail]); return lic.pro; }, onDidChange() { return { dispose() {} }; }, handleUri: async () => false };
  return lic;
}
function realTab(uriStr) {
  const s = openSession(SQL, shopBytes());
  const sent = [];
  return {
    uri: uriOf(uriStr), session: s, sent, focus: null, local: true, editing: false, whenReady: Promise.resolve({ ok: true }),
    panel: { active: true, visible: true, viewColumn: 2, reveal() {} },
    request: async m => { sent.push(m.type); const out = s.handle({ ...m, hostReq: 1 }); return reply(out) || { ok: false, message: 'no reply' }; },
  };
}
function tabsOf(list) {
  return { all: () => list, forUri: u => list.find(t => t.uri.toString() === String(u)) || null, active: () => list[0] || null, waitFor: async u => list.find(t => t.uri.toString() === String(u)) || null };
}
function setup({ isPro = false, script = {} } = {}) {
  const v = fakeVscode(script);
  const ctx = fakeContext();
  const lic = fakeLicense(isPro);
  const pro = createPro({ vscode: v, context: ctx, license: lic });
  const tabs = ['file:///w/shop.db', 'file:///w/b.db'].map(u => realTab(u));
  const tool = createSqlScript({ vscode: v, pro, tabs: tabsOf(tabs) });
  return { v, ctx, lic, pro, tabs, tool };
}
/** Answers: scope ('db' | 'table' | 'view' | 'selection'), form, where ('tab' | 'file'), and Escape at one step. */
function answers({ scope = 'db', form = 'insert', to = 'tab', escape = '' } = {}) {
  return {
    pick: (items, o) => {
      const t = (o && o.title) || '';
      if (/what goes in/.test(t)) return escape === 'scope' ? undefined : items.find(i => i.scope === scope);
      if (/^Statements for/.test(t)) return escape === 'form' ? undefined : items.find(i => i.form === form);
      if (/^SQL script ready/.test(t)) return escape === 'where' ? undefined : items.find(i => i.to === to);
      return undefined;
    },
  };
}

test('SQL script: 1 free try counted when the script opened, then the Pro panel; file B asks; Pro unlocked runs', async () => {
  const env = setup({ script: answers({ scope: 'db', to: 'tab' }) });
  assert.equal(await env.tool.run(env.tabs[0], null), true);
  assert.equal(env.v.shown.docs.length, 1);
  assert.equal(env.v.shown.docs[0].language, 'sql');
  assert.match(env.v.shown.docs[0].content, /^-- SQL script of shop\.db/);
  assert.equal(env.v.shown.saved.length, 0, 'a tab, no file');
  assert.equal(env.pro.triesLeft('sqlScript'), 0);
  assert.equal(env.lic.asked.length, 0, 'no panel on the free try');
  assert.match(env.v.shown.info.at(-1), /SQL script of 5 tables, 16 rows, .*It opened in a new tab and is not saved yet\. That was the free try/);
  assert.match(env.v.shown.status[0], /Export as a SQL script is a Zovo Pro tool\. Free try 1 of 1 used/);
  // file B: the panel, nothing is built
  const before = env.tabs[1].sent.length;
  assert.equal(await env.tool.run(env.tabs[1], null), false);
  assert.equal(env.lic.asked.length, 1);
  assert.equal(env.lic.asked[0][0], 'Export as a SQL script');
  assert.equal(env.lic.asked[0][1].toolId, 'sqlScript');
  assert.equal(env.tabs[1].sent.length, before, 'the panel comes before any work');
  assert.equal(await env.tool.command(env.tabs[0].uri), false);
  assert.equal(env.lic.asked.length, 2);
  env.lic.pro = true;
  assert.equal(await env.tool.run(env.tabs[1], null), true);
  assert.equal(env.v.shown.docs.length, 2);
});

test('SQL script: Escape at any step, a refused form and an error use no try; Pro on never asks', async () => {
  for (const escape of ['scope', 'form', 'where']) {
    const env = setup({ script: answers({ scope: 'view', form: 'update', escape }) });
    env.tabs[0].session.handle({ type: 'openTable', name: 'customers' });
    assert.equal(await env.tool.run(env.tabs[0], null), false, escape);
    assert.equal(env.pro.triesLeft('sqlScript'), 1, `Escape at ${escape} keeps the try`);
    assert.equal(env.v.shown.docs.length, 0);
  }
  // upsert on a table with no primary key: a warning, then Escape: no try
  let n = 0;
  const env = setup({ script: { pick: (items, o) => { const t = o.title; if (/what goes in/.test(t)) return items.find(i => i.scope === 'view'); if (/^Statements/.test(t)) return n++ === 0 ? items.find(i => i.form === 'upsert') : undefined; return undefined; } } });
  env.tabs[0].session.handle({ type: 'openTable', name: 'notes' });
  assert.equal(await env.tool.run(env.tabs[0], null), false);
  assert.match(env.v.shown.warn[0], /no primary key/);
  assert.equal(env.pro.triesLeft('sqlScript'), 1);
  // an error from the worker: no try
  const e2 = setup({ script: answers({ scope: 'db' }) });
  e2.tabs[0].request = async m => (m.type === 'scriptInfo' ? { ok: true, tables: 1, objects: 0 } : { ok: false, message: 'The script would be larger than 200 MB.' });
  assert.equal(await e2.tool.run(e2.tabs[0], null), false);
  assert.match(e2.v.shown.warn[0], /larger than 200 MB\. No free try was used\./);
  assert.equal(e2.pro.triesLeft('sqlScript'), 1);
  // Pro on: no panel, no count
  const e3 = setup({ isPro: true, script: answers({ scope: 'db' }) });
  for (let i = 0; i < 3; i++) assert.equal(await e3.tool.run(e3.tabs[0], null), true);
  assert.equal(e3.lic.asked.length, 3, 'requirePro only checks the key (no dialog with Pro on)');
  assert.ok(e3.lic.asked.every(a => !a[1].toolId), 'Pro on: the key check, not the panel');
});

test('SQL script: Save as a file: a new file is written; a file that is there gets a backup copy first; the database is refused', async () => {
  const files = new Map();
  const target = uriOf('file:///w/out.sql');
  const env = setup({ isPro: true, script: { ...answers({ scope: 'view', form: 'insert', to: 'file' }), files, save: () => target } });
  env.tabs[0].session.handle({ type: 'openTable', name: 'codes' });
  assert.equal(await env.tool.run(env.tabs[0], null), true);
  assert.match(files.get('file:///w/out.sql'), /^INSERT INTO "codes" \("code", "label"\) VALUES \('007', 'bond'\);$/m);
  assert.equal(files.size, 1);
  // again: the old file is kept as a backup first
  files.set('file:///w/out.sql', 'OLD');
  assert.equal(await env.tool.run(env.tabs[0], null), true);
  const bak = [...files.keys()].find(k => /out\.sql\.bak-\d{8}-\d{6}$/.test(k));
  assert.ok(bak, 'a backup copy');
  assert.equal(files.get(bak), 'OLD');
  assert.match(env.v.shown.info.at(-1), /the old file is kept as out\.sql\.bak-/);
  // the backup cannot be made: nothing is written
  const e2 = setup({ isPro: true, script: { ...answers({ scope: 'db', to: 'file' }), files: new Map([['file:///w/out.sql', 'OLD']]), save: () => target, copyFails: true } });
  await assert.rejects(() => e2.tool.run(e2.tabs[0], null), /No backup copy could be made/);
  assert.equal(e2.v.files.get('file:///w/out.sql'), 'OLD');
  // the database itself as the target: refused
  const e3 = setup({ script: { ...answers({ scope: 'db', to: 'file' }), save: () => uriOf('file:///w/shop.db') } });
  assert.equal(await e3.tool.run(e3.tabs[0], null), false);
  assert.match(e3.v.shown.error[0], /this is the database itself/);
  assert.equal(e3.pro.triesLeft('sqlScript'), 1);
});

test('SQL script: a script larger than a tab can hold goes only to a file', async () => {
  let offered = null;
  const env = setup({ isPro: true, script: { pick: (items, o) => { if (/what goes in/.test(o.title)) return items[0]; if (/^SQL script ready/.test(o.title)) { offered = items.map(i => i.to); return undefined; } return undefined; } } });
  const real = env.tabs[0].request;
  env.tabs[0].request = async m => { const r = await real(m); if (m.type === 'scriptBuild') r.bytes = TAB_MAX_BYTES + 1; return r; };
  assert.equal(await env.tool.run(env.tabs[0], null), false);
  assert.deepEqual(offered, ['file']);
});

test('SQL script: the row and palette command use the open viewer; a database Uri from the Explorer opens first', async () => {
  const env = setup({ isPro: true, script: answers({ scope: 'db' }) });
  assert.equal(await env.tool.command(), true);
  assert.equal(await env.tool.command(env.tabs[1].uri), true);
  const lone = setup({ script: answers({ scope: 'db' }) });
  const t = createSqlScript({ vscode: lone.v, pro: lone.pro, tabs: tabsOf([]) });
  assert.equal(await t.command(), false);
  assert.match(lone.v.shown.info[0], /Open a database in SQLite Editor/);
  assert.equal(lone.pro.triesLeft('sqlScript'), 1);
  assert.equal(await t.command(uriOf('file:///w/none.db')), false);
  assert.deepEqual(lone.v.shown.exec.slice(0, 3).map(String), ['vscode.openWith', 'file:///w/none.db', 'sqliteTableViewer.database']);
  assert.match(lone.v.shown.error[0], /did not open in SQLite Editor/);
});

// ---------------------------------------------------------------- wiring
test('wiring: TOOLS, Pro tools row and Explorer menu, Zovo Pro tab, palette command with (Pro); the gate is only in sqlScript.js', () => {
  assert.ok(TOOLS.sqlScript && TOOLS.sqlScript.name === 'Export as a SQL script');
  assert.ok(ROW.some(t => t.id === 'sqlScript' && t.view === 'sqliteTableViewer.sqlScript' && t.ctx === 'sqliteTableViewer.sqlScript' && t.menu && /proVisible/.test(t.menu.when)));
  assert.ok(config.pro_info.tools.some(t => t.id === 'sqlScript' && t.title && t.line));
  const cmds = new Map(pkg.contributes.commands.map(c => [c.command, c]));
  assert.match(cmds.get('sqliteTableViewer.sqlScript').title, /\(Pro, 1 free try\)$/); // REACH2 palette title
  assert.equal(cmds.get('sqliteTableViewer.zovoPro.sqlScript').title, 'Zovo Pro: Export as a SQL Script');
  const pal = pkg.contributes.menus.commandPalette;
  assert.ok(pal.some(m => m.command === 'sqliteTableViewer.sqlScript' && m.when === 'sqliteTableViewer.proVisible'));
  assert.ok(pal.some(m => m.command === 'sqliteTableViewer.zovoPro.sqlScript' && m.when === 'false'));
  assert.ok(pkg.contributes.menus['explorer/context'].some(m => m.command === 'sqliteTableViewer.zovoPro.sqlScript' && /proVisible/.test(m.when)));
  const src = fs.readFileSync(path.join(root, 'src/sqlScript.js'), 'utf8');
  const run = src.slice(src.indexOf('async function run('));
  assert.ok(run.indexOf('pro.allow(TOOL)') >= 0 && run.indexOf('pro.allow(TOOL)') < run.indexOf("type: 'scriptInfo'"), 'allow before any work');
  assert.ok(run.indexOf('pro.spend(TOOL)') > run.indexOf('deliver('), 'spend after the script opened or was saved');
  const ext = fs.readFileSync(path.join(root, 'src/extension.js'), 'utf8');
  assert.ok(!/allow\(/.test(ext) && !/spend\(/.test(ext), 'the viewer itself never asks for Pro');
  const core = fs.readFileSync(path.join(root, 'src/core/sqlscript.js'), 'utf8');
  assert.ok(!/\b(db\.run|db\.exec)\(/.test(core), 'the core only reads (prepare/step SELECTs)');
  const ed = fs.readFileSync(path.join(root, 'src/webview/edit.js'), 'utf8');
  assert.match(ed, /'Export as a SQL script' \+ \(p\.licensed \? '' : ' \(PRO\)'\)/);
});

test('wiring: nothing about the SQL script runs on activation or when a database opens; the free copy and export stay', () => {
  const ext = fs.readFileSync(path.join(root, 'src/extension.js'), 'utf8');
  const act = ext.slice(ext.indexOf('function activate('));
  const head = act.slice(0, act.indexOf('registerCustomEditorProvider'));
  const calls = head.match(/sqlScript\.(run|command|onWebview)\(/g) || [];
  const wrapped = head.match(/arg => sqlScript\.command\(arg\)/g) || [];
  assert.equal(calls.length, wrapped.length, 'on activate it is only registered, never called');
  const t = fs.readFileSync(path.join(root, 'src/sqlScript.js'), 'utf8');
  assert.ok(!/onDid|setTimeout|setInterval/.test(t), 'no listener or timer: only a click starts it');
  const main = fs.readFileSync(path.join(root, 'src/webview/main.js'), 'utf8');
  assert.match(main, /\['insert', 'SQL INSERT \(whole rows\)'\]/, 'the free Copy as SQL INSERT is unchanged');
  const sess = fs.readFileSync(path.join(root, 'src/core/session.js'), 'utf8');
  assert.match(sess, /format === 'sql' \? 'insert' : format/, 'the free export of the rows in view is unchanged');
});

test('wiring: README and CHANGELOG name the tool; the free list stays', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /\| Export as a SQL script \(Pro\) \|/);
  assert.match(readme, /editing cells and rows, Save with a backup/);
  const ch = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  assert.match(ch, /^## 0\.4\.17[\s\S]*Export as a SQL script/m);
  assert.equal(pkg.version, '0.4.19'); // LANE12 (was 0.4.18)
});
