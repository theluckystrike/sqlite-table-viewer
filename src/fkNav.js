'use strict';
// PROVAL3 (0.4.9) Zovo Pro tool "Follow foreign keys" (tool id fkNav): from a cell in a foreign key column, jump to
// the parent row; from a row, list the rows in other tables that point to it and open them. Back returns to the view
// before the jump (free, in the viewer).
// Ways in, all after a click: the viewer's "Parent row" and "Rows that point here" buttons and right-click menu, the
// Pro tools row, the status bar and title bar Pro pick, and the palette command "Follow Foreign Keys from the
// Selected Cell (Pro)".
// Counting, as the other Pro tools: pro.allow() before any work, pro.spend() after the jump showed its rows. Every
// jump is checked, in any table, tab, file or session. Escape in the list, a NULL key, a key with no row, a table
// no other table points to, or an error use no try. Pro on: never a panel.
// The parent-key help while editing (a new row gets an existing parent key, src/core/editing.js) stays free.

const TOOL = 'fkNav';

function createFkNav({ vscode, pro, tabs }) {
  const info = m => { vscode.window.showInformationMessage(m); };

  function explain(want, r) {
    if (want === 'parent') return 'This column is not a foreign key, so it points to no parent row.';
    if (want === 'children') return `No table has a foreign key to ${r.table}, so no rows point here.`;
    return r.fkCount ? 'Click a cell in a row first.' : `${r.table} has no foreign keys, and no table points to it.`;
  }

  function why(t) {
    if (t.isNull) return `The key ${t.from ? t.from.join(', ') : t.cols.join(', ')} is NULL in this row, so it points to no row in ${t.table}.`;
    if (t.kind === 'parent') return `No row in ${t.table} has ${t.label.replace(/^.*? where /, '')}. The key points to a missing row.`;
    return `No rows in ${t.table} point to this row.`;
  }

  const rowsText = t => (t.count >= (t.capped || Infinity) ? `${(t.count - 1).toLocaleString('en-US')}+ rows` : `${t.count.toLocaleString('en-US')} row${t.count === 1 ? '' : 's'}`);

  async function choose(targets, table) {
    const items = targets.map(t => ({
      label: `${t.kind === 'parent' ? '$(arrow-up)' : '$(arrow-down)'} ${t.table}`,
      description: t.label.replace(/^.*? where /, 'where '),
      detail: t.kind === 'parent' ? 'Parent row: the row this key points to' : `${rowsText(t)} in ${t.table} point to this row`,
      target: t,
    }));
    const p = await vscode.window.showQuickPick(items, { title: `Follow a foreign key from ${table}`, placeHolder: 'Pick where to go (Back in the viewer returns here)' });
    return p ? p.target : null;
  }

  /**
   * One jump from a viewer tab. want: 'parent' (the focused cell's key), 'children' (rows that point to the focused
   * row) or 'all' (a list of both). at: { row, col, version } or the tab's last focus. True when a try was used.
   */
  async function follow(tab, want, at) {
    if (!(await pro.allow(TOOL))) return false;
    const f = at || tab.focus;
    if (!f || f.row === null || f.row === undefined) { info('Click a cell in a table first, then follow its foreign key.'); return false; }
    const r = await tab.request({ type: 'fkTargets', row: f.row, col: f.col, version: f.version, want });
    if (!r.ok) { info(r.message); return false; }
    if (!r.targets.length) { info(explain(want, r)); return false; }
    const usable = r.targets.filter(t => !t.isNull && t.count > 0);
    if (!usable.length) { info(r.targets.length === 1 ? why(r.targets[0]) : 'None of the keys of this row lead to a row: they are NULL or point to missing rows, and no rows point here.'); return false; }
    const t = usable.length === 1 && want !== 'all' ? usable[0] : await choose(usable, r.table);
    if (!t) return false; // Escape: no try
    const o = await tab.request({ type: 'fkOpen', target: { table: t.table, cols: t.cols, values: t.values }, focus: { r: f.row, c: f.col } });
    if (!o.ok) { vscode.window.showErrorMessage(`Not opened: ${o.message}`); return false; }
    await pro.spend(TOOL);
    if (tab.panel && typeof tab.panel.reveal === 'function' && !tab.panel.active) tab.panel.reveal(tab.panel.viewColumn);
    return true;
  }

  /** A webview message (already validated): fkParent or fkChildren from the buttons or the right-click menu. */
  function onWebview(tab, msg) {
    return follow(tab, msg.type === 'fkParent' ? 'parent' : 'children', { row: msg.row, col: msg.col, version: msg.version });
  }

  /** Palette, Pro tools row, status bar and title bar pick: the viewer of arg (a Uri) or the active one. */
  async function command(arg) {
    const isUri = arg && typeof arg === 'object' && typeof arg.scheme === 'string' && typeof arg.path === 'string';
    const tab = (isUri && tabs.forUri(arg)) || tabs.active();
    if (!tab) {
      if (!(await pro.allow(TOOL))) return false;
      info('Open a database in SQLite Editor, click a cell in a table, then follow its foreign keys.');
      return false;
    }
    return follow(tab, 'all');
  }

  function register(context) {
    context.subscriptions.push(vscode.commands.registerCommand('sqliteTableViewer.followForeignKeys', arg => command(arg)));
  }

  return { follow, onWebview, command, register, TOOL };
}

module.exports = { createFkNav, TOOL };
