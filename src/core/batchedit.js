'use strict';
// PRO7B (0.4.16): the database side of the Zovo Pro tool "Batch Edit a Column", inside a Session (the worker thread).
// One UPDATE sets one column on many rows: the selected rows (by row key) or every row the current filter, search
// and foreign key pin show. The new value is a fixed value, NULL or a SQL expression on the row.
// The change goes through the same staged path as every edit (src/core/editing.js stage()): one SAVEPOINT, one line
// in the pending list, Undo takes it back, and nothing reaches the file before the user clicks Save (backup first,
// then an atomic replace, as before).
// The Pro gate is in the host (src/batchEdit.js). These messages come only from the host: src/core/protocol.js never
// lets the webview send them.

const U = require('./sqlutil');
const E = require('./edit');

const BATCH_TYPES = new Set(['batchInfo', 'batchPreview', 'batchApply']);
const BATCH_MAX = 100000; // selected rows by key; the "rows in view" scope has no limit (one WHERE)
const SAMPLE = 5;
const EXPR_MAX = 2000;

/** A short text for a value in the preview. */
function show(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'bigint' || typeof v === 'number') return String(v);
  if (v instanceof Uint8Array) return "X'" + U.toHex(v.subarray(0, 8)) + (v.length > 8 ? '…' : '') + "'";
  const s = String(v).replace(/\s+/g, ' ');
  return "'" + (s.length > 40 ? s.slice(0, 40) + '…' : s) + "'";
}

/**
 * Checks a SQL expression typed by the user. One expression only: no semicolon outside quotes and comments, so it
 * cannot add a second statement. Returns '' when it may be used, else the reason.
 */
function exprProblem(expr) {
  const s = String(expr || '');
  if (!s.trim()) return 'Type a SQL expression, for example upper(name) or price * 1.1.';
  if (s.length > EXPR_MAX) return `The expression is longer than ${EXPR_MAX} characters.`;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const j = s.indexOf(ch, i + 1);
      if (j < 0) return 'A quote is not closed.';
      i = j + 1;
      // a doubled quote ('it''s') is two quoted parts in a row; the loop handles it
      continue;
    }
    if (ch === '[') { const j = s.indexOf(']', i + 1); if (j < 0) return 'A [ is not closed.'; i = j + 1; continue; }
    if (ch === '-' && s[i + 1] === '-') { const j = s.indexOf('\n', i); i = j < 0 ? s.length : j + 1; continue; }
    if (ch === '/' && s[i + 1] === '*') { const j = s.indexOf('*/', i + 2); if (j < 0) return 'A comment is not closed.'; i = j + 2; continue; }
    if (ch === ';') return 'Type one expression, with no semicolon. It sets the column; it is not a statement.';
    i++;
  }
  return '';
}

function installBatch(Session) {
  const P = Session.prototype;
  const base = { handle: P.handle };

  P.handle = function (msg) {
    if (!BATCH_TYPES.has(msg.type)) return base.handle.call(this, msg);
    const reply = (ok, data) => ({ type: 'hostReply', hostReq: msg.hostReq, ok, ...data });
    try {
      switch (msg.type) {
        case 'batchInfo': return [this.batchInfo(msg, reply)];
        case 'batchPreview': return [this.batchPreview(msg, reply)];
        default: return this.batchApply(msg, reply);
      }
    } catch (e) {
      return [reply(false, { message: U.friendlyOpenError(e) })];
    }
  };

  /** Why this view cannot be batch edited ('' = it can). Does not need editing on: the host turns it on after. */
  P.batchReason = function () {
    const s = this.source;
    if (!s) return 'Open a table first.';
    if (s.kind !== 'table') return 'Batch edit works on a table. Query results and lists are read-only. Open a table on the left.';
    if (!s.isTable) return 'Views are read-only. Open a table on the left.';
    if (!s.key) return 'This table has no usable row key, so its rows cannot be edited here.';
    return '';
  };

  /** msg: { r0, r1, col, version }. The table, its columns, the rows in view and the selected rows. */
  P.batchInfo = function (msg, reply) {
    const why = this.batchReason();
    if (why) return reply(false, { message: why });
    if (msg.version !== undefined && msg.version !== null && msg.version !== this.version) return reply(false, { message: 'The view changed. Click a cell again, then start Batch Edit.' });
    const s = this.source;
    const w = this.whereSql();
    const inView = Number(this.one(`SELECT COUNT(*) FROM ${s.from}${w.sql}`, w.params));
    const total = w.sql ? Number(this.one(`SELECT COUNT(*) FROM ${s.from}`)) : inView;
    let selected = 0;
    if (Number.isInteger(msg.r0) && Number.isInteger(msg.r1) && msg.r1 >= msg.r0) selected = Math.max(0, Math.min(msg.r1, inView - 1) - msg.r0 + 1);
    return reply(true, {
      table: s.name, inView, total, filtered: !!w.sql, selected,
      col: Number.isInteger(msg.col) ? msg.col : 0,
      columns: s.columns.map(c => ({ name: c.name, declared: c.declared || '', type: c.type, generated: !!c.generated, pk: !!c.pk, notnull: !!c.notnull })),
      editing: !!this.edit,
    });
  };

  /**
   * The UPDATE for a batch: { sql, params, label, shown, newSql, newParams, where, whereParams, count }, or { error }.
   * o: { col, scope: 'selection' | 'view', r0, r1, mode: 'value' | 'null' | 'expr', value: { t, v }, expr }
   */
  P.batchPlan = function (o) {
    const why = this.batchReason();
    if (why) return { error: why };
    const s = this.source;
    const c = s.columns[o.col];
    if (!c) return { error: 'Pick a column.' };
    if (c.generated) return { error: `${c.name} is a generated column. SQLite computes it.` };
    let newSql, newParams, what;
    if (o.mode === 'null') { newSql = 'NULL'; newParams = []; what = 'NULL'; }
    else if (o.mode === 'value') {
      const r = E.toValue(o.value, c.type);
      if (!r.ok) return { error: r.message };
      newSql = '?'; newParams = [r.value]; what = show(r.value);
    } else if (o.mode === 'expr') {
      const p = exprProblem(o.expr);
      if (p) return { error: p };
      newSql = `(${o.expr})`; newParams = [];
      const one = String(o.expr).replace(/\s+/g, ' ').trim();
      what = one.length > 50 ? one.slice(0, 50) + '…' : one;
    } else return { error: 'Pick what to set.' };
    let where, whereParams, count, scopeText;
    if (o.scope === 'selection') {
      const r0 = Number(o.r0), r1 = Number(o.r1);
      if (!Number.isInteger(r0) || !Number.isInteger(r1) || r1 < r0 || r0 < 0) return { error: 'Select the rows first (click a row number, then Shift+click another).' };
      const want = r1 - r0 + 1;
      if (want > BATCH_MAX) return { error: `Select at most ${BATCH_MAX.toLocaleString('en-US')} rows, or use "Every row in view" with a filter.` };
      const keys = this.keysFor(r0, want);
      if (!keys.length) return { error: 'The selected rows are no longer in view.' };
      const kw = this.keyWhere(keys);
      where = ` WHERE ${kw.sql}`; whereParams = kw.params; count = keys.length;
      scopeText = `${count.toLocaleString('en-US')} selected row${count === 1 ? '' : 's'}`;
    } else if (o.scope === 'view') {
      const w = this.whereSql();
      where = w.sql; whereParams = w.params;
      count = Number(this.one(`SELECT COUNT(*) FROM ${s.from}${w.sql}`, w.params));
      scopeText = w.sql ? `${count.toLocaleString('en-US')} row${count === 1 ? '' : 's'} in view (filter on)` : `all ${count.toLocaleString('en-US')} row${count === 1 ? '' : 's'}`;
    } else return { error: 'Pick the rows.' };
    const col = U.quoteIdent(c.name);
    const sql = `UPDATE ${s.from} SET ${col} = ${newSql}${where}`;
    const params = [...newParams, ...whereParams];
    const label = `Batch edit ${s.name}.${c.name} = ${what} on ${scopeText}`;
    const shown = o.scope === 'selection' && count > 50
      ? `UPDATE ${s.from} SET ${col} = ${E.inlineParams(newSql, newParams)} WHERE … /* ${count} rows by key */;`
      : E.inlineParams(sql, params) + ';';
    return { sql, params, label, shown, newSql, newParams, where, whereParams, count, column: c.name, table: s.name, scopeText };
  };

  /** The row count and the first old and new values. Changes nothing. */
  P.batchPreview = function (msg, reply) {
    const plan = this.batchPlan(msg.op || {});
    if (plan.error) return reply(false, { message: plan.error });
    const s = this.source;
    const col = U.quoteIdent(plan.column);
    let sample = [];
    try {
      const r = this.all(`SELECT ${col}, ${plan.newSql} FROM ${s.from}${plan.where}${this.orderSql()} LIMIT ${SAMPLE}`, [...plan.newParams, ...plan.whereParams]);
      sample = r.rows.map(x => [show(x[0]), show(x[1])]);
    } catch (e) {
      return reply(false, { message: `The expression does not run: ${String((e && e.message) || e).replace(/^Error: /, '')}.` });
    }
    return reply(true, { count: plan.count, sample, label: plan.label, sql: plan.shown, table: plan.table, column: plan.column, scopeText: plan.scopeText });
  };

  /** Stage the UPDATE as one change. Needs editing on. Returns the grid, the pending list and the reply. */
  P.batchApply = function (msg, reply) {
    if (!this.edit) return [reply(false, { message: 'Editing is off. Click Enable editing first.' })];
    const plan = this.batchPlan(msg.op || {});
    if (plan.error) return [reply(false, { message: plan.error })];
    if (!plan.count) return [reply(false, { message: 'No rows to change.' })];
    let changed = 0;
    const r = this.stage(plan.label, plan.shown, () => { this.db.run(plan.sql, plan.params); changed = this.db.getRowsModified(); });
    if (!r.ok) return [reply(false, { message: `${r.message} Nothing was staged.` })];
    const flash = `Batch edit: ${changed.toLocaleString('en-US')} row${changed === 1 ? '' : 's'} changed in ${plan.table}.${plan.column}. Staged: Undo takes it back, Save writes it (backup first).`;
    return [...this.afterChange(false, [{ type: 'flash', message: flash }]), reply(true, { changed, label: plan.label })];
  };
}

module.exports = { installBatch, exprProblem, BATCH_TYPES, BATCH_MAX };
