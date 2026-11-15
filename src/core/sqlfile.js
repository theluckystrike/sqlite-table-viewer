'use strict';
// PROVAL3 (0.4.9), Zovo Pro "Run SQL from .sql files": the text work, with no VS Code and no database in it.
// - split a .sql file into statements (comments, strings, quoted names and CREATE TRIGGER ... END bodies are kept whole)
// - find the statement under the cursor
// - find the parameters (?, ?NNN, :name, @name, $name) and put the typed values in as SQL literals
// - what to complete at the cursor: table names, or the columns of a table or alias before a dot

const { quoteIdent } = require('./sqlutil');

/**
 * Same length as text: comments become spaces (newlines kept), the inside of quotes becomes spaces.
 * keepNames: quoted names ("x", [x], `x`) are kept, only 'strings' and comments are blanked.
 */
function maskKeep(text, keepNames = false) {
  const s = String(text);
  const out = s.split('');
  let i = 0;
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' '; };
  while (i < s.length) {
    const c = s[i];
    const d = s[i + 1];
    if (c === '-' && d === '-') { let j = i; while (j < s.length && s[j] !== '\n') j++; blank(i, j); i = j; continue; }
    if (c === '/' && d === '*') { const j = s.indexOf('*/', i + 2); const e = j < 0 ? s.length : j + 2; blank(i, e); i = e; continue; }
    if (c === "'" || c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1;
      for (;;) {
        if (j >= s.length) break;
        if (s[j] === close) { if (close !== ']' && s[j + 1] === close) { j += 2; continue; } break; }
        j++;
      }
      if (!keepNames || c === "'") blank(i + 1, Math.min(j, s.length));
      i = j + 1;
      continue;
    }
    i++;
  }
  return out.join('');
}

const TRIGGER_RE = /^\s*create\s+(temp\s+|temporary\s+)?trigger\b/i;
const count = (re, s) => (s.match(re) || []).length;

function lineOf(text, offset) {
  let n = 0;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * Statements of a SQL text. Each: { sql, start, end, line } where start/end are offsets of the statement's text
 * (leading comments left out, the semicolon not included) and line is the 0-based line of start.
 */
function splitStatements(text) {
  const s = String(text);
  const m = maskKeep(s);
  const out = [];
  let segStart = 0;
  const push = (a, b) => {
    const seg = m.slice(a, b);
    const lead = seg.search(/\S/);
    if (lead < 0) return;
    let end = b;
    while (end > a && /\s/.test(m[end - 1])) end--;
    // the statement text ends at its last real character (a trailing comment is left out)
    const start = a + lead;
    out.push({ sql: s.slice(start, end), start, end, line: lineOf(s, start) });
  };
  for (let i = 0; i < m.length; i++) {
    if (m[i] !== ';') continue;
    const seg = m.slice(segStart, i);
    if (TRIGGER_RE.test(seg)) {
      // a trigger body has its own semicolons: split only after the END that closes BEGIN (CASE ... END counted)
      const ends = count(/\bend\b/gi, seg);
      const cases = count(/\bcase\b/gi, seg);
      if (!/\bbegin\b/i.test(seg) || ends <= cases || !/\bend\s*$/i.test(seg.trim())) continue;
    }
    push(segStart, i);
    segStart = i + 1;
  }
  push(segStart, m.length);
  return out;
}

/** The statement at offset: the one that holds it, else one that ends on the same line before it, else the next one. */
function statementAt(text, offset) {
  const list = splitStatements(text);
  if (!list.length) return null;
  const s = String(text);
  const within = list.find(st => offset >= st.start && offset <= st.end + 1);
  if (within) return within;
  const line = lineOf(s, offset);
  const before = list.filter(st => st.end <= offset);
  const prev = before[before.length - 1];
  if (prev && lineOf(s, prev.end) === line) return prev;
  const next = list.find(st => st.start >= offset);
  return next || prev || null;
}

/** Statements that only wrap others: skipped in a run, because every change is staged until Save. */
function isTransactionWord(sql) {
  return /^\s*(begin(\s+(deferred|immediate|exclusive))?(\s+transaction)?|commit(\s+transaction)?|end(\s+transaction)?)\s*;?\s*$/i.test(maskKeep(sql));
}

/**
 * Parameters of one statement, in SQLite's numbering: ? takes the next number, ?NNN sets it, a name keeps its first
 * number. Returns { slots: [{ index, name, label }], tokens: [{ start, end, index }] }.
 */
function findParams(sql) {
  const s = String(sql);
  const m = maskKeep(s);
  const tokens = [];
  const slots = new Map();
  const names = new Map();
  let max = 0;
  const re = /\?(\d{0,6})|([:@$])([A-Za-z_][A-Za-z0-9_]*)/g;
  let x;
  while ((x = re.exec(m))) {
    const prev = m[x.index - 1] || ' ';
    if (x[2] && /[A-Za-z0-9_:@$]/.test(prev)) continue; // a::b, name@host, $ inside a word
    if (x[1] === undefined && x[2] === undefined) continue;
    let index;
    let name = null;
    if (x[2]) {
      name = x[2] + x[3];
      if (names.has(name)) index = names.get(name);
      else { index = ++max; names.set(name, index); }
    } else if (x[1]) {
      index = Number(x[1]);
      if (!index) continue;
      max = Math.max(max, index);
    } else index = ++max;
    tokens.push({ start: x.index, end: x.index + x[0].length, index });
    if (!slots.has(index)) slots.set(index, { index, name, label: name || `?${index}` });
    else if (name && !slots.get(index).name) Object.assign(slots.get(index), { name, label: name });
  }
  return { slots: [...slots.values()].sort((a, b) => a.index - b.index), tokens };
}

const INT_RE = /^[+-]?\d+$/;
const REAL_RE = /^[+-]?(\d+\.\d*|\.\d+|\d+)(e[+-]?\d+)?$/i;

/**
 * A typed value as a SQL literal: NULL, a number as typed, 'quoted text' as typed (it must be one valid literal),
 * X'hex' as typed, anything else is text (quoted here). Returns { ok, literal, kind } or { ok: false, message }.
 */
function literalOf(input) {
  const v = String(input === undefined || input === null ? '' : input);
  const t = v.trim();
  if (/^null$/i.test(t)) return { ok: true, literal: 'NULL', kind: 'NULL' };
  if (INT_RE.test(t)) return { ok: true, literal: t.replace(/^\+/, ''), kind: 'integer' };
  if (REAL_RE.test(t)) return { ok: true, literal: t.replace(/^\+/, ''), kind: 'real' };
  if (/^'.*'$/s.test(t) && t.length >= 2) {
    if (/^'(?:[^']|'')*'$/s.test(t)) return { ok: true, literal: t, kind: 'text' };
    return { ok: false, message: "Double a quote inside quoted text, like 'it''s'." };
  }
  if (/^x'.*'$/is.test(t)) {
    if (/^x'([0-9a-f]{2})*'$/i.test(t)) return { ok: true, literal: t, kind: 'blob' };
    return { ok: false, message: "A BLOB is X' followed by pairs of hex digits and a closing quote, like X'00ff'." };
  }
  return { ok: true, literal: "'" + v.replace(/'/g, "''") + "'", kind: 'text' };
}

/** sql with every parameter token replaced by the literal of its slot (values: Map or object index -> literal). */
function bindLiterals(sql, values) {
  const { tokens } = findParams(sql);
  const get = i => (values instanceof Map ? values.get(i) : values[i]);
  let out = String(sql);
  for (const t of [...tokens].sort((a, b) => b.start - a.start)) {
    const lit = get(t.index);
    if (lit === undefined) throw new Error(`No value for parameter ${t.index}.`);
    out = out.slice(0, t.start) + lit + out.slice(t.end);
  }
  return out;
}

// ---------- completion ----------

const NOT_ALIAS = new Set(['where', 'join', 'inner', 'left', 'right', 'full', 'cross', 'natural', 'outer', 'on', 'using', 'group', 'order', 'limit', 'having', 'union', 'except', 'intersect', 'set', 'values', 'select', 'as', 'window', 'returning', 'default', 'indexed', 'not']);
const NAME = String.raw`(?:"(?:[^"]|"")+"|\[[^\]]+\]|` + '`[^`]+`' + String.raw`|[A-Za-z_][A-Za-z0-9_$]*)`;

function unquote(n) {
  const s = String(n);
  if (s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replace(/""/g, '"');
  if ((s.startsWith('[') && s.endsWith(']')) || (s.startsWith('`') && s.endsWith('`'))) return s.slice(1, -1);
  return s;
}

/** Tables named in a statement after FROM, JOIN, UPDATE or INTO, with their aliases: [{ table, alias }]. */
function tableRefs(sql) {
  const s = String(sql);
  const src = maskKeep(s, true); // strings and comments blanked, quoted names kept (they can be table names)
  const re = new RegExp(String.raw`\b(?:from|join|update|into)\s+(` + NAME + String.raw`(?:\s*\.\s*` + NAME + String.raw`)?)(?:\s+(?:as\s+)?(` + NAME + '))?', 'gi');
  const out = [];
  let x;
  while ((x = re.exec(src))) {
    const parts = x[1].split(/\s*\.\s*/);
    const table = unquote(parts[parts.length - 1]);
    let alias = x[2] ? unquote(x[2]) : null;
    if (alias && NOT_ALIAS.has(alias.toLowerCase())) alias = null;
    out.push({ table, alias });
  }
  // FROM a, b c: the names after a comma in the same FROM list
  const listRe = new RegExp(String.raw`,\s*(` + NAME + String.raw`)(?:\s+(?:as\s+)?(` + NAME + '))?', 'g');
  const fromRe = /\bfrom\b([\s\S]*?)(?=\b(where|group|order|limit|having|union|except|intersect|window|join|on)\b|\)|$)/gi;
  let f;
  while ((f = fromRe.exec(src))) {
    let y;
    while ((y = listRe.exec(f[1]))) {
      const t = unquote(y[1]);
      if (/^\(/.test(y[1]) || NOT_ALIAS.has(t.toLowerCase())) continue;
      let alias = y[2] ? unquote(y[2]) : null;
      if (alias && NOT_ALIAS.has(alias.toLowerCase())) alias = null;
      out.push({ table: t, alias });
    }
  }
  return out;
}

/** What to complete at offset in a statement: { qualifier, prefix } (qualifier = the name before a dot, or null). */
function completionContext(sql, offset) {
  const before = String(sql).slice(0, offset);
  const q = before.match(new RegExp('(' + NAME + String.raw`)\s*\.\s*([A-Za-z0-9_$]*)$`));
  if (q) return { qualifier: unquote(q[1]), prefix: q[2] };
  const p = before.match(/([A-Za-z0-9_$]*)$/);
  return { qualifier: null, prefix: p ? p[1] : '' };
}

/** A name as it must be typed: plain when it is a simple word that is not a keyword, else in double quotes. */
const KEYWORDS = new Set('abort action add after all alter always analyze and as asc attach autoincrement before begin between by cascade case cast check collate column commit conflict constraint create cross current current_date current_time current_timestamp database default deferrable deferred delete desc detach distinct do drop each else end escape except exclude exclusive exists explain fail filter first following for foreign from full generated glob group groups having if ignore immediate in index indexed initially inner insert instead intersect into is isnull join key last left like limit match materialized natural no not nothing notnull null nulls of offset on or order others outer over partition plan pragma preceding primary query raise range recursive references regexp reindex release rename replace restrict returning right rollback row rows savepoint select set table temp temporary then ties to transaction trigger unbounded union unique update using vacuum values view virtual when where window with without'.split(' '));
function typeName(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !KEYWORDS.has(name.toLowerCase()) ? name : quoteIdent(name);
}

/**
 * Completion items for a schema [{ name, kind, columns: [{ name, type, pk }] }] at offset in a statement.
 * Returns [{ label, insert, kind: 'table'|'view'|'column', detail }].
 */
function completions(schema, sql, offset) {
  const ctx = completionContext(sql, offset);
  const byName = new Map(schema.map(t => [t.name.toLowerCase(), t]));
  const refs = tableRefs(sql);
  const col = (t, c) => ({ label: c.name, insert: typeName(c.name), kind: 'column', detail: `${t.name}.${c.name}${c.type ? ' ' + c.type : ''}${c.pk ? ' (primary key)' : ''}` });
  if (ctx.qualifier) {
    const q = ctx.qualifier.toLowerCase();
    const ref = refs.find(r => r.alias && r.alias.toLowerCase() === q);
    const t = byName.get(ref ? ref.table.toLowerCase() : q);
    return t ? t.columns.map(c => col(t, c)) : [];
  }
  const items = schema.map(t => ({ label: t.name, insert: typeName(t.name), kind: t.kind === 'view' ? 'view' : 'table', detail: `${t.kind} · ${t.columns.length} column${t.columns.length === 1 ? '' : 's'}` }));
  const used = refs.map(r => byName.get(r.table.toLowerCase())).filter(Boolean);
  const seen = new Set();
  for (const t of used) {
    if (seen.has(t.name)) continue;
    seen.add(t.name);
    for (const c of t.columns) items.push(col(t, c));
  }
  return items;
}

module.exports = { maskKeep, splitStatements, statementAt, isTransactionWord, findParams, literalOf, bindLiterals, tableRefs, completionContext, completions, typeName, lineOf };
