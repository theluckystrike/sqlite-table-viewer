'use strict';
// PROVAL3 (0.4.9) Zovo Pro tool "Run SQL from .sql files" (tool id sqlFiles).
// In a .sql file: "Run on <db>" above each statement (CodeLens), "Run file" at the top, and two palette and editor
// menu commands that run the selection, the statement under the cursor, or the whole file against a SQLite database.
// The database is picked once per .sql file and remembered (workspace state). :name, @name, $name, ? and ?NNN
// parameters are asked in an input box (the last values come back) and put in as SQL literals. The results show in
// the SQLite Editor grid of that database; a run with several SELECTs gives several result sets to switch between.
// Statements that change data run only after "Enable editing" (asked in a dialog), as staged changes: Undo and Save
// in the viewer work as for the SQL box. Table and column names complete in the .sql file once a run has attached
// the database (completion only reads the names of that run: it never uses a try and never opens the Pro panel).
// Counting, as the other Pro tools: pro.allow() before the run, pro.spend() after the results are in the grid. One
// run = one use, checked in any .sql file, database, tab or session. Escape, Cancel, an empty statement or an error
// use no try. Pro on: never a panel. The SQL tab of the viewer (Ctrl+Enter, history, EXPLAIN) stays free as it was.

const path = require('path');
const F = require('./core/sqlfile');
const U = require('./core/sqlutil');

const TOOL = 'sqlFiles';
const VIEW_TYPE = 'sqliteTableViewer.database';
const BIND_KEY = 'sqliteTableViewer.sqlFileDb';
const PARAMS_KEY = 'sqliteTableViewer.sqlFileParams';
const DB_GLOB = '**/*.{db,sqlite,sqlite3,db3,s3db,sl3,vscdb,gpkg}';
const DB_FILTERS = { 'SQLite database': ['db', 'sqlite', 'sqlite3', 'db3', 's3db', 'sl3', 'vscdb', 'gpkg'], 'All files': ['*'] };
const LENS_MAX = 300;

const base = u => path.posix.basename(u.path || String(u));

function createSqlFiles({ vscode, context, pro, tabs }) {
  const attached = new Map(); // .sql uri -> { db, schema }: completion after a run in this session
  const changed = vscode.EventEmitter ? new vscode.EventEmitter() : { event: () => ({ dispose() {} }), fire() {}, dispose() {} };
  const cfg = () => vscode.workspace.getConfiguration('sqliteTableViewer');
  const ws = context.workspaceState;
  const memory = new Map(); // untitled .sql documents: kept until VS Code restarts

  // ---------- the database of a .sql file ----------
  const keyOf = doc => doc.uri.toString();
  const persistent = doc => doc.uri.scheme !== 'untitled';
  function boundTo(doc) {
    const k = keyOf(doc);
    const v = persistent(doc) ? (ws.get(BIND_KEY, {}) || {})[k] : memory.get(k);
    if (!v) return null;
    try { return vscode.Uri.parse(v, true); } catch { return null; }
  }
  async function bind(doc, db) {
    const k = keyOf(doc);
    if (persistent(doc)) {
      const all = Object.assign({}, ws.get(BIND_KEY, {}) || {});
      all[k] = db.toString();
      const keys = Object.keys(all);
      if (keys.length > 500) for (const old of keys.slice(0, keys.length - 500)) delete all[old];
      await ws.update(BIND_KEY, all);
    } else memory.set(k, db.toString());
    const a = attached.get(k);
    if (a && a.db !== db.toString()) attached.delete(k);
    changed.fire();
    updateStatus();
  }

  async function exists(uri) {
    try { await vscode.workspace.fs.stat(uri); return true; } catch { return false; }
  }

  /** Ask for the database of doc: open SQLite Editor tabs, databases in the workspace, or Browse. Free (no run). */
  async function pickDb(doc) {
    const seen = new Set();
    const items = [];
    const add = (uri, description) => {
      const k = uri.toString();
      if (seen.has(k)) return;
      seen.add(k);
      items.push({ label: `$(database) ${base(uri)}`, description, detail: uri.scheme === 'file' ? uri.fsPath : k, uri });
    };
    const cur = boundTo(doc);
    if (cur) add(cur, 'picked now');
    for (const t of tabs.all()) add(t.uri, 'open in SQLite Editor');
    try { for (const u of await vscode.workspace.findFiles(DB_GLOB, '**/node_modules/**', 50)) add(u, vscode.workspace.asRelativePath ? path.posix.dirname(vscode.workspace.asRelativePath(u)) : ''); } catch { /* no folder open */ }
    items.push({ label: '$(folder-opened) Browse…', description: 'pick a database file', browse: true });
    const p = await vscode.window.showQuickPick(items, { title: `The SQLite database for ${base(doc.uri)}`, placeHolder: 'Statements in this file run on the database you pick (remembered for this file)' });
    if (!p) return null;
    let uri = p.uri;
    if (p.browse) {
      const dir = doc.uri.scheme === 'file' ? vscode.Uri.file(path.dirname(doc.uri.fsPath)) : undefined;
      const picked = await vscode.window.showOpenDialog({ title: `Pick the SQLite database for ${base(doc.uri)}`, openLabel: 'Use this database', canSelectMany: false, defaultUri: dir, filters: DB_FILTERS });
      uri = picked && picked[0];
      if (!uri) return null;
    }
    await bind(doc, uri);
    return uri;
  }

  // ---------- statements and parameters ----------
  /** The editor for arg ({ uri, offset } from a CodeLens, a Uri from the Explorer) or the active one. */
  async function editorFor(arg) {
    const uri = arg && (arg.uri || (typeof arg.scheme === 'string' ? arg : null));
    if (uri) {
      const k = String(uri);
      const vis = vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === k);
      if (vis) return vis;
      const doc = await vscode.workspace.openTextDocument(typeof uri === 'string' ? vscode.Uri.parse(uri, true) : uri);
      return vscode.window.showTextDocument(doc, { preview: false });
    }
    return vscode.window.activeTextEditor || null;
  }

  function piecesOf(editor, mode, arg) {
    const doc = editor.document;
    const text = doc.getText();
    if (mode === 'file') return F.splitStatements(text);
    if (arg && Number.isInteger(arg.offset)) { const st = F.statementAt(text, arg.offset); return st ? [st] : []; }
    const sel = editor.selection;
    if (sel && !sel.isEmpty) {
      const at = doc.offsetAt(sel.start);
      return F.splitStatements(doc.getText(sel)).map(p => ({ ...p, start: p.start + at, end: p.end + at, line: doc.positionAt(p.start + at).line }));
    }
    const st = F.statementAt(text, doc.offsetAt(sel ? sel.active : new vscode.Position(0, 0)));
    return st ? [st] : [];
  }

  /** One value per parameter slot; a name shared by several statements is asked once. null on Escape. */
  async function askParams(doc, pieces) {
    const k = keyOf(doc);
    const all = Object.assign({}, ws.get(PARAMS_KEY, {}) || {});
    const last = Object.assign({}, all[k] || {});
    const named = new Map();
    const out = [];
    let asked = 0;
    for (const p of pieces) {
      const { slots } = F.findParams(p.sql);
      const vals = new Map();
      for (const s of slots) {
        if (s.name && named.has(s.name)) { vals.set(s.index, named.get(s.name)); continue; }
        const where = pieces.length > 1 && !s.name ? ` in the statement on line ${p.line + 1}` : '';
        const v = await vscode.window.showInputBox({
          title: `Value for ${s.label}${where}`,
          prompt: "A number, NULL, 'quoted text', X'hex', or plain text (used as text).",
          value: last[s.label] !== undefined ? String(last[s.label]) : '',
          ignoreFocusOut: true,
          validateInput: x => { const l = F.literalOf(x); return l.ok ? null : l.message; },
        });
        if (v === undefined) return null;
        asked++;
        const lit = F.literalOf(v).literal;
        last[s.label] = v;
        if (s.name) named.set(s.name, lit);
        vals.set(s.index, lit);
      }
      out.push(vals);
    }
    if (asked && persistent(doc)) {
      all[k] = last;
      const keys = Object.keys(all);
      if (keys.length > 200) for (const old of keys.slice(0, keys.length - 200)) delete all[old];
      await ws.update(PARAMS_KEY, all);
    }
    return out;
  }

  /** The SQLite Editor tab of db, opened beside the .sql file when it is not open yet. */
  async function ensureTab(db) {
    let tab = tabs.forUri(db);
    if (!tab) {
      if (!(await exists(db))) { vscode.window.showErrorMessage(`${base(db)} is not there any more. Pick the database again.`); return null; }
      await vscode.commands.executeCommand('vscode.openWith', db, VIEW_TYPE, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true, preview: false });
      tab = await tabs.waitFor(db, 30000);
    }
    if (!tab) { vscode.window.showErrorMessage(`${base(db)} did not open in SQLite Editor.`); return null; }
    const ready = await tab.whenReady;
    if (!ready || !ready.ok) { vscode.window.showErrorMessage(ready && ready.message ? ready.message : `${base(db)} did not open.`); return null; }
    return tab;
  }

  function show(tab, editor) {
    const p = tab.panel;
    if (!p || typeof p.reveal !== 'function' || p.visible) return;
    const same = editor && editor.viewColumn !== undefined && p.viewColumn === editor.viewColumn;
    p.reveal(p.viewColumn, !same);
  }

  /**
   * mode 'statement' (the selection, or the statement under the cursor or of the CodeLens) or 'file'.
   * True when the run finished and its try was used (or Pro is on).
   */
  async function run(mode, arg) {
    const editor = await editorFor(arg);
    if (!editor) { vscode.window.showInformationMessage('Open a .sql file first, then run a statement from it.'); return false; }
    const doc = editor.document;
    const pieces = piecesOf(editor, mode, arg);
    if (!pieces.some(p => !F.isTransactionWord(p.sql))) {
      vscode.window.showInformationMessage(mode === 'file' ? `${base(doc.uri)} has no SQL statement to run.` : 'No SQL statement here. Put the cursor in a statement or select one.');
      return false;
    }
    if (!(await pro.allow(TOOL))) return false;
    let db = boundTo(doc);
    if (!db) db = await pickDb(doc);
    if (!db) return false;
    const values = await askParams(doc, pieces);
    if (!values) return false;
    let statements;
    try { statements = pieces.map((p, i) => ({ sql: F.bindLiterals(p.sql, values[i]), line: p.line })); } catch (e) { vscode.window.showErrorMessage(e.message); return false; }
    const tab = await ensureTab(db);
    if (!tab) return false;
    const writes = statements.filter(s => !F.isTransactionWord(s.sql) && !U.checkReadOnly(s.sql).ok).length;
    if (writes && !tab.editing) {
      if (!tab.local) { vscode.window.showWarningMessage(`${base(db)} is not on this computer, so it is read-only here. ${writes} statement${writes === 1 ? '' : 's'} in this run would change it.`); return false; }
      const go = await vscode.window.showWarningMessage(`${writes} statement${writes === 1 ? ' changes' : 's change'} ${base(db)}. Turn on editing and run?`, {
        modal: true,
        detail: 'Every change is staged: Undo takes it back, and nothing reaches the file until you click Save in the viewer. BEGIN and COMMIT lines are skipped.',
      }, 'Enable editing and run');
      if (go !== 'Enable editing and run') return false;
      if (!(await tab.enableEditing())) return false;
    }
    const r = await tab.request({ type: 'sqlBatch', statements, file: base(doc.uri) });
    show(tab, editor);
    if (!r.ok) {
      const before = r.summary && r.summary.ran ? ` ${r.summary.ran} statement${r.summary.ran === 1 ? '' : 's'} before it ran.` : '';
      vscode.window.showErrorMessage(`${base(doc.uri)}${Number.isInteger(r.line) ? `, line ${r.line + 1}` : ''}: ${r.message}${before}`);
      return false;
    }
    attached.set(keyOf(doc), { db: db.toString(), schema: Array.isArray(r.schema) ? r.schema : [] });
    changed.fire();
    await pro.spend(TOOL);
    return true;
  }

  /** From the viewer (Pro tools row, DB tools) or the Explorer on a database: pick a .sql file and run it there. */
  async function runFileOn(arg) {
    const isUri = arg && typeof arg === 'object' && typeof arg.scheme === 'string';
    const tab = isUri ? tabs.forUri(arg) : tabs.active();
    const db = isUri ? arg : tab && tab.uri;
    if (!(await pro.allow(TOOL))) return false;
    if (!db) { vscode.window.showInformationMessage('Open a database in SQLite Editor first, or use "Run SQL File on a SQLite Database (Pro, 1 free try)" in a .sql file.'); return false; }
    const dir = db.scheme === 'file' ? vscode.Uri.file(path.dirname(db.fsPath)) : undefined;
    const picked = await vscode.window.showOpenDialog({ title: `Pick a .sql file to run on ${base(db)}`, openLabel: 'Run on this database', canSelectMany: false, defaultUri: dir, filters: { SQL: ['sql'], 'All files': ['*'] } });
    const file = picked && picked[0];
    if (!file) return false;
    const doc = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Beside });
    await bind(doc, db);
    return run('file', { uri: doc.uri });
  }

  // ---------- CodeLens, completion, status bar ----------
  const visible = () => {
    if (cfg().get('sqlFileCodeLens', true) === false) return false;
    try { return !!pro.state().visible; } catch { return true; }
  };

  const lenses = {
    onDidChangeCodeLenses: changed.event,
    provideCodeLenses(doc) {
      if (!visible()) return [];
      const top = new vscode.Range(0, 0, 0, 0);
      const db = boundTo(doc);
      const tip = pro.has() ? 'Zovo Pro' : `Zovo Pro tool, ${pro.triesLeft(TOOL) > 0 ? '1 free try' : 'no free try left'}`;
      if (!db) return [new vscode.CodeLens(top, { title: '$(database) Pick a SQLite database to run this file on…', command: 'sqliteTableViewer.sqlFile.pickDb', arguments: [{ uri: doc.uri.toString() }], tooltip: 'Then "Run on <database>" shows above each statement (Zovo Pro)' })];
      const name = base(db);
      const out = [
        new vscode.CodeLens(top, { title: `$(run-all) Run file on ${name}`, command: 'sqliteTableViewer.sqlFile.runFile', arguments: [{ uri: doc.uri.toString() }], tooltip: `Runs every statement of this file on ${name} (${tip})` }),
        new vscode.CodeLens(top, { title: '$(database) Change database', command: 'sqliteTableViewer.sqlFile.pickDb', arguments: [{ uri: doc.uri.toString() }], tooltip: `This file runs on ${db.scheme === 'file' ? db.fsPath : db.toString()}` }),
      ];
      const list = F.splitStatements(doc.getText()).filter(s => !F.isTransactionWord(s.sql)).slice(0, LENS_MAX);
      for (const s of list) {
        const pos = doc.positionAt(s.start);
        out.push(new vscode.CodeLens(new vscode.Range(pos, pos), { title: `$(play) Run on ${name}`, command: 'sqliteTableViewer.sqlFile.runStatement', arguments: [{ uri: doc.uri.toString(), offset: s.start }], tooltip: `Runs this statement on ${name} and shows the result in SQLite Editor (${tip})` }));
      }
      return out;
    },
  };

  const KIND = () => ({ table: vscode.CompletionItemKind.Class, view: vscode.CompletionItemKind.Interface, column: vscode.CompletionItemKind.Field });
  const completer = {
    provideCompletionItems(doc, position) {
      const a = attached.get(keyOf(doc));
      if (!a || !a.schema.length) return undefined;
      const text = doc.getText();
      const off = doc.offsetAt(position);
      const st = F.statementAt(text, off);
      const sql = st && off >= st.start ? text.slice(st.start, Math.max(off, st.end)) : '';
      const rel = st && off >= st.start ? off - st.start : 0;
      const kinds = KIND();
      const items = F.completions(a.schema, sql, rel).map((c, i) => {
        const it = new vscode.CompletionItem(c.label, kinds[c.kind]);
        it.insertText = c.insert;
        it.detail = c.detail;
        it.sortText = (c.kind === 'column' ? '0' : '1') + String(i).padStart(5, '0');
        return it;
      });
      return new vscode.CompletionList(items, false);
    },
  };

  let item = null;
  function updateStatus() {
    if (!item) return;
    const e = vscode.window.activeTextEditor;
    const db = e && e.document.languageId === 'sql' ? boundTo(e.document) : null;
    if (!db || !visible()) { item.hide(); return; }
    item.text = `$(database) ${base(db)}`;
    item.tooltip = `${base(e.document.uri)} runs on ${db.scheme === 'file' ? db.fsPath : db.toString()}. Click to pick another database.`;
    item.show();
  }

  function register() {
    const docArg = async arg => {
      if (arg && arg.uri) return vscode.workspace.openTextDocument(vscode.Uri.parse(String(arg.uri), true));
      if (arg && typeof arg.scheme === 'string') return vscode.workspace.openTextDocument(arg);
      return vscode.window.activeTextEditor ? vscode.window.activeTextEditor.document : null;
    };
    const subs = [
      vscode.commands.registerCommand('sqliteTableViewer.sqlFile.runStatement', arg => run('statement', arg)),
      vscode.commands.registerCommand('sqliteTableViewer.sqlFile.runFile', arg => run('file', arg)),
      vscode.commands.registerCommand('sqliteTableViewer.runSqlFileOnDatabase', arg => runFileOn(arg)),
      vscode.commands.registerCommand('sqliteTableViewer.sqlFile.pickDb', async arg => {
        const doc = await docArg(arg);
        if (!doc) { vscode.window.showInformationMessage('Open a .sql file first.'); return null; }
        return pickDb(doc);
      }),
      changed,
    ];
    if (vscode.languages) {
      const sel = [{ language: 'sql', scheme: 'file' }, { language: 'sql', scheme: 'untitled' }];
      subs.push(vscode.languages.registerCodeLensProvider(sel, lenses), vscode.languages.registerCompletionItemProvider(sel, completer, '.'));
    }
    if (vscode.window.createStatusBarItem) {
      item = vscode.window.createStatusBarItem('sqliteTableViewer.sqlFileDb', vscode.StatusBarAlignment.Left, 50);
      item.name = 'SQLite database of this .sql file';
      item.command = 'sqliteTableViewer.sqlFile.pickDb';
      subs.push(item);
    }
    if (vscode.window.onDidChangeActiveTextEditor) subs.push(vscode.window.onDidChangeActiveTextEditor(() => updateStatus()));
    if (vscode.workspace.onDidChangeConfiguration) subs.push(vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('sqliteTableViewer')) { changed.fire(); updateStatus(); } }));
    subs.push(pro.onDidChange(() => { changed.fire(); updateStatus(); }));
    if (pro.onDidUse) subs.push(pro.onDidUse(() => changed.fire()));
    context.subscriptions.push(...subs);
    updateStatus();
  }

  return { run, runFileOn, pickDb, boundTo, bind, askParams, piecesOf, lenses, completer, register, attached, TOOL };
}

module.exports = { createSqlFiles, TOOL, BIND_KEY, PARAMS_KEY };
