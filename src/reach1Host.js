'use strict';
// REACH1 (wave18, lane REACHA): the Pro tools where users already work.
// - A quiet "Pro tools" row inside the viewer's own toolbar (never a popup, toast or modal, never over the file):
//   one small link per Pro tool with "3 free tries" or "N tries left", then "Get Zovo Pro" and a close button. The
//   row is rendered by the shared module (license/reach1.js, MODULE_VERSION 2026-11-12.reach1).
// - One command per tool, <prefix>.zovoPro.<id>, titled "Zovo Pro: <tool>", for the Explorer right-click menu.
//   From the Explorer (VS Code passes the clicked Uri) the tool runs on that file and a card checkout from its Pro
//   panel carries <install id>_ctx. From the row it runs on the open file and carries <install id>_toolbar. The tool's
//   own gate is unchanged: 3 free tries, then the Pro panel, only after the user's click.
// - <prefix>.zovoPro.hideRow is the row's close button: the row stays hidden in every viewer of this window until
//   VS Code restarts (also kept in the webview's sessionStorage).
// - No row when Pro is on, when the product's "show Pro features" setting is off, after a close, or with no tools.
// Nothing here runs at activation beyond registering commands: no network, no message, no timer.
const reach1 = require('./license/reach1');

let current = null; // the surface of the tool run in progress: 'ctx' or 'toolbar'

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
.zovo-reach1 a.zovo-reach1-close{margin-left:auto;border:0;color:var(--vscode-descriptionForeground);font-size:13px;line-height:1}`;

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
  return `<style${nonce ? ` nonce="${nonce}"` : ''}>${CSS}</style>`;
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
    return html
      .replace('<button class="zovo-reach1-close" type="button"', `<a class="zovo-reach1-close" role="button" href="command:${hideCommand}" title="Hide the Pro tools row until VS Code restarts"`)
      .replace(/<\/button><\/nav>$/, '</a></nav>');
  }

  /** The slot for the viewer's toolbar; registers the panel for live label updates. */
  function slot(panel, uri) {
    if (panel && !views.has(panel)) {
      views.set(panel, uri);
      if (typeof panel.onDidDispose === 'function') panel.onDidDispose(() => views.delete(panel));
    } else if (panel) views.set(panel, uri);
    return `<div class="zovo-reach1-slot">${rowHtml(uri)}</div>`;
  }

  /** Send the current row (new tries labels, or empty after close or unlock) to every open viewer. */
  function refresh() {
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
    } else if (arg && typeof arg === 'object' && arg.surface === 'toolbar') {
      surface = 'toolbar';
      if (typeof arg.uri === 'string') { try { uri = vscode.Uri.parse(arg.uri, true); } catch (e) { uri = undefined; } }
    }
    const target = surface === 'ctx' ? (t.ctx || t.view) : (t.view || t.ctx);
    const prev = current;
    current = surface === 'palette' ? null : surface;
    try {
      if (typeof target === 'function') return await target(uri, uris);
      const a = surface === 'ctx' ? [uri, uris] : uri ? [uri] : [];
      return await vscode.commands.executeCommand(target, ...a);
    } finally {
      current = prev;
      refresh();
    }
  }

  function register() {
    const subs = list.map((t) => vscode.commands.registerCommand(commandOf(t), (arg, all) => run(t, arg, all)));
    subs.push(vscode.commands.registerCommand(hideCommand, () => { closed = true; refresh(); }));
    if (context && context.subscriptions) context.subscriptions.push(...subs);
    return subs;
  }

  /** Command ids a viewer's webview needs in enableCommandUris. */
  function commandUris() { return [...rowTools.map((t) => t.command), hideCommand, `${prefix}.getPro`]; }

  return { rowHtml, slot, refresh, register, commandUris, run, tools: rowTools, hideCommand, get closed() { return closed; } };
}

module.exports = { createReach1, currentSurface, withSurface, script, style, CSS, MODULE: reach1 };
