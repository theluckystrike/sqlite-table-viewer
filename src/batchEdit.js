'use strict';
// PRO7B (0.4.16) Zovo Pro tool "Batch Edit a Column" (tool id batchEdit): set one column on many rows in one step.
// Rows: the selected rows, or every row the filter and search show. New value: a fixed value, NULL or a SQL
// expression on the row (upper(name), price * 1.1, trim(email)). A preview shows the row count and the first old and
// new values. The change is one staged change in the pending list: Undo takes it back, and nothing is written to the
// .db before the user clicks Save (the free Save: a backup copy first, then an atomic replace).
// Ways in, all after a click: "Batch edit a column (PRO)" in the Table tools menu of the edit bar, the Pro tools row,
// the DB tools pick, the status bar and title bar pick, and the palette command "Batch Edit a Column (Pro)".
// Counting, as the other Pro tools: pro.allow() before any work, pro.spend() after the change is staged. Every use is
// checked, in any table, tab, file or session. Escape, Cancel, a refused change or an error use no try. Pro on: never a
// panel. Editing cells, the SQL tab (UPDATE ... runs there as before), find and replace and Save stay free.

const TOOL = 'batchEdit';

function createBatchEdit({ vscode, pro, tabs }) {
  const info = m => { vscode.window.showInformationMessage(m); };

  const n = x => Number(x).toLocaleString('en-US');

  async function pickColumn(r, col) {
    const cols = r.columns.map((c, i) => ({ c, i })).filter(x => !x.c.generated);
    if (!cols.length) return null;
    const first = cols.find(x => x.i === col) || cols[0];
    const items = [first, ...cols.filter(x => x !== first)].map(x => ({
      label: x.c.name,
      description: [x.c.declared || 'no type', x.c.pk ? 'primary key' : '', x.c.notnull ? 'NOT NULL' : ''].filter(Boolean).join(' · '),
      i: x.i,
    }));
    const p = await vscode.window.showQuickPick(items, { title: `Batch edit ${r.table}: which column?`, placeHolder: 'Pick the column to set' });
    return p ? p.i : null;
  }

  async function pickScope(r) {
    const items = [];
    if (r.selected > 1) items.push({ label: `$(list-selection) The ${n(r.selected)} selected rows`, scope: 'selection' });
    items.push({ label: r.filtered ? `$(filter) Every row in view: ${n(r.inView)} of ${n(r.total)} (filter on)` : `$(table) Every row: ${n(r.inView)}`, scope: 'view' });
    if (r.selected === 1) items.push({ label: '$(list-selection) Only the selected row', scope: 'selection' });
    const p = await vscode.window.showQuickPick(items, { title: `Batch edit ${r.table}: which rows?`, placeHolder: r.selected > 1 ? 'The selected rows, or every row the filter shows' : 'Tip: select rows (click a row number, Shift+click another) or filter first' });
    return p ? p.scope : null;
  }

  async function pickValue(r, colName) {
    const mode = await vscode.window.showQuickPick([
      { label: '$(edit) A value', description: 'the same value in every row', mode: 'value' },
      { label: '$(symbol-operator) A SQL expression', description: 'for example upper(name), price * 1.1, trim(email)', mode: 'expr' },
      { label: '$(circle-slash) NULL', mode: 'null' },
    ], { title: `Batch edit ${r.table}.${colName}: set it to` });
    if (!mode) return null;
    if (mode.mode === 'null') return { mode: 'null' };
    if (mode.mode === 'value') {
      const v = await vscode.window.showInputBox({ title: `New value for ${r.table}.${colName}`, prompt: 'Typed as the column asks: 42 in an INTEGER column is a number, 007 stays text. Empty text is an empty string, not NULL.', value: '' });
      if (v === undefined) return null;
      return { mode: 'value', value: { t: 'auto', v } };
    }
    const e = await vscode.window.showInputBox({ title: `SQL expression for ${r.table}.${colName}`, prompt: 'One expression on the row, for example upper(name), price * 1.1, trim(email), name || \' \' || city. No semicolon.', value: '', validateInput: v => (v && v.trim() ? null : 'Type an expression.') });
    if (!e) return null;
    return { mode: 'expr', expr: e };
  }

  async function confirm(p) {
    const items = [
      { label: `$(check) Stage the change (${n(p.count)} row${p.count === 1 ? '' : 's'})`, detail: 'One change in the pending list. Undo takes it back. Save writes the file (backup first).', go: true },
      ...p.sample.map(([a, b]) => ({ label: `$(arrow-right) ${a}  →  ${b}`, description: 'preview' })),
      { label: '$(close) Cancel', go: false },
    ];
    const pick = await vscode.window.showQuickPick(items, { title: p.label, placeHolder: `Preview: the first ${p.sample.length} of ${n(p.count)} rows (old → new). Nothing is staged yet.` });
    return !!(pick && pick.go);
  }

  /**
   * One batch edit in a viewer tab. at: { row, col, version, r0, r1 } (the focus and the selected rows) or the tab's
   * last focus. True when a try was used (the change was staged).
   */
  async function run(tab, at) {
    if (!(await pro.allow(TOOL))) return false;
    const f = at || tab.focus || {};
    const r = await tab.request({ type: 'batchInfo', r0: f.r0, r1: f.r1, col: f.col, version: f.version });
    if (!r.ok) { info(r.message); return false; }
    if (!r.inView) { info(`No rows in view in ${r.table}. Clear the filter, or add rows first.`); return false; }
    const col = await pickColumn(r, Number.isInteger(f.col) ? f.col : 0);
    if (col === null) return false; // Escape: no try
    const scope = await pickScope(r);
    if (!scope) return false;
    const colName = r.columns[col].name;
    for (;;) {
      const v = await pickValue(r, colName);
      if (!v) return false;
      const op = { col, scope, r0: f.r0 === undefined ? f.row : f.r0, r1: f.r1 === undefined ? f.row : f.r1, ...v };
      const p = await tab.request({ type: 'batchPreview', op });
      if (!p.ok) {
        const again = await vscode.window.showWarningMessage(`Batch edit: ${p.message}`, 'Change it');
        if (again === 'Change it') continue;
        return false;
      }
      if (!p.count) { info('No rows to change.'); return false; }
      if (!(await confirm(p))) return false;
      // Editing must be on to stage. It asks the same questions as the Enable editing button (another program, -wal).
      if (!tab.editing && !(await tab.enableEditing())) return false;
      const a = await tab.request({ type: 'batchApply', op });
      if (!a.ok) { vscode.window.showErrorMessage(`Batch edit: ${a.message}`); return false; }
      await pro.spend(TOOL);
      if (tab.panel && typeof tab.panel.reveal === 'function' && !tab.panel.active) tab.panel.reveal(tab.panel.viewColumn);
      return true;
    }
  }

  /** A webview message (already validated): batchEdit from the Table tools menu. */
  function onWebview(tab, msg) {
    return run(tab, msg.row === null ? null : { row: msg.row, col: msg.col, version: msg.version, r0: msg.r0, r1: msg.r1 });
  }

  /** Palette, Pro tools row, DB tools pick, status bar and title bar pick: the viewer of arg (a Uri) or the active one. */
  async function command(arg) {
    const isUri = arg && typeof arg === 'object' && typeof arg.scheme === 'string' && typeof arg.path === 'string';
    const tab = (isUri && tabs.forUri(arg)) || tabs.active();
    if (!tab) {
      if (!(await pro.allow(TOOL))) return false;
      info('Open a database in SQLite Editor and pick a table, then start Batch Edit a Column.');
      return false;
    }
    if (!tab.local) { info('Editing works for database files on this computer. This one stays read-only.'); return false; }
    return run(tab, null);
  }

  function register(context) {
    context.subscriptions.push(vscode.commands.registerCommand('sqliteTableViewer.batchEdit', arg => command(arg)));
  }

  return { run, onWebview, command, register, TOOL };
}

module.exports = { createBatchEdit, TOOL };
