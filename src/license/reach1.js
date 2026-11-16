'use strict';

// TRIES1 (15 Nov, owner decision 09:40): 1 free try per Pro tool (was 3).
const DEFAULT_TRIES = 1;
const CLOSED_KEY = 'zovo.reach1.closed';

function triesLabel(left) {
  const n = Math.max(0, Number(left) || 0);
  return n === DEFAULT_TRIES ? `${n} free ${n === 1 ? 'try' : 'tries'}` : `${n} ${n === 1 ? 'try' : 'tries'} left`;
}

function remainingTries(globalState, key, tools, maximum = DEFAULT_TRIES) {
  const used = globalState && typeof globalState.get === 'function' ? globalState.get(key) || {} : {};
  return Object.fromEntries((tools || []).map((tool) => [tool.id, Math.max(0, maximum - (Number(used[tool.id]) || 0))]));
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function commandUri(command, args) {
  return `command:${command}?${encodeURIComponent(JSON.stringify(args))}`;
}

function renderToolbarRow({ tools = [], tries = {}, commandPrefix, closed = false, getProLabel = 'Get Zovo Pro' } = {}) {
  if (closed || !Array.isArray(tools) || tools.length === 0) return '';
  const buttons = tools.map((tool) => {
    if (!tool || !tool.id || !tool.title || !tool.command) return '';
    const label = triesLabel(tries[tool.id]);
    return `<a class="zovo-reach1-tool" href="${esc(commandUri(tool.command, [{ surface: 'toolbar' }]))}" aria-label="${esc(`${tool.title}, ${label}`)}">${esc(tool.title)} <small>${esc(label)}</small></a>`;
  }).filter(Boolean).join('');
  if (!buttons) return '';
  const buy = commandUri(`${commandPrefix}.getPro`, [{ surface: 'toolbar' }]);
  return `<nav class="zovo-reach1" aria-label="Zovo Pro tools">${buttons}<a class="zovo-reach1-buy" href="${esc(buy)}">${esc(getProLabel)}</a><button class="zovo-reach1-close" type="button" aria-label="Close Pro tools row">×</button></nav>`;
}

function bindToolbarRow(root, { session = globalThis.sessionStorage, key = CLOSED_KEY } = {}) {
  if (!root || typeof root.addEventListener !== 'function') return { dispose() {} };
  const click = (event) => {
    const close = event.target && event.target.closest && event.target.closest('.zovo-reach1-close');
    if (!close) return;
    if (session && typeof session.setItem === 'function') session.setItem(key, '1');
    const row = close.closest('.zovo-reach1');
    if (row) row.hidden = true;
  };
  root.addEventListener('click', click);
  return { dispose() { root.removeEventListener('click', click); } };
}

function isClosed(session = globalThis.sessionStorage, key = CLOSED_KEY) {
  return !!(session && typeof session.getItem === 'function' && session.getItem(key) === '1');
}

function explorerMenus(tools) {
  if (!Array.isArray(tools)) return [];
  return tools.filter((t) => t && t.command && t.title && Array.isArray(t.extensions) && t.extensions.length)
    .flatMap((tool) => tool.extensions.map((extension) => ({
      command: tool.command,
      title: `Zovo Pro: ${tool.title}`,
      when: `resourceExtname == ${extension.startsWith('.') ? extension : `.${extension}`}`,
      group: 'zovoPro@1',
    })));
}

// ---- CONV3 (wave18, 16 Nov 2026, REACH1 picks 1, 2 and 5) ----
// The moment of value is the free try. Right after it counts, the Pro tools row shows one line (never a popup, toast or
// modal): "You used your free try of <tool> on <file>. Zovo Pro keeps it on, USD 19 once. See Zovo Pro". Its link runs
// <prefix>.getPro with { surface: 'pick', direct: true }: the license Worker page, tagged <install id>_pick_<listing>.
// The line closes with the row (its close button) and is gone when Pro is on. The file name of the try is kept on this
// computer only (globalState TRIED_ON_KEY, tool id -> file name), so the Pro panel can name it too.
const TRIED_ON_KEY = 'zovo.reach1.triedOn';
const PRICE_ONE = 19;

/** The last path part of a Uri, a Uri string or a path; '' for nothing. At most 120 characters. */
function fileNameOf(u) {
  try {
    if (!u) return '';
    const p = typeof u === 'string' ? (/^[a-z][a-z0-9+.-]*:/i.test(u) ? decodeURIComponent(new URL(u).pathname) : u) : String(u.path || u.fsPath || '');
    return p.split(/[\\/]/).filter(Boolean).pop().slice(0, 120);
  } catch (e) { return ''; }
}

/** The row's result line after a free try. note: { title, file }. '' without a note or a command prefix. */
function renderUsedLine(note, commandPrefix) {
  if (!note || !note.title || !commandPrefix) return '';
  const on = note.file ? ` on ${note.file}` : '';
  const href = commandUri(`${commandPrefix}.getPro`, [{ surface: 'pick', direct: true }]);
  return `<span class="zovo-reach1-used" role="status">You used your free try of ${esc(note.title)}${esc(on)}. Zovo Pro keeps it on, USD ${PRICE_ONE} once. <a class="zovo-reach1-used-buy" href="${esc(href)}">See Zovo Pro</a></span>`;
}
/** CSS for the result line (a full-width line under the row's links). */
const USED_CSS = '.zovo-reach1 .zovo-reach1-used{flex-basis:100%;white-space:normal;color:var(--vscode-foreground)}'
  + '.zovo-reach1 .zovo-reach1-used a{margin-left:2px}';

/** The status bar text: the first tool with a free try left, "$(tools) <tool>: 1 free try"; "$(tools) Pro tools" after. */
function statusText(tools, tries) {
  const t = (Array.isArray(tools) ? tools : []).find((x) => x && x.title && (Number((tries || {})[x.id]) || 0) > 0);
  return t ? `$(tools) ${t.title}: ${triesLabel(tries[t.id])}` : '$(tools) Pro tools';
}

/**
 * The Pro panel's value line (the copy of Hex 0.3.14): names the tool and the file of the free try.
 * o: { tool, file, tried (the free try is used), others (the count of the listing's other Pro tools), product }
 */
function valueLine({ tool, file = '', tried = true, others = 0, product = '' } = {}) {
  const n = Math.max(0, Number(others) || 0);
  const with_ = n > 0 && product ? `, with the other ${n} Pro ${n === 1 ? 'tool' : 'tools'} of ${product}` : '';
  if (!tried) return `Zovo Pro turns on ${tool} for every file${with_}.`;
  return `You tried ${tool} once for free${file ? ` on ${file}` : ''}. Zovo Pro keeps it on for every file${with_}.`;
}

/** The file name of a tool's free try on this computer ('' when unknown). */
function triedOn(globalState, id) {
  try { const v = ((globalState && globalState.get(TRIED_ON_KEY)) || {})[id]; return typeof v === 'string' ? v : ''; } catch (e) { return ''; }
}

/**
 * Sees a free try count: compares the tries left now with the last values. o: { globalState, tools: [{ id, title }],
 * triesOf(tool) -> tries left }. check(file) returns the new note { id, title, file } or null, and keeps the file name
 * in globalState. base() takes the first values (call it before the first run).
 */
function createUsedTracker({ globalState, tools, triesOf }) {
  const list = (Array.isArray(tools) ? tools : []).filter((t) => t && t.id && t.title);
  let last = null;
  let note = null;
  const now = () => { const m = {}; for (const t of list) { let n; try { n = Number(triesOf(t)); } catch (e) { n = NaN; } m[t.id] = Number.isFinite(n) ? n : null; } return m; };
  function base() { if (!last) last = now(); }
  function check(file) {
    const cur = now();
    let hit = null;
    if (last) for (const t of list) if (cur[t.id] !== null && last[t.id] !== null && cur[t.id] < last[t.id]) hit = t;
    last = cur;
    if (!hit) return null;
    note = { id: hit.id, title: hit.title, file: fileNameOf(file) };
    if (note.file && globalState && typeof globalState.update === 'function') {
      try {
        const m = Object.assign({}, globalState.get(TRIED_ON_KEY) || {}, { [hit.id]: note.file });
        Promise.resolve(globalState.update(TRIED_ON_KEY, m)).catch(() => {});
      } catch (e) { /* the file name is optional */ }
    }
    return note;
  }
  return { base, check, get note() { return note; }, clear() { note = null; } };
}

module.exports = {
  DEFAULT_TRIES, CLOSED_KEY, triesLabel, remainingTries, renderToolbarRow, bindToolbarRow, isClosed, explorerMenus,
  TRIED_ON_KEY, fileNameOf, renderUsedLine, USED_CSS, statusText, valueLine, triedOn, createUsedTracker,
};
