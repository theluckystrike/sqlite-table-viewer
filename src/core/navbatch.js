'use strict';
// PROVAL3 (0.4.9): the database side of two Zovo Pro tools, inside a Session (the worker thread).
// - Run SQL from .sql files: a batch of statements from the host (parameters already put in as literals). Read
//   statements become result sets the grid can switch between; writes go through the same staged path as the SQL
//   box (only with editing on). The schema digest feeds table and column completion in .sql files.
// - Follow foreign keys: the parent row of a key and the rows in other tables that point to a row. A jump opens the
//   table with the key pinned (an exact match on the key columns, bound as parameters), and Back returns to the
//   view before the jump.
// The Pro gates are in the host (src/sqlFiles.js, src/fkNav.js). Messages that do Pro work (sqlBatch, fkTargets,
// fkOpen) come only from the host: src/core/protocol.js never lets the webview send them. Back, showing another
// result set of a run that already happened, and removing a pin are free.

const U = require('./sqlutil');
const F = require('./sqlfile');

const NAV_MAX = 50;
const CHILD_COUNT_CAP = 100000;
const SCHEMA_MAX = 2000;
const NAV_TYPES = new Set(['sqlBatch', 'showResult', 'closeResults', 'sqlSchema', 'fkTargets', 'fkOpen', 'fkBack', 'fkUnpin']);

/** A short text for a value in a label: 'Ann', 42, NULL, X'00ff…'. */
function show(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'bigint' || typeof v === 'number') return String(v);
  if (v instanceof Uint8Array) return "X'" + U.toHex(v.subarray(0, 8)) + (v.length > 8 ? '…' : '') + "'";
  const s = String(v);
  return "'" + (s.length > 40 ? s.slice(0, 40) + '…' : s).replace(/\s+/g, ' ') + "'";
}

/** WHERE parts for an exact match of cols to values. BigInt goes through CAST so 64-bit keys stay exact. */
function matchSql(cols, values) {
  const parts = [];
  const params = [];
  cols.forEach((c, i) => {
    const v = values[i];
    const col = c === '_rowid_' ? '_rowid_' : U.quoteIdent(c);
    if (v === null || v === undefined) parts.push(`${col} IS NULL`);
    else if (typeof v === 'bigint') { parts.push(`${col} = CAST(? AS INTEGER)`); params.push(v.toString()); } else { parts.push(`${col} = ?`); params.push(v); }
  });
  return { sql: parts.join(' AND '), params };
}

const pairs = (cols, values) => cols.map((c, i) => `${c} = ${show(values[i])}`).join(' and ');
const shortSql = sql => { const t = String(sql).replace(/\s+/g, ' ').trim(); return t.length > 60 ? t.slice(0, 60) + '…' : t; };

function installNav(Session) {
  const P = Session.prototype;
  const base = { whereSql: P.whereSql, state: P.state, restore: P.restore, metaMessage: P.metaMessage, handle: P.handle };

  // ---------- pins (the key of a jump) ----------
  P.whereSql = function () {
    const w = base.whereSql.call(this);
    const pins = this.source && this.source.pins;
    if (!pins || !pins.length) return w;
    const m = matchSql(pins.map(p => p.column), pins.map(p => p.value));
    return { sql: (w.sql ? w.sql + ' AND ' : ' WHERE ') + m.sql, params: [...w.params, ...m.params] };
  };

  P.state = function () {
    const st = base.state.call(this);
    if (st && this.source && this.source.pins) st.pins = this.source.pins;
    return st;
  };

  P.restore = function (st) {
    const out = base.restore.call(this, st);
    if (!st || !st.pins || !this.source || this.source.kind !== 'table' || this.source.name !== st.name) return out;
    this.source.pins = st.pins;
    let again;
    try { again = this.refresh(true); } catch { this.source.pins = null; again = this.refresh(true); }
    return [...out.filter(m => m.type !== 'meta' && m.type !== 'view'), ...again.map(m => (m.type === 'meta' ? { ...m, keep: true } : m))];
  };

  P.metaMessage = function (ms) {
    const m = base.metaMessage.call(this, ms);
    const s = this.source;
    m.pins = s && s.pins ? s.pins.map(p => ({ column: p.column, value: show(p.value) })) : null;
    m.fk = this.fkMeta();
    m.nav = this.navStack ? this.navStack.length : 0;
    m.results = this.resultsInfo();
    if (this._navFocus) m.navFocus = this._navFocus;
    return m;
  };

  P.handle = function (msg) {
    // The viewer opens the first table by itself when the file opens. A .sql run that reached a new tab first wins.
    if (msg.type === 'openTable' && msg.auto && this.source) return [this.metaMessage(0)];
    if (!NAV_TYPES.has(msg.type)) return base.handle.call(this, msg);
    try {
      return this.handleNav(msg);
    } catch (e) {
      const message = U.friendlyOpenError(e);
      return [msg.hostReq ? { type: 'hostReply', hostReq: msg.hostReq, ok: false, message } : { type: 'error', message, transient: true }];
    } finally {
      this._navFocus = null;
    }
  };

  P.handleNav = function (msg) {
    const reply = (ok, data) => ({ type: 'hostReply', hostReq: msg.hostReq, ok, ...data });
    switch (msg.type) {
      case 'sqlBatch': return this.runBatch(msg.statements || [], reply, msg.file || '');
      case 'sqlSchema': return [reply(true, { schema: this.schemaDigest() })];
      case 'showResult': return this.showResult(msg.index);
      case 'closeResults': this.results = null; return [{ type: 'results', results: null }];
      case 'fkTargets': return [this.fkTargets(msg, reply)];
      case 'fkOpen': return this.fkOpen(msg, reply);
      case 'fkBack': return this.fkBack();
      case 'fkUnpin':
        if (!this.source || !this.source.pins) return [];
        this.source.pins = null;
        return this.refresh(true);
      default: return [];
    }
  };

  // ---------- Run SQL from .sql files ----------
  P.resultsInfo = function () {
    const r = this.results;
    if (!r) return null;
    const s = this.source;
    const cur = r.items[r.active];
    const active = cur && s && (s.kind === 'query' || s.kind === 'list') && s.sql === cur.sql ? r.active : -1;
    return { items: r.items.map(i => ({ label: i.label, line: i.line, rows: i.rows, more: i.more })), active, summary: r.summary, file: r.file || '' };
  };

  /** statements: [{ sql, line }] (line 0-based, for messages); file: the .sql file name for the results bar. Stops at the first error; nothing after it runs. */
  P.runBatch = function (statements, reply, file) {
    const t0 = Date.now();
    const items = [];
    let changes = 0;
    let staged = 0;
    let skipped = 0;
    let wrote = false;
    let lastMeta = null;
    const finish = (ok, data) => {
      const out = [];
      if (wrote) out.push(this.objectsMessage(), this.pendingMessage());
      const summary = { ran: items.length + staged, results: items.length, changes, staged, skipped, ms: Date.now() - t0, ok };
      if (items.length) this.results = { items, active: items.length - 1, summary, file: file || '' };
      else if (this.results) { this.results.summary = summary; this.results.file = file || ''; }
      else this.results = { items: [], active: -1, summary, file: file || '' };
      if (lastMeta) out.push(lastMeta); // the last statement was a read: its grid is ready
      else if (this.source) {
        try { out.push(...this.refresh(true)); } catch (e) { out.push({ type: 'error', message: U.friendlyOpenError(e), transient: true }); }
      }
      out.push({ type: 'results', results: this.resultsInfo() });
      out.push(reply(ok, { ...data, summary, schema: ok ? this.schemaDigest() : undefined }));
      return out;
    };
    for (let i = 0; i < statements.length; i++) {
      const st = statements[i];
      const sql = String(st.sql || '');
      if (F.isTransactionWord(sql)) { skipped++; continue; }
      const check = U.checkReadOnly(sql);
      if (check.ok) {
        const prev = this.source;
        const out = this.runSql(sql);
        const err = out.find(m => m.type === 'sqlError' || m.type === 'error');
        if (err) { this.source = prev; return finish(false, { index: i, line: st.line, message: err.message }); }
        const done = out.find(m => m.type === 'sqlDone');
        lastMeta = out.find(m => m.type === 'meta') || null;
        items.push({ sql: U.trimStatement(sql), line: st.line, label: shortSql(sql), rows: done ? done.rows : this.viewCount, more: !!(done && done.more) });
      } else {
        if (!this.edit || !this.runWriteSql) return finish(false, { index: i, line: st.line, message: 'This statement changes the database. Turn on editing first.', needsEdit: true });
        const out = this.runWriteSql(sql, check);
        wrote = wrote || out.some(m => m.type === 'pending');
        lastMeta = null;
        const err = out.find(m => m.type === 'sqlError');
        if (err) return finish(false, { index: i, line: st.line, message: err.message });
        const done = out.find(m => m.type === 'sqlDone');
        staged++;
        if (done && !done.ddl) changes += Number(done.rows) || 0;
      }
    }
    return finish(true, {});
  };

  P.showResult = function (index) {
    const r = this.results;
    const it = r && r.items[index];
    if (!it) return [];
    const out = this.runSql(it.sql).filter(m => m.type !== 'sqlDone');
    if (out.some(m => m.type === 'sqlError')) return out.map(m => (m.type === 'sqlError' ? { type: 'error', message: m.message, transient: true } : m));
    r.active = index;
    return [...out, { type: 'results', results: this.resultsInfo() }];
  };

  /** Tables and views with their columns, for completion in .sql files. */
  P.schemaDigest = function () {
    const o = this.objects;
    const list = [...o.tables.filter(t => !t.system).map(t => [t.name, 'table']), ...o.views.map(v => [v.name, 'view'])].slice(0, SCHEMA_MAX);
    return list.map(([name, kind]) => {
      let columns = [];
      try {
        columns = this.all(`PRAGMA table_xinfo(${U.quoteIdent(name)})`).rows
          .filter(r => Number(r[6] || 0) !== 1)
          .map(r => ({ name: String(r[1]), type: String(r[2] || ''), pk: Number(r[5]) > 0 }));
      } catch { /* a view over a missing table */ }
      return { name, kind, columns };
    });
  };

  // ---------- Follow foreign keys ----------
  P.pkColumns = function (table) {
    try {
      return this.all(`PRAGMA table_info(${U.quoteIdent(table)})`).rows.filter(r => Number(r[5]) > 0).sort((a, b) => Number(a[5]) - Number(b[5])).map(r => String(r[1]));
    } catch { return []; }
  };

  /** Every usable foreign key of the database: [{ child, from: [cols], parent, to: [cols] }]. Cached per schema. */
  P.fkIndex = function () {
    if (this._fk && this._fk.objects === this.objects) return this._fk.list;
    const list = [];
    const tables = this.objects.tables;
    for (const t of tables) {
      if (t.virtual) continue;
      let rows;
      try { rows = this.all(`PRAGMA foreign_key_list(${U.quoteIdent(t.name)})`).rows; } catch { continue; }
      const by = new Map();
      for (const r of [...rows].sort((a, b) => Number(a[0]) - Number(b[0]) || Number(a[1]) - Number(b[1]))) {
        const id = Number(r[0]);
        if (!by.has(id)) by.set(id, { child: t.name, parent: String(r[2]), from: [], to: [] });
        const f = by.get(id);
        f.from.push(String(r[3]));
        f.to.push(r[4] === null ? null : String(r[4]));
      }
      for (const f of by.values()) {
        const p = tables.find(x => x.name.toLowerCase() === f.parent.toLowerCase());
        if (!p) continue; // the parent table is missing: nothing to jump to
        f.parent = p.name;
        if (f.to.some(c => c === null)) {
          const pk = this.pkColumns(p.name);
          if (pk.length !== f.from.length) continue;
          f.to = pk;
        }
        list.push(f);
      }
    }
    this._fk = { objects: this.objects, list };
    return list;
  };

  /** For the grid: which columns are keys to a parent, and whether other tables point to this one. */
  P.fkMeta = function () {
    const s = this.source;
    if (!s || s.kind !== 'table' || !s.isTable) return null;
    let list;
    try { list = this.fkIndex(); } catch { return null; }
    const cols = {};
    for (const f of list.filter(x => x.child === s.name)) for (const c of f.from) cols[c] = (cols[c] ? cols[c] + ', ' : '') + `${f.parent}(${f.to.join(', ')})`;
    const children = list.filter(x => x.parent === s.name);
    return { cols, referenced: children.length, refTables: [...new Set(children.map(x => x.child))].slice(0, 20) };
  };

  P.rowValues = function (row, exprs) {
    const s = this.source;
    const w = this.whereSql();
    return this.all(`SELECT ${exprs.join(', ')} FROM ${s.from}${w.sql}${this.orderSql()} LIMIT 1 OFFSET ?`, [...w.params, row]).rows[0] || null;
  };

  P.countMatch = function (table, cols, values, cap) {
    const m = matchSql(cols, values);
    return Number(this.one(`SELECT COUNT(*) FROM (SELECT 1 FROM ${U.quoteIdent(table)} WHERE ${m.sql} LIMIT ${cap})`, m.params));
  };

  /**
   * msg: { row, col, want: 'parent' | 'children' | 'all', version }. Lists where the row can go:
   * [{ kind: 'parent'|'child', table, cols, values, count, label, isNull }]. Reads only.
   */
  P.fkTargets = function (msg, reply) {
    const s = this.source;
    if (!s || s.kind !== 'table' || !s.isTable) return reply(false, { message: 'Open a table first. Foreign keys link tables, not views or query results.' });
    if (msg.version !== undefined && msg.version !== this.version) return reply(false, { message: 'The view changed. Click the cell again.' });
    const row = Number(msg.row);
    if (!Number.isInteger(row) || row < 0 || row >= this.viewCount) return reply(false, { message: 'That row is no longer in view.' });
    const list = this.fkIndex();
    const want = msg.want || 'all';
    const targets = [];
    if (want !== 'children') {
      const colName = s.columns[msg.col] ? s.columns[msg.col].name : null;
      for (const f of list.filter(x => x.child === s.name && (want === 'all' || x.from.includes(colName)))) {
        const values = this.rowValues(row, f.from.map(U.quoteIdent));
        if (!values) continue;
        const isNull = values.some(v => v === null);
        targets.push({ kind: 'parent', table: f.parent, cols: f.to, values, from: f.from, isNull, count: isNull ? 0 : this.countMatch(f.parent, f.to, values, 2), label: `${f.parent} where ${pairs(f.to, values)}` });
      }
    }
    if (want !== 'parent') {
      for (const f of list.filter(x => x.parent === s.name)) {
        const values = this.rowValues(row, f.to.map(c => (c === '_rowid_' ? '_rowid_' : U.quoteIdent(c))));
        if (!values) continue;
        const isNull = values.some(v => v === null);
        targets.push({ kind: 'child', table: f.child, cols: f.from, values, isNull, count: isNull ? 0 : this.countMatch(f.child, f.from, values, CHILD_COUNT_CAP), capped: CHILD_COUNT_CAP, label: `${f.child} where ${pairs(f.from, values)}` });
      }
    }
    return reply(true, { table: s.name, targets, fkCount: list.filter(x => x.child === s.name || x.parent === s.name).length });
  };

  /** msg: { target: { table, cols, values }, focus: { r, c } }. Opens the table with the key pinned. */
  P.fkOpen = function (msg, reply) {
    const t = msg.target || {};
    if (!t.table || !this.objects.tables.some(x => x.name === t.table) || !Array.isArray(t.cols) || !Array.isArray(t.values) || t.cols.length !== t.values.length || !t.cols.length) {
      return [reply(false, { message: 'That table is no longer in the database.' })];
    }
    const before = this.state();
    const opened = this.openTable(t.table);
    if (opened.some(m => m.type === 'error')) {
      if (before) this.restore(before);
      return [...opened, reply(false, { message: (opened.find(m => m.type === 'error') || {}).message || 'Not opened.' })];
    }
    if (!this.navStack) this.navStack = [];
    if (before) this.navStack.push({ st: before, focus: msg.focus || null });
    if (this.navStack.length > NAV_MAX) this.navStack.shift();
    this.source.pins = t.cols.map((c, i) => ({ column: c, value: t.values[i] }));
    const ci = this.source.columns.findIndex(c => c.name === t.cols[0]);
    this._navFocus = { r: 0, c: Math.max(0, ci) };
    const out = this.refresh(true);
    return [...out, reply(true, { rows: this.viewCount, table: t.table })];
  };

  /** Back to the view before the last jump, with the row that was in focus. */
  P.fkBack = function () {
    if (!this.navStack || !this.navStack.length) return [];
    const { st, focus } = this.navStack.pop();
    this._navFocus = focus || null;
    const out = this.restore(st);
    if (!out.some(m => m.type === 'meta')) return [...out, ...(this.source ? this.refresh(true) : [])];
    return out;
  };
}

module.exports = { installNav, matchSql, show, NAV_TYPES };
