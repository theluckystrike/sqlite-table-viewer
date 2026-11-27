'use strict';
// REACH1 (wave18, lane REACHA): the Pro tools where users already work.
// - A quiet "Pro tools" row inside the viewer's own toolbar (never a popup, toast or modal, never over the file):
//   one small link per Pro tool with "1 free try" or "0 tries left", then "Get Zovo Pro" and a close button. The
//   row is rendered by the shared module (license/reach1.js, MODULE_VERSION 2026-11-12.reach1).
// - One command per tool, <prefix>.zovoPro.<id>, titled "Zovo Pro: <tool>", for the Explorer right-click menu.
//   From the Explorer (VS Code passes the clicked Uri) the tool runs on that file and a card checkout from its Pro
//   panel carries <install id>_ctx. From the row it runs on the open file and carries <install id>_toolbar. The tool's
//   own gate: 1 free try (TRIES2, was 3), then the Pro panel, only after the user's click.
// - <prefix>.zovoPro.hideRow is the row's close button: the row stays hidden in every viewer of this window until
//   VS Code restarts (also kept in the webview's sessionStorage).
// - No row when Pro is on, when the product's "show Pro features" setting is off, after a close, or with no tools.
// Nothing here runs at activation beyond registering commands: no network, no message, no timer.
// CYCLE2A (wave18): two more quiet ways in, both only after a click, never a popup, toast or modal:
// - a status bar item "Pro tools" that shows only while one of this extension's viewers is the active tab
//   (hidden with Pro on, with the "show Pro features" setting off, and after the row's close button);
// - "Zovo Pro Tools" in the "..." menu of the viewer's editor title bar (<prefix>.zovoPro.title).
// Both open one quick pick: each Pro tool with its free tries, then Get Zovo Pro. A card checkout started from
// there carries <install id>_status or <install id>_title. Free tools stay free.
const reach1 = require('./license/reach1');
// CONV4 (wave18, 17 Nov 2026, REACH1 pick 1; module 2026-11-16.conv3, as the CONV3 hosts):
// - Right after a free try counts (from the row, the Explorer, the title bar, the status bar or the palette), the row
//   shows one more line: "You used your free try of <tool> on <file>. Zovo Pro keeps it on, USD 19 once. See Zovo Pro".
//   The link opens the license Worker page directly, tagged <install id>_pick_<listing>. It is a line in the row, never
//   a popup, toast or modal. It goes with the row's close button, and it is gone when Pro is on.
// - A viewer tab that comes back gets the current row (the tab reloads the HTML it was opened with when its webview
//   was not kept), so the line and the tries labels are right there too.

let current = null; // the surface of the tool run in progress: 'ctx', 'toolbar', 'title' or 'status'
// Surfaces a click inside the editor can carry (CYCLE2A adds the title bar menu and the status bar item).
// REACH2: 'also' is the quiet "Also: <tool> (1 free try)" line in the row, shown right after a related free action.
const VIEW_SURFACES = ['toolbar', 'title', 'status', 'also', 'cell'];

/** The surface of the Pro tool run in progress ('ctx', 'toolbar') or null. */
function currentSurface() { return current; }

/** The requirePro detail object with the surface of the run in progress, so the card link is tagged _ctx/_toolbar. */
function withSurface(detail) {
  if (!current) return detail;
  if (detail && typeof detail === 'object') return Object.assign({}, detail, { surface: current });
  if (typeof detail === 'string') return { detail, surface: current };
  return { surface: current };
}

const TOOLBAR_ARGS = encodeURIComponent(JSON.stringify([{ surface: 'toolbar' }]));

const CSS = `.zovo-reach1-slot{display:block}
.zovo-reach1{display:flex;flex-wrap:wrap;align-items:center;gap:3px 6px;padding:3px 8px;font:11px/1.5 var(--vscode-font-family,sans-serif);color:var(--vscode-descriptionForeground);background:var(--vscode-editorWidget-background,transparent);border-bottom:1px solid var(--vscode-panel-border,transparent)}
.zovo-reach1[hidden]{display:none}
.zovo-reach1::before{content:"Pro tools";font-weight:600;margin-right:2px}
.zovo-reach1 a{color:var(--vscode-textLink-foreground);text-decoration:none;padding:0 6px;border-radius:3px;border:1px solid var(--vscode-widget-border,rgba(128,128,128,.35));white-space:nowrap;cursor:pointer}
.zovo-reach1 a:hover,.zovo-reach1 a:focus-visible{background:var(--vscode-toolbar-hoverBackground,rgba(128,128,128,.2));outline:none}
.zovo-reach1 small{font-size:10px;color:var(--vscode-descriptionForeground)}
.zovo-reach1 a.zovo-reach1-buy{border-style:dashed}
.zovo-reach1 a.zovo-reach1-close{margin-left:auto;border:0;color:var(--vscode-descriptionForeground);font-size:13px;line-height:1}
.zovo-reach1 .zovo-reach2-also{flex-basis:100%;padding:1px 0}
.zovo-reach1 .zovo-reach2-also a{border-style:dotted}`;

// Runs inside the webview (inline, with the page nonce): close for the session, live tries labels from the host.
function clientCode(KEY) {
  var closed = function () { try { return sessionStorage.getItem(KEY) === '1'; } catch (e) { return false; } };
  var slots = function () { return Array.prototype.slice.call(document.querySelectorAll('.zovo-reach1-slot')); };
  document.addEventListener('click', function (ev) {
    var c = ev.target && ev.target.closest && ev.target.closest('.zovo-reach1-close');
    if (!c) return;
    try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* storage off: the host flag still hides it */ }
    var row = c.closest('.zovo-reach1');
    if (row) row.hidden = true;
  });
  window.addEventListener('message', function (ev) {
    var m = ev.data;
    if (!m || m.type !== 'zovo-reach1') return;
    slots().forEach(function (s) { s.innerHTML = closed() ? '' : String(m.html || ''); });
  });
  if (closed()) slots().forEach(function (s) { s.innerHTML = ''; });
}

/** The inline script for the webview; pass the page's CSP nonce. */
function script(nonce) {
  return `<script nonce="${nonce}">(${clientCode.toString()})(${JSON.stringify(reach1.CLOSED_KEY)});</script>`;
}

/** The row's CSS in a style element (nonce optional, for pages whose CSP needs it). */
function style(nonce) {
  return `<style${nonce ? ` nonce="${nonce}"` : ''}>${CSS}${reach1.USED_CSS}</style>`;
}

function isUri(u) {
  return !!(u && typeof u === 'object' && typeof u.scheme === 'string' && (typeof u.path === 'string' || typeof u.fsPath === 'string'));
}

/**
 * tools: [{ id, title, ctx?, view? }]: id = the feature id of the product's tries store, title = the short tool name,
 *   ctx(uri, uris) / view(uri) = what the tool does from the Explorer / from the row (a command id or a function).
 * triesLeft(id): free tries left on this computer. isPro(): Zovo Pro on. enabled(): the product's Pro setting.
 */
function createReach1({ vscode, context, prefix, tools, triesLeft, isPro, enabled = () => true }) {
  const list = Array.isArray(tools) ? tools.filter((t) => t && t.id && t.title) : [];
  const commandOf = (t) => `${prefix}.zovoPro.${t.id}`;
  const hideCommand = `${prefix}.zovoPro.hideRow`;
  const rowTools = list.map((t) => ({ id: t.id, title: t.title, command: commandOf(t) }));
  const views = new Map(); // webview panel -> document uri
  let closed = false;
  // CONV4: the result line after a free try (license/reach1.js createUsedTracker); the file of the run in progress and
  // of the viewer seen last name the file of the try.
  const used = reach1.createUsedTracker({ globalState: context && context.globalState, tools: list, triesOf: (t) => triesLeft(t.id) });
  try { used.base(); } catch (e) { /* the line is optional */ }
  let runUri = null;
  let lastUri = null;
  // REACH2: the "Also:" line after a related free action ({ id, uri }); one at a time, cleared when that tool runs.
  let alsoNote = null;
  const escHtml = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function alsoHtml(uri) {
    if (!alsoNote) return '';
    if (alsoNote.uri && uri && alsoNote.uri !== String(uri)) return '';
    const t = list.find((x) => x.id === alsoNote.id);
    if (!t) return '';
    const args = encodeURIComponent(JSON.stringify([{ surface: 'also', uri: alsoNote.uri || (uri ? String(uri) : undefined) }])).replace(/'/g, '%27');
    return `<div class="zovo-reach2-also"><a href="command:${commandOf(t)}?${args}" title="Runs ${escHtml(t.title)} on this file">${escHtml(reach1.alsoText(t.title, triesOf(t)))}</a></div>`;
  }
  function noteTry(uri) {
    try { used.check(uri || runUri || activeUri() || lastUri); } catch (e) { /* never stop a tool because of the line */ }
  }

  function rowHtml(uri) {
    if (closed || !list.length) return '';
    try { if (isPro() || !enabled()) return ''; } catch (e) { return ''; }
    const tries = {};
    // The row must never stop a file from opening: a store that cannot be read shows no row.
    try { for (const t of list) { const n = Number(triesLeft(t.id)); tries[t.id] = Number.isFinite(n) ? n : reach1.DEFAULT_TRIES; } } catch (e) { return ''; }
    let html = reach1.renderToolbarRow({ tools: rowTools, tries, commandPrefix: prefix, closed });
    if (!html) return '';
    if (uri) {
      const args = encodeURIComponent(JSON.stringify([{ surface: 'toolbar', uri: String(uri) }])).replace(/'/g, '%27');
      html = html.split(TOOLBAR_ARGS).join(args);
    }
    const row = html
      .replace('<button class="zovo-reach1-close" type="button"', `<a class="zovo-reach1-close" role="button" href="command:${hideCommand}" title="Hide the Pro tools row until VS Code restarts"`)
      .replace(/<\/button><\/nav>$/, '</a></nav>');
    // CONV4: the result line after a free try, as the row's last line
    const line = (used.note ? reach1.renderUsedLine(used.note, prefix) : '') + alsoHtml(uri); // REACH2: + the Also line
    return line ? row.replace(/<\/nav>$/, `${line}</nav>`) : row;
  }

  /** The slot for the viewer's toolbar; registers the panel for live label updates. */
  function slot(panel, uri) {
    if (uri) lastUri = uri; // CONV4: a viewer that opens is the one in front
    if (panel && !views.has(panel)) {
      views.set(panel, uri);
      if (typeof panel.onDidDispose === 'function') panel.onDidDispose(() => { views.delete(panel); updateEntry(); });
      if (typeof panel.onDidChangeViewState === 'function') panel.onDidChangeViewState(() => {
        if (panel.active && views.has(panel)) lastUri = views.get(panel); // CONV4: a try from the palette names this file
        updateEntry();
        // TRIES2: a webview that is not kept while hidden drops the row update sent meanwhile (a tool that opens its
        // output in a new tab) and reloads its first HTML when shown: send the current row again.
        if (panel.visible && views.has(panel)) { try { panel.webview.postMessage({ type: 'zovo-reach1', html: rowHtml(views.get(panel)) }); } catch (e) { /* disposed */ } }
      });
    } else if (panel) views.set(panel, uri);
    updateEntry();
    return `<div class="zovo-reach1-slot">${rowHtml(uri)}</div>`;
  }

  /** Send the current row (new tries labels, or empty after close or unlock) to every open viewer. */
  function refresh() {
    noteTry(); // CONV4: a free try that counted since the last redraw gives the result line
    updateEntry();
    for (const [panel, uri] of views) {
      try { panel.webview.postMessage({ type: 'zovo-reach1', html: rowHtml(uri) }); } catch (e) { /* disposed */ }
    }
  }

  async function run(t, arg, all) {
    let surface = 'palette';
    let uri;
    let uris;
    if (isUri(arg)) {
      surface = 'ctx';
      uri = arg;
      uris = Array.isArray(all) && all.length ? all : [arg];
    } else if (arg && typeof arg === 'object' && VIEW_SURFACES.includes(arg.surface)) {
      surface = arg.surface;
      if (typeof arg.uri === 'string') { try { uri = vscode.Uri.parse(arg.uri, true); } catch (e) { uri = undefined; } }
    }
    const target = surface === 'ctx' ? (t.ctx || t.view) : (t.view || t.ctx);
    if (alsoNote && alsoNote.id === t.id) alsoNote = null; // REACH2: the Also line goes once its tool runs
    const prev = current;
    current = surface === 'palette' ? null : surface;
    const prevUri = runUri;
    runUri = uri || null; // CONV4: the file of this run names the try
    try { used.base(); } catch (e) { /* optional */ }
    try {
      if (typeof target === 'function') return await target(uri, uris);
      const a = surface === 'ctx' ? [uri, uris] : uri ? [uri] : [];
      return await vscode.commands.executeCommand(target, ...a);
    } finally {
      current = prev;
      noteTry(uri);
      runUri = prevUri;
      refresh();
    }
  }

  // CYCLE2A: status bar item and editor title bar menu (see the header).
  const titleCommand = `${prefix}.zovoPro.title`;
  const statusCommand = `${prefix}.zovoPro.status`;
  const entryKey = `${prefix}.zovoProEntry`;
  let item = null;
  let entryShown;
  let entriesOn = false; // nothing changes before entries() runs (older callers and tests see REACH1 as it was)

  function entryVisible() {
    if (!list.length) return false;
    try { return !isPro() && !!enabled(); } catch (e) { return false; }
  }

  /** The uri of the viewer that is the active tab now, or null. */
  function activeUri() {
    for (const [panel, uri] of views) if (panel && panel.active && uri) return uri;
    return null;
  }

  function triesOf(t) {
    try { const n = Number(triesLeft(t.id)); return Number.isFinite(n) ? n : reach1.DEFAULT_TRIES; } catch (e) { return reach1.DEFAULT_TRIES; }
  }

  function updateEntry() {
    if (!entriesOn) return;
    const v = entryVisible();
    if (v !== entryShown && vscode.commands && vscode.commands.executeCommand) {
      entryShown = v;
      Promise.resolve(vscode.commands.executeCommand('setContext', entryKey, v)).catch(() => {});
    }
    if (!item) return;
    try {
      if (!v || closed || !activeUri()) { if (typeof item.hide === 'function') item.hide(); return; }
      item.text = '$(tools) Pro tools';
      item.tooltip = `Zovo Pro tools for this file: ${list.map((t) => `${t.title} (${reach1.triesLabel(triesOf(t))})`).join(', ')}. Click to pick one.`;
      if (typeof item.show === 'function') item.show();
    } catch (e) { /* the status bar item is optional: never stop a viewer or the extension because of it */ }
  }

  /** One quick pick, opened by the user's click: each Pro tool with its tries, then Get Zovo Pro. */
  async function pickTool(surface, arg) {
    if (!list.length) return undefined;
    // From the title bar VS Code passes the editor's resource (a webview panel passes a webview-panel: uri instead).
    const uri = isUri(arg) && arg.scheme !== 'webview-panel' ? arg : activeUri();
    const pro = (() => { try { return !!isPro(); } catch (e) { return false; } })();
    // CONV6: PRO mark on each Pro tool, and $(lock) after its free try (reach1.pickItem); none with Pro on.
    const items = list.map((t) => {
      const base = { label: t.title, description: pro ? '' : reach1.triesLabel(triesOf(t)), ...(t.detail ? { detail: t.detail } : {}), tool: t };
      return pro ? base : reach1.pickItem(base, triesOf(t));
    });
    if (!pro) {
      const sep = vscode.QuickPickItemKind && vscode.QuickPickItemKind.Separator;
      if (sep !== undefined) items.push({ label: '', kind: sep });
      items.push({ label: 'Get Zovo Pro', description: 'USD 19 once, the Pro tools in every Zovo extension', buy: true });
    }
    let name = '';
    try { name = uri ? String(uri.path || uri.fsPath || uri).split('/').pop() : ''; } catch (e) { name = ''; }
    const picked = await vscode.window.showQuickPick(items, { title: 'Zovo Pro tools', placeHolder: name ? `Pick a tool to run on ${name}` : 'Pick a tool' });
    if (!picked) return undefined;
    if (picked.buy) return vscode.commands.executeCommand(`${prefix}.getPro`, { surface });
    return run(picked.tool, uri ? { surface, uri: String(uri) } : { surface });
  }

  /** Call once after register(): the status bar item and the title bar command. */
  function entries() {
    try { return entriesUnsafe(); } catch (e) { return []; } // optional: activation goes on without them
  }

  function entriesUnsafe() {
    entriesOn = true;
    const subs = [
      vscode.commands.registerCommand(titleCommand, (arg) => pickTool('title', arg)),
      vscode.commands.registerCommand(statusCommand, () => pickTool('status')),
    ];
    if (vscode.window.createStatusBarItem) {
      const right = vscode.StatusBarAlignment ? vscode.StatusBarAlignment.Right : 2;
      try { item = vscode.window.createStatusBarItem(`${prefix}.zovoProTools`, right, 0); } catch (e) { item = null; }
      if (!item || typeof item.show !== 'function') item = vscode.window.createStatusBarItem(right, 0);
      if (item) {
        item.name = 'Zovo Pro tools';
        item.command = statusCommand;
        subs.push(item);
      }
    }
    if (vscode.window.tabGroups && typeof vscode.window.tabGroups.onDidChangeTabs === 'function') {
      subs.push(vscode.window.tabGroups.onDidChangeTabs(() => updateEntry()));
    }
    if (vscode.workspace && typeof vscode.workspace.onDidChangeConfiguration === 'function') {
      subs.push(vscode.workspace.onDidChangeConfiguration((e) => { if (!e || !e.affectsConfiguration || e.affectsConfiguration(prefix)) updateEntry(); }));
    }
    if (context && context.subscriptions) context.subscriptions.push(...subs);
    updateEntry();
    return subs;
  }

  function register() {
    const subs = list.map((t) => vscode.commands.registerCommand(commandOf(t), (arg, all) => run(t, arg, all)));
    subs.push(vscode.commands.registerCommand(hideCommand, () => { closed = true; refresh(); }));
    if (context && context.subscriptions) context.subscriptions.push(...subs);
    return subs;
  }

  /** REACH2: a related free action ended on this file: the row shows "Also: <tool> (1 free try)" (never on open). */
  function also(id, uri) {
    if (!list.some((t) => t.id === id)) return false;
    alsoNote = { id, uri: uri ? String(uri) : '' };
    refresh();
    return true;
  }

  /** Command ids a viewer's webview needs in enableCommandUris. */
  function commandUris() { return [...rowTools.map((t) => t.command), hideCommand, `${prefix}.getPro`]; }

  return { also, get alsoNote() { return alsoNote; }, rowHtml, slot, refresh, register, entries, pickTool, activeUri, commandUris, run, tools: rowTools, hideCommand, titleCommand, statusCommand, entryKey, get statusItem() { return item; }, get closed() { return closed; }, get usedNote() { return used.note; } };
}

module.exports = { createReach1, currentSurface, withSurface, script, style, CSS, MODULE: reach1 };
