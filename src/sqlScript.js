'use strict';
// PRO8 (0.4.17) Zovo Pro tool "Export as a SQL Script" (tool id sqlScript).
// 1. The whole database or the open table as one SQL script: the schema and every row (the order of the sqlite3
//    shell's .dump). The script loads into an empty SQLite database again.
// 2. The rows of the open table (the selected rows, or every row the filter and search show) as INSERT, upsert
//    (INSERT ... ON CONFLICT DO UPDATE), UPDATE or DELETE statements by primary key (or rowid).
// The script opens in a new SQL tab (nothing is written to a file), or goes to a .sql file the user names in the Save
// dialog. A file that is there already gets a backup copy first. The database itself is only read.
// Ways in, all after a click: "Export as a SQL script (PRO)" in the Table tools menu, the Pro tools row, the DB tools
// pick, the Explorer right-click menu of a database, and the palette command "Export as a SQL Script (Pro)".
// Counting, as the other Pro tools: pro.allow() before any work, pro.spend() after the script opened or was saved.
// Every use is checked. Escape, Cancel, a refused scope or an error use no try. Pro on: never a panel. The free
// "Copy as SQL INSERT" and the free export of the rows in view stay as they are.

const path = require('path');

const TOOL = 'sqlScript';
const VIEW_TYPE = 'sqliteTableViewer.database';
const TAB_MAX_BYTES = 20 * 1024 * 1024; // bigger scripts go to a file (a very large untitled tab is slow)

const n = x => Number(x).toLocaleString('en-US');
const mb = b => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function stampForFile(d = new Date()) {
  const p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function createSqlScript({ vscode, pro, tabs }) {
  const info = m => { vscode.window.showInformationMessage(m); };
  const isUri = a => a && typeof a === 'object' && typeof a.scheme === 'string' && typeof a.path === 'string';
  const base = u => path.posix.basename(u.path);

  async function pickScope(r) {
    const items = [
      { label: `$(database) The whole database`, description: `${n(r.tables)} table${r.tables === 1 ? '' : 's'}${r.objects ? `, ${n(r.objects)} index, trigger and view definitions` : ''}`, detail: 'The schema and every row, in one transaction. It loads into an empty SQLite database again.', scope: 'db' },
    ];
    if (r.table) {
      items.push({ label: `$(table) The table ${r.table}`, description: `${n(r.total)} row${r.total === 1 ? '' : 's'}`, detail: 'Its CREATE TABLE, its rows, its indexes and triggers.', scope: 'table' });
      if (r.selected > 0) items.push({ label: `$(list-selection) The ${n(r.selected)} selected row${r.selected === 1 ? '' : 's'} of ${r.table}`, detail: 'INSERT, upsert, UPDATE or DELETE statements.', scope: 'selection' });
      items.push({ label: r.filtered ? `$(filter) The rows in view of ${r.table}: ${n(r.inView)} of ${n(r.total)} (filter on)` : `$(filter) Every row of ${r.table} as statements: ${n(r.inView)}`, detail: 'INSERT, upsert, UPDATE or DELETE statements.', scope: 'view' });
    }
    const p = await vscode.window.showQuickPick(items, { title: 'Export as a SQL script: what goes in?', placeHolder: r.table ? 'The whole database, the open table, or rows of it as statements' : 'Tip: open a table to write statements for its rows' });
    return p ? p.scope : null;
  }

  async function pickForm(r) {
    const labels = {
      insert: ['$(add) INSERT', 'INSERT INTO ... VALUES ... for each row'],
      upsert: ['$(sync) Upsert', 'INSERT ... ON CONFLICT (primary key) DO UPDATE SET ...: adds new rows and updates the rows that are there'],
      update: ['$(edit) UPDATE', `UPDATE ... SET ... WHERE ${r.key ? r.key.join(', ') : 'key'} = ... for each row`],
      delete: ['$(trash) DELETE', `DELETE FROM ... WHERE ${r.key ? r.key.join(', ') : 'key'} = ... for each row`],
    };
    const items = Object.entries(labels).map(([form, [label, detail]]) => {
      const why = r.forms ? r.forms[form] : '';
      return { label: why ? `${label} (not for this table)` : label, detail: why || detail, form, why };
    });
    for (;;) {
      const p = await vscode.window.showQuickPick(items, { title: `Statements for the rows of ${r.table}`, placeHolder: r.rowidKey ? `${r.table} has no primary key: UPDATE and DELETE match rows by rowid` : 'Pick the kind of statement' });
      if (!p) return null;
      if (!p.why) return p.form;
      await vscode.window.showWarningMessage(p.why);
    }
  }

  async function writeFile(target, text) {
    const fs = vscode.workspace.fs;
    let backup = null;
    try {
      await fs.stat(target);
      backup = target.with({ path: `${target.path}.bak-${stampForFile()}` });
      await fs.copy(target, backup, { overwrite: false });
    } catch (e) {
      if (backup) throw new Error(`No backup copy could be made, so ${base(target)} was not changed: ${e.message || e}`);
    }
    await fs.writeFile(target, Buffer.from(text, 'utf8'));
    return backup;
  }

  /** Where the script goes: a new SQL tab, or a file. True when it went out. */
  async function deliver(tab, r, scope) {
    const name = base(tab.uri).replace(/\.[^.]+$/, '');
    const suffix = scope === 'db' ? 'dump' : scope === 'table' ? `${r.tableName || 'table'}-dump` : `${r.tableName || 'rows'}-${r.form || 'rows'}`;
    const fileName = `${name}-${suffix}.sql`.replace(/[\\/:*?"<>|]+/g, '_');
    const items = [];
    if (r.bytes <= TAB_MAX_BYTES) items.push({ label: '$(new-file) Open in a new SQL tab', detail: 'Nothing is written to a file. Save the tab when you want to keep it.', to: 'tab' });
    items.push({ label: '$(save) Save as a .sql file…', detail: r.bytes > TAB_MAX_BYTES ? `The script is ${mb(r.bytes)}, too large for a tab. A file that is there already gets a backup copy first.` : 'A file that is there already gets a backup copy first.', to: 'file' });
    const p = await vscode.window.showQuickPick(items, { title: `SQL script ready: ${r.label}, ${mb(r.bytes)}`, placeHolder: 'Where should it go?' });
    if (!p) return null;
    if (p.to === 'tab') {
      const doc = await vscode.workspace.openTextDocument({ language: 'sql', content: r.text });
      await vscode.window.showTextDocument(doc, { preview: false });
      return { to: 'tab' };
    }
    const dir = tab.uri.scheme === 'file' ? tab.uri.with({ path: path.posix.join(path.posix.dirname(tab.uri.path), fileName) }) : undefined;
    const target = await vscode.window.showSaveDialog({ defaultUri: dir, filters: { SQL: ['sql'] }, title: 'Save the SQL script' });
    if (!target) return null;
    if (target.toString() === tab.uri.toString()) { vscode.window.showErrorMessage('Pick another file name: this is the database itself.'); return null; }
    const backup = await writeFile(target, r.text);
    return { to: 'file', target, backup };
  }

  /** One export from a viewer tab. at: the focus and the selected rows. True when a try was used. */
  async function run(tab, at) {
    if (!(await pro.allow(TOOL))) return false;
    const ready = await tab.whenReady;
    if (ready && !ready.ok) { info(ready.message || 'The database did not open.'); return false; }
    const f = at || tab.focus || {};
    const r = await tab.request({ type: 'scriptInfo', r0: f.r0 === undefined ? f.row : f.r0, r1: f.r1 === undefined ? f.row : f.r1, version: f.version });
    if (!r.ok) { info(r.message); return false; }
    const scope = await pickScope(r);
    if (!scope) return false;
    let form = null;
    if (scope === 'view' || scope === 'selection') {
      form = await pickForm(r);
      if (!form) return false;
    }
    const op = { scope, form, r0: f.r0 === undefined ? f.row : f.r0, r1: f.r1 === undefined ? f.row : f.r1, version: f.version };
    const b = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Writing the SQL script' },
      () => tab.request({ type: 'scriptBuild', op, fileName: base(tab.uri), now: Date.now() }));
    if (!b.ok) { vscode.window.showWarningMessage(`Export as a SQL script: ${b.message} No free try was used.`); return false; }
    const out = await deliver(tab, { ...b, tableName: r.table, form }, scope);
    if (!out) return false; // Escape at the last step: no try
    const left = await pro.spend(TOOL);
    const what = scope === 'db' || scope === 'table'
      ? `${n(b.tables)} table${b.tables === 1 ? '' : 's'}, ${n(b.rows)} row${b.rows === 1 ? '' : 's'}${b.virtual ? ` (${b.virtual} virtual table${b.virtual === 1 ? '' : 's'} without rows)` : ''}`
      : b.label;
    const where = out.to === 'tab' ? 'It opened in a new tab and is not saved yet.' : `Saved as ${base(out.target)}${out.backup ? ` (the old file is kept as ${base(out.backup)})` : ''}.`;
    const tries = Number.isFinite(left) ? (left > 0 ? ` ${left} free ${left === 1 ? 'try' : 'tries'} left.` : ' That was the free try of this Pro tool.') : '';
    info(`SQL script of ${what}, ${mb(b.bytes)}. ${where}${tries}`);
    return true;
  }

  /** A webview message (already validated): sqlScript from the Table tools menu. */
  function onWebview(tab, msg) {
    return run(tab, msg.row === null ? null : { row: msg.row, col: msg.col, version: msg.version, r0: msg.r0, r1: msg.r1 });
  }

  /** Palette, Pro tools row, DB tools pick, Explorer menu: the viewer of arg (a Uri, opened when needed) or the active one. */
  async function command(arg) {
    let tab = (isUri(arg) && tabs.forUri(arg)) || (!isUri(arg) ? tabs.active() : null);
    if (!tab && isUri(arg)) {
      if (!(await pro.allow(TOOL))) return false;
      await vscode.commands.executeCommand('vscode.openWith', arg, VIEW_TYPE, { preview: false });
      tab = tabs.waitFor ? await tabs.waitFor(arg, 30000) : tabs.forUri(arg);
      if (!tab) { vscode.window.showErrorMessage(`${base(arg)} did not open in SQLite Editor.`); return false; }
    }
    if (!tab) {
      if (!(await pro.allow(TOOL))) return false;
      info('Open a database in SQLite Editor, then start Export as a SQL Script.');
      return false;
    }
    return run(tab, null);
  }

  function register(context) {
    context.subscriptions.push(vscode.commands.registerCommand('sqliteTableViewer.sqlScript', arg => command(arg)));
  }

  return { run, onWebview, command, register, deliver, TOOL };
}

module.exports = { createSqlScript, TOOL, TAB_MAX_BYTES };
