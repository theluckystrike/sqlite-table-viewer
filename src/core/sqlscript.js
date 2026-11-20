'use strict';
// PRO8 (0.4.17): the database side of the Zovo Pro tool "Export as a SQL Script", inside a Session (the worker thread).
// Two kinds of script:
// 1. The whole database (or one table): the schema and every row, in the order of the sqlite3 shell's .dump
//    (PRAGMA foreign_keys=OFF, one transaction, tables with their rows, sqlite_sequence, then indexes, triggers and
//    views). The script loads into an empty SQLite database again and gives the same rows.
// 2. Rows of the open table (the selected rows, or every row the filter, search and foreign key pin show) as INSERT,
//    upsert (INSERT ... ON CONFLICT DO UPDATE), UPDATE or DELETE statements by primary key (or rowid).
// Values come from SQLite's own quote(): exact REAL digits, X'..' blobs, '' quotes. A text value with a NUL character
// (quote() stops at it) is written as CAST(X'..' AS TEXT). Nothing changes in the database: only SELECTs run here.
// The Pro gate is in the host (src/sqlScript.js). src/core/protocol.js never lets the webview send these messages.

const U = require('./sqlutil');

const SCRIPT_TYPES = new Set(['scriptInfo', 'scriptBuild']);
const SCRIPT_MAX_BYTES = 200 * 1024 * 1024; // the script is built in memory; bigger databases get a message
const SELECTION_MAX = 100000;
const FORMS = ['insert', 'upsert', 'update', 'delete'];

class TooBig extends Error {}
// the shadow tables of FTS3, FTS4, FTS5 and R*Tree virtual tables (made by CREATE VIRTUAL TABLE itself)
const SHADOW = /^_(content|segments|segdir|docsize|stat|data|idx|config|node|parent|rowid)$/;

const q = U.quoteIdent;
/** One SQL expression that gives the SQL literal of a column value (quote(), with the NUL-safe text form). */
const litExpr = col => `CASE WHEN typeof(${col}) = 'text' AND instr(${col}, char(0)) > 0 THEN 'CAST(X''' || hex(${col}) || ''' AS TEXT)' ELSE quote(${col}) END`;

/** Columns of a table: { name, pk (1-based or 0), generated, hidden }, from PRAGMA table_xinfo. */
function tableColumns(session, name) {
  const r = session.all(`PRAGMA table_xinfo(${q(name)})`).rows;
  return r.map(x => ({ name: String(x[1]), pk: Number(x[5]) || 0, hidden: Number(x[6]) || 0 }))
    .map(c => ({ ...c, generated: c.hidden >= 2, insertable: c.hidden === 0 }));
}

/** The key of a table for UPDATE and DELETE: the primary key columns, else the rowid name, else null. */
function tableKey(session, name, cols) {
  const pk = cols.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
  if (pk.length) return { cols: pk, rowid: false };
  const obj = session.all("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?", [name]).rows[0];
  const sql = obj ? String(obj[0] || '') : '';
  if (/\bWITHOUT\s+ROWID\b/i.test(sql) || /^\s*CREATE\s+VIRTUAL\b/i.test(sql)) return null;
  const alias = ['rowid', '_rowid_', 'oid'].find(a => !cols.some(c => c.name.toLowerCase() === a));
  return alias ? { cols: [alias], rowid: true } : null;
}

/** A writer that keeps chunks and stops at the size limit. */
function writer(limit) {
  const parts = [];
  let bytes = 0;
  return {
    line(s) {
      bytes += Buffer.byteLength(s) + 1;
      if (bytes > limit) throw new TooBig();
      parts.push(s);
    },
    get bytes() { return bytes; },
    text() { return parts.join('\n') + '\n'; },
  };
}

function stamp(now) {
  const d = now ? new Date(now) : new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Steps through a SELECT whose columns are SQL literals. fn(literals) per row. */
function eachRow(session, sql, params, fn) {
  const st = session.db.prepare(sql);
  try {
    if (params && params.length) st.bind(params);
    while (st.step()) fn(st.get());
  } finally { st.free(); }
}

function installScript(Session) {
  const P = Session.prototype;
  const base = { handle: P.handle };

  P.handle = function (msg) {
    if (!SCRIPT_TYPES.has(msg.type)) return base.handle.call(this, msg);
    const reply = (ok, data) => ({ type: 'hostReply', hostReq: msg.hostReq, ok, ...data });
    try {
      return [msg.type === 'scriptInfo' ? this.scriptInfo(msg, reply) : this.scriptBuild(msg, reply)];
    } catch (e) {
      if (e instanceof TooBig) return [reply(false, { message: `The script would be larger than ${SCRIPT_MAX_BYTES / 1024 / 1024} MB. Export fewer rows (filter the table first), or one table at a time.` })];
      return [reply(false, { message: U.friendlyOpenError(e) })];
    }
  };

  /** The open table of this tab, when its rows can be scripted: { name, cols, key } or { reason }. */
  P.scriptTable = function () {
    const s = this.source;
    if (!s) return { reason: 'No table is open.' };
    if (s.kind !== 'table') return { reason: 'Query results have no table to write statements for.' };
    if (!s.isTable) return { reason: `${s.name} is a view. Statements for rows need a table.` };
    const obj = this.all("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?", [s.name]).rows[0];
    if (obj && /^\s*CREATE\s+VIRTUAL\b/i.test(String(obj[0] || ''))) return { reason: `${s.name} is a virtual table.` };
    const cols = tableColumns(this, s.name);
    return { name: s.name, cols, key: tableKey(this, s.name, cols) };
  };

  /** msg: { r0, r1, version }. What the host can offer: tables, the open table, rows in view, selected rows. */
  P.scriptInfo = function (msg, reply) {
    const tables = this.all("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid").rows.map(r => String(r[0]));
    const other = Number(this.one("SELECT COUNT(*) FROM sqlite_schema WHERE type IN ('index','trigger','view') AND sql IS NOT NULL"));
    const t = this.scriptTable();
    const out = { tables: tables.length, objects: other, pending: this.edit ? this.edit.pending.length : 0, fileSize: this.fileSize };
    if (t.reason) return reply(true, { ...out, table: null, tableReason: t.reason, openName: this.source ? this.source.name : null });
    const w = this.whereSql();
    const inView = Number(this.one(`SELECT COUNT(*) FROM ${this.source.from}${w.sql}`, w.params));
    const total = w.sql ? Number(this.one(`SELECT COUNT(*) FROM ${this.source.from}`)) : inView;
    let selected = 0;
    if (msg.version !== undefined && msg.version !== null && msg.version === this.version
      && Number.isInteger(msg.r0) && Number.isInteger(msg.r1) && msg.r1 >= msg.r0) selected = Math.max(0, Math.min(msg.r1, inView - 1) - msg.r0 + 1);
    const settable = t.cols.filter(c => c.insertable && !(t.key && t.key.cols.includes(c.name))).length;
    return reply(true, {
      ...out, table: t.name, inView, total, filtered: !!w.sql, selected,
      key: t.key ? t.key.cols : null, rowidKey: !!(t.key && t.key.rowid), settable,
      forms: {
        insert: '',
        upsert: !t.key || t.key.rowid ? `${t.name} has no primary key, so an upsert has no conflict target.` : settable ? '' : `Every column of ${t.name} is in the primary key.`,
        update: !t.key ? `${t.name} has no primary key or rowid.` : settable ? '' : `Every column of ${t.name} is in the key, so UPDATE has nothing to set.`,
        delete: !t.key ? `${t.name} has no primary key or rowid.` : '',
      },
    });
  };

  /** Schema and rows: scope 'db' (every table) or 'table' (the open table). */
  P.scriptDump = function (scope, w, now) {
    const only = scope === 'table' ? this.scriptTable() : null;
    if (only && only.reason) return { error: only.reason };
    const name = this.scriptName || 'database';
    w.line(`-- SQL script of ${scope === 'table' ? `the table ${only.name} in ` : ''}${name}, written by SQLite Editor (Zovo Pro) on ${stamp(now)}.`);
    w.line('-- Run it on an empty SQLite database to make the same tables and rows. It does not change the source file.');
    const pend = this.edit ? this.edit.pending.length : 0;
    if (pend) w.line(`-- It has the ${pend} staged change${pend === 1 ? '' : 's'} that ${pend === 1 ? 'is' : 'are'} not saved to the file yet.`);
    w.line('PRAGMA foreign_keys=OFF;');
    w.line('BEGIN TRANSACTION;');
    const sel = only
      ? this.all("SELECT name, type, sql FROM sqlite_schema WHERE type = 'table' AND name = ?", [only.name]).rows
      : this.all("SELECT name, type, sql FROM sqlite_schema WHERE sql NOT NULL AND type = 'table' AND name NOT IN ('sqlite_sequence') ORDER BY rowid").rows;
    let tables = 0, rows = 0, virtual = 0, stat = false;
    const virtualNames = [];
    for (const [n0, , s0] of sel) {
      const n = String(n0), sql = String(s0 || '');
      if (/^sqlite_stat/i.test(n)) {
        if (!/^sqlite_stat1$/i.test(n)) continue;
        // as the sqlite3 shell: ANALYZE makes sqlite_stat1, then its rows (not counted as a table or as rows)
        stat = true; w.line('ANALYZE sqlite_schema;');
        eachRow(this, `SELECT ${['tbl', 'idx', 'stat'].map(c => litExpr(c)).join(', ')} FROM sqlite_stat1`, null, r => w.line(`INSERT INTO sqlite_stat1(tbl,idx,stat) VALUES(${r.join(',')});`));
        continue;
      } else if (/^sqlite_/i.test(n)) continue;
      else if (/^\s*CREATE\s+VIRTUAL\b/i.test(sql)) {
        virtual++; virtualNames.push(n);
        w.line(`-- ${n} is a virtual table: the script makes it, but its rows are not in the script.`);
        w.line(sql + ';');
        continue;
      } else if (virtualNames.some(v => n.startsWith(v + '_') && SHADOW.test(n.slice(v.length)))) continue; // a shadow table: the virtual table makes it
      else w.line(sql + ';');
      const cols = tableColumns(this, n).filter(c => c.insertable);
      if (!cols.length) { tables++; continue; }
      const list = cols.map(c => q(c.name)).join(',');
      const head = `INSERT INTO ${q(n)}(${list}) VALUES(`;
      eachRow(this, `SELECT ${cols.map(c => litExpr(q(c.name))).join(', ')} FROM ${q(n)}`, null, r => { w.line(head + r.join(',') + ');'); rows++; });
      tables++;
    }
    if (!only) {
      const hasSeq = Number(this.one("SELECT COUNT(*) FROM sqlite_schema WHERE type = 'table' AND name = 'sqlite_sequence'"));
      if (hasSeq) {
        const seq = this.all("SELECT name, seq FROM sqlite_sequence").rows;
        if (seq.length) {
          w.line('DELETE FROM sqlite_sequence;');
          for (const [a, b] of seq) w.line(`INSERT INTO sqlite_sequence(name,seq) VALUES(${U.quoteValue(a)},${U.quoteValue(b)});`);
        }
      }
    }
    const rest = only
      ? this.all("SELECT name, sql FROM sqlite_schema WHERE sql NOT NULL AND type IN ('index','trigger') AND tbl_name = ? ORDER BY rowid", [only.name]).rows
      : this.all("SELECT name, sql FROM sqlite_schema WHERE sql NOT NULL AND type IN ('index','trigger','view') ORDER BY rowid").rows;
    for (const [, sql] of rest) w.line(String(sql) + ';');
    w.line('COMMIT;');
    return { tables, rows, objects: rest.length, virtual, stat, label: only ? `the table ${only.name}` : 'the whole database' };
  };

  /** Statements for rows of the open table. scope 'view' | 'selection'; form insert | upsert | update | delete. */
  P.scriptRows = function (o, w, now) {
    const t = this.scriptTable();
    if (t.reason) return { error: t.reason };
    if (!FORMS.includes(o.form)) return { error: 'Pick the kind of statement.' };
    const keyCols = t.key ? t.key.cols : [];
    if (o.form !== 'insert' && !keyCols.length) return { error: `${t.name} has no primary key or rowid.` };
    if (o.form === 'upsert' && t.key.rowid) return { error: `${t.name} has no primary key, so an upsert has no conflict target.` };
    const ins = t.cols.filter(c => c.insertable);
    const keySet = new Set(keyCols);
    const sets = ins.filter(c => !keySet.has(c.name));
    if ((o.form === 'update' || o.form === 'upsert') && !sets.length) return { error: `Every column of ${t.name} is in the key, so there is nothing to set.` };
    const s = this.source;
    const wh = this.whereSql();
    let limit = '', params = [...wh.params], scopeText;
    if (o.scope === 'selection') {
      const r0 = Number(o.r0), r1 = Number(o.r1);
      if (!Number.isInteger(r0) || !Number.isInteger(r1) || r1 < r0 || r0 < 0) return { error: 'Select the rows first (click a row number, then Shift+click another).' };
      if (o.version !== undefined && o.version !== null && o.version !== this.version) return { error: 'The view changed. Select the rows again.' };
      const n = r1 - r0 + 1;
      if (n > SELECTION_MAX) return { error: `Select at most ${SELECTION_MAX.toLocaleString('en-US')} rows, or use the rows in view.` };
      limit = ' LIMIT ? OFFSET ?'; params.push(n, r0);
      scopeText = 'selected rows';
    } else if (o.scope === 'view') scopeText = wh.sql ? 'rows in view (filter on)' : 'all rows';
    else return { error: 'Pick the rows.' };
    // the key values first (rowid aliases are plain names here), then the columns of the statement
    const keyExpr = keyCols.map(k => (t.key.rowid ? litExpr(k) : litExpr(q(k))));
    const used = o.form === 'delete' ? [] : ins;
    const sql = `SELECT ${[...keyExpr, ...used.map(c => litExpr(q(c.name)))].join(', ') || '1'} FROM ${s.from}${wh.sql}${this.orderSql()}${limit}`;
    const T = q(t.name);
    const keyName = k => (t.key.rowid ? k : q(k));
    const where = r => keyCols.map((k, i) => `${keyName(k)} = ${r[i]}`).join(' AND ');
    const forms = { insert: 'INSERT', upsert: 'INSERT ... ON CONFLICT DO UPDATE (upsert)', update: 'UPDATE', delete: 'DELETE' };
    w.line(`-- ${forms[o.form]} statements for the ${scopeText} of ${t.name} in ${this.scriptName || 'database'}, written by SQLite Editor (Zovo Pro) on ${stamp(now)}.`);
    if (t.key && t.key.rowid && o.form !== 'insert') w.line(`-- ${t.name} has no primary key: the rows are matched by rowid. That works on this database and on copies of it.`);
    const pend = this.edit ? this.edit.pending.length : 0;
    if (pend) w.line(`-- The values include the ${pend} staged change${pend === 1 ? '' : 's'} that ${pend === 1 ? 'is' : 'are'} not saved to the file yet.`);
    w.line('BEGIN TRANSACTION;');
    let rows = 0;
    const nk = keyCols.length;
    const list = ins.map(c => q(c.name)).join(', ');
    const target = keyCols.map(q).join(', ');
    eachRow(this, sql, params, r => {
      const vals = r.slice(nk);
      if (o.form === 'insert') w.line(`INSERT INTO ${T} (${list}) VALUES (${vals.join(', ')});`);
      else if (o.form === 'upsert') w.line(`INSERT INTO ${T} (${list}) VALUES (${vals.join(', ')}) ON CONFLICT (${target}) DO UPDATE SET ${sets.map(c => `${q(c.name)} = excluded.${q(c.name)}`).join(', ')};`);
      else if (o.form === 'update') {
        const byName = new Map(ins.map((c, i) => [c.name, vals[i]]));
        w.line(`UPDATE ${T} SET ${sets.map(c => `${q(c.name)} = ${byName.get(c.name)}`).join(', ')} WHERE ${where(r)};`);
      } else w.line(`DELETE FROM ${T} WHERE ${where(r)};`);
      rows++;
    });
    w.line('COMMIT;');
    return { tables: 1, rows, objects: 0, form: o.form, label: `${rows.toLocaleString('en-US')} row${rows === 1 ? '' : 's'} of ${t.name} (${scopeText})` };
  };

  /** msg.op: { scope: 'db' | 'table' | 'view' | 'selection', form, r0, r1, version }. Returns the script text. */
  P.scriptBuild = function (msg, reply) {
    const o = msg.op || {};
    this.scriptName = typeof msg.fileName === 'string' ? msg.fileName.replace(/[\r\n]+/g, ' ').slice(0, 200) : '';
    const w = writer(msg.maxBytes || SCRIPT_MAX_BYTES);
    const r = o.scope === 'db' || o.scope === 'table' ? this.scriptDump(o.scope, w, msg.now) : this.scriptRows(o, w, msg.now);
    if (r.error) return reply(false, { message: r.error });
    if (!r.rows && (o.scope === 'view' || o.scope === 'selection')) return reply(false, { message: 'No rows to write.' });
    return reply(true, { text: w.text(), bytes: w.bytes, ...r });
  };
}

module.exports = { installScript, tableColumns, tableKey, litExpr, SCRIPT_TYPES, SCRIPT_MAX_BYTES, FORMS };
