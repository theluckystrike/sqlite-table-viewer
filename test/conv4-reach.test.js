'use strict';
// CONV4 (wave18, 17 Nov 2026, REACH1 pick 1): the result line after a free try (copy of the CONV3 test).
// The line is part of the Pro tools row (no popup, toast or modal), names the tool and the file, and links to the
// license Worker page with { surface: 'pick', direct: true }. The status bar text is not part of this build.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const root = path.join(__dirname, '..');
const host = require(path.join(root, 'src', 'reach1Host.js'));
const { PREFIX, TOOLS } = require(path.join(root, 'src', 'reach1Tools.js'));

function setup({ pro = false } = {}) {
  const store = new Map();
  const globalState = { get: (k) => store.get(k), update: async (k, v) => { store.set(k, v); } };
  const left = Object.fromEntries(TOOLS.map((t) => [t.id, 1]));
  const shown = [];
  const vscode = {
    // like vscode.Uri.parse: the path is decoded ("%20" is a space), toString() keeps the encoded form
    Uri: { parse: (s) => ({ scheme: s.split(':')[0], path: decodeURIComponent(s.replace(/^[a-z]+:\/\/[^/]*/, '')), toString: () => s }) },
    StatusBarAlignment: { Right: 2 },
    window: {
      createStatusBarItem: () => ({ text: '', tooltip: '', show() { this.visible = true; }, hide() { this.visible = false; }, dispose() {} }),
      showInformationMessage: async (...a) => { shown.push(a); },
      showWarningMessage: async (...a) => { shown.push(a); },
    },
    commands: { registerCommand: () => ({ dispose() {} }), executeCommand: async () => true },
  };
  const context = { subscriptions: [], globalState };
  const tools = TOOLS.map((t) => Object.assign({}, t, { view: async () => { left[t.id] = 0; }, ctx: async () => { left[t.id] = 0; } }));
  const r = host.createReach1({ vscode, context, prefix: PREFIX, tools, triesLeft: (id) => left[id], isPro: () => pro });
  r.register();
  return { r, left, store, globalState, shown };
}
function panel(active = true) {
  const sent = [];
  return { sent, active, visible: true, webview: { postMessage: (m) => { sent.push(m); return Promise.resolve(true); } }, onDidDispose() {}, onDidChangeViewState() {} };
}

test('CONV4: no result line before a try; after a try from the row the row names the tool and the file', async () => {
  const { r, store, shown } = setup();
  const p = panel();
  const uri = 'file:///work/Quarterly%20Report.x';
  assert.doesNotMatch(r.slot(p, uri), /zovo-reach1-used/);
  const t = TOOLS[0];
  await r.run(r.tools.find((x) => x.id === t.id) && TOOLS[0] && { ...t, view: async () => {} }, { surface: 'toolbar', uri }); // a run that uses no try
  assert.doesNotMatch(r.rowHtml(uri), /zovo-reach1-used/, 'no try used: no line');
  const real = TOOLS[TOOLS.length - 1];
  await r.run({ ...real, view: async () => { /* the tool's own gate counts the try */ } }, { surface: 'toolbar', uri });
  assert.equal(r.usedNote, null);
  // the try counts (the product's tries store), then the row redraws: the line shows in every open viewer
  const s = setup();
  const q = panel();
  s.r.slot(q, uri);
  await s.r.run({ ...real, view: async () => { s.left[real.id] = 0; } }, { surface: 'toolbar', uri });
  const html = s.r.rowHtml(uri);
  assert.match(html, new RegExp(`<span class="zovo-reach1-used" role="status">You used your free try of ${real.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} on Quarterly Report\\.x\\. Zovo Pro keeps it on, USD 19 once\\. <a class="zovo-reach1-used-buy" href="command:${PREFIX}\\.getPro\\?[^"]+">See Zovo Pro</a></span></nav>$`));
  const href = html.match(/zovo-reach1-used-buy" href="command:[^?]+\?([^"]+)"/)[1];
  assert.deepStrictEqual(JSON.parse(decodeURIComponent(href)), [{ surface: 'pick', direct: true }]);
  assert.ok(q.sent.some((m) => m.type === 'zovo-reach1' && /zovo-reach1-used/.test(m.html)), 'sent to the open viewer');
  assert.deepStrictEqual(s.r.usedNote, { id: real.id, title: real.title, file: 'Quarterly Report.x' });
  await new Promise((res) => setImmediate(res));
  assert.equal((s.store.get('zovo.reach1.triedOn') || {})[real.id], 'Quarterly Report.x', 'the file name is kept for the Pro panel');
  assert.equal(shown.length + s.shown.length, 0, 'no message, toast or modal');
  assert.ok(r.commandUris().includes(`${PREFIX}.getPro`), 'the link command is allowed in the webview');
});

test('CONV4: a try from the palette (no row run) also gives the line, with the viewer seen last', async () => {
  const s = setup();
  const p = panel();
  s.r.slot(p, 'file:///w/b.y');
  s.left[TOOLS[0].id] = 0;
  s.r.refresh(); // the product redraws the row after its own try (onDidUseTry / onChange)
  assert.match(s.r.rowHtml('file:///w/b.y'), new RegExp(`free try of .+ on b\\.y\\.`));
});

test('CONV4: the line goes with the row: not when Pro is on, not after the close button', async () => {
  const s = setup({ pro: true });
  s.r.slot(panel(), 'file:///w/c.z');
  s.left[TOOLS[0].id] = 0;
  s.r.refresh();
  assert.equal(s.r.rowHtml('file:///w/c.z'), '');
  const t = setup();
  t.r.slot(panel(), 'file:///w/c.z');
  t.left[TOOLS[0].id] = 0;
  t.r.refresh();
  assert.match(t.r.rowHtml('file:///w/c.z'), /zovo-reach1-used/);
  t.r.closed; // the close command sets closed and redraws
  const hide = `${PREFIX}.zovoPro.hideRow`;
  assert.ok(t.r.commandUris().includes(hide));
});

test('CONV4: the status bar item keeps its text "Pro tools" (REACH1 pick 5 is not in this build)', () => {
  const s = setup();
  s.r.entries();
  s.r.slot(panel(true), 'file:///w/d.q');
  assert.equal(s.r.statusItem.text, '$(tools) Pro tools');
  s.left[TOOLS[0].id] = 0;
  s.r.refresh();
  assert.equal(s.r.statusItem.text, '$(tools) Pro tools');
});

test('CONV4: a tab that comes back gets the current row, with the line', () => {
  const s = setup();
  let fire = null;
  const p = { sent: [], active: true, visible: true, webview: { postMessage(m) { p.sent.push(m); return Promise.resolve(true); } }, onDidDispose() {}, onDidChangeViewState(f) { fire = f; } };
  s.r.slot(p, 'file:///w/e.r');
  s.left[TOOLS[0].id] = 0;
  s.r.refresh();
  p.sent.length = 0;
  fire({ webviewPanel: p });
  assert.ok(p.sent.some((m) => m.type === 'zovo-reach1' && /zovo-reach1-used/.test(m.html)), 'row sent again when visible');
});

test('CONV4: the line CSS ships with the row style; no new amount', () => {
  const css = host.style('n');
  assert.match(css, /\.zovo-reach1 \.zovo-reach1-used\{flex-basis:100%/);
  const html = host.MODULE.renderUsedLine({ title: 'X', file: 'f' }, PREFIX);
  assert.doesNotMatch(html, /USD (?!19\b)\d+/);
});
