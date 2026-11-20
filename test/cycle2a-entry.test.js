'use strict';
// CYCLE2A (wave18): the status bar item "Pro tools" (only while a viewer of this extension is the active tab) and
// "Zovo Pro Tools" in the editor title bar menu. Both open one quick pick after a click; card links carry _status/_title.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const root = path.join(__dirname, '..');
const host = require(path.join(root, 'src', 'reach1Host.js'));
const { PREFIX, TOOLS } = require(path.join(root, 'src', 'reach1Tools.js'));
const pkg = require(path.join(root, 'package.json'));
const LIC_DIR = require('fs').existsSync(path.join(root, 'src', 'license', 'index.js')) ? 'license' : 'zovo';
const lic = require(path.join(root, 'src', LIC_DIR, 'index.js'));

function fakeVscode({ pick } = {}) {
  const registry = new Map();
  const log = [];
  const ui = [];
  const items = [];
  const ctxKeys = {};
  const listeners = { tabs: [], cfg: [] };
  const vscode = {
    _commands: registry, _log: log, _ui: ui, _items: items, _ctx: ctxKeys, _listeners: listeners,
    Uri: { parse: (s) => ({ scheme: s.split(':')[0], path: s.replace(/^[a-z-]+:\/\/[^/]*/, ''), toString: () => s }) },
    StatusBarAlignment: { Left: 1, Right: 2 },
    QuickPickItemKind: { Separator: -1, Default: 0 },
    window: {
      createStatusBarItem: (id, align, prio) => {
        const it = { id, align, prio, visible: false, text: '', tooltip: '', show() { this.visible = true; }, hide() { this.visible = false; }, dispose() {} };
        items.push(it);
        return it;
      },
      showQuickPick: async (list, opts) => { ui.push({ kind: 'pick', list, opts }); return pick ? pick(list) : undefined; },
      showInformationMessage: async (...a) => { ui.push({ kind: 'info', a }); },
      showWarningMessage: async (...a) => { ui.push({ kind: 'warn', a }); },
      tabGroups: { onDidChangeTabs: (fn) => { listeners.tabs.push(fn); return { dispose() {} }; } },
    },
    workspace: { onDidChangeConfiguration: (fn) => { listeners.cfg.push(fn); return { dispose() {} }; } },
    commands: {
      registerCommand: (id, fn) => { registry.set(id, fn); return { dispose() { registry.delete(id); } }; },
      executeCommand: async (id, ...args) => {
        if (id === 'setContext') { ctxKeys[args[0]] = args[1]; return undefined; }
        log.push({ id, args, surface: host.currentSurface(), detail: host.withSurface({ detail: 'd' }) });
        return true;
      },
    },
  };
  return vscode;
}

function fakePanel(active) {
  let viewFn = null;
  let disposeFn = null;
  return {
    active,
    webview: { postMessage: () => Promise.resolve(true) },
    onDidChangeViewState: (fn) => { viewFn = fn; },
    onDidDispose: (fn) => { disposeFn = fn; },
    focus(v) { this.active = v; if (viewFn) viewFn({ webviewPanel: this }); },
    dispose() { if (disposeFn) disposeFn(); },
  };
}

function setup({ left = () => 1, pro = false, enabled = true, pick, tools = TOOLS } = {}) {
  const vscode = fakeVscode({ pick });
  const context = { subscriptions: [] };
  const state = { pro, enabled };
  const r = host.createReach1({ vscode, context, prefix: PREFIX, tools, triesLeft: left, isPro: () => state.pro, enabled: () => state.enabled });
  r.register();
  r.entries();
  return { r, vscode, context, state, item: vscode._items[0] };
}

const uriOf = (s) => ({ scheme: 'file', path: s.replace('file://', ''), fsPath: s.replace('file://', ''), toString: () => s });

test('cycle2a: the license module tags card links _title and _status', () => {
  assert.ok(lic.SURFACES.includes('title'));
  assert.ok(lic.SURFACES.includes('status'));
  assert.strictEqual(lic.surfaceOf('title'), 'title');
  assert.strictEqual(lic.surfaceOf({ surface: 'status' }), 'status');
  assert.strictEqual(lic.surfaceOf({ surface: 'toolbar' }), 'toolbar', 'REACH1 tags unchanged');
  assert.strictEqual(lic.surfaceOf(uriOf('file:///a')), 'menu', 'Explorer and editor menus unchanged');
  assert.strictEqual(lic.surfaceOf('statusbar'), 'footer', 'the old footer alias stays');
  assert.strictEqual(lic.MODULE_VERSION, '2026-11-20.conv8b'); // CONV6 (was 2026-11-16.conv3); CONV4 (was 2026-11-15.conv2); TRIES2: 1 free try per Pro tool (OFFERAPPLY: offer module)
});

test('cycle2a: nothing shows at activation: no item, no pick, no message', () => {
  const { vscode, item } = setup();
  assert.ok(item, 'one status bar item is created');
  assert.strictEqual(item.visible, false, 'hidden until a viewer is the active tab');
  assert.strictEqual(vscode._ui.length, 0, 'no quick pick or message at activation');
  assert.strictEqual(item.command, `${PREFIX}.zovoPro.status`);
  assert.strictEqual(item.name, 'Zovo Pro tools', 'named, so the user can hide it from the status bar menu');
  assert.strictEqual(vscode._ctx[`${PREFIX}.zovoProEntry`], true, 'title bar menu row allowed while Pro is off');
});

test('cycle2a: the status bar item shows only while one of our viewers is the active tab', () => {
  const { r, item } = setup();
  const a = fakePanel(false);
  r.slot(a, uriOf('file:///w/a.bin'));
  assert.strictEqual(item.visible, false, 'viewer open but not active');
  a.focus(true);
  assert.strictEqual(item.visible, true, 'viewer active');
  assert.match(item.text, /Pro tools/);
  assert.match(item.tooltip, /1 free try/);
  for (const t of TOOLS) assert.ok(item.tooltip.includes(t.title), t.title);
  a.focus(false);
  assert.strictEqual(item.visible, false, 'another tab active');
  a.focus(true);
  a.dispose();
  assert.strictEqual(item.visible, false, 'viewer closed');
});

test('cycle2a: hidden with Pro on, with the Pro setting off, and after the row close button', async () => {
  const s1 = setup();
  const p = fakePanel(true);
  s1.r.slot(p, uriOf('file:///w/a'));
  assert.strictEqual(s1.item.visible, true);
  s1.state.pro = true;
  s1.r.refresh();
  assert.strictEqual(s1.item.visible, false, 'Pro on');
  assert.strictEqual(s1.vscode._ctx[`${PREFIX}.zovoProEntry`], false, 'no title bar row with Pro on');
  const s2 = setup();
  s2.r.slot(fakePanel(true), uriOf('file:///w/a'));
  s2.state.enabled = false;
  s2.vscode._listeners.cfg.forEach((fn) => fn({ affectsConfiguration: (k) => k === PREFIX }));
  assert.strictEqual(s2.item.visible, false, 'setting off');
  assert.strictEqual(s2.vscode._ctx[`${PREFIX}.zovoProEntry`], false);
  const s3 = setup();
  s3.r.slot(fakePanel(true), uriOf('file:///w/a'));
  await s3.vscode._commands.get(`${PREFIX}.zovoPro.hideRow`)();
  assert.strictEqual(s3.item.visible, false, 'after the close button');
  const none = setup({ tools: [] });
  none.r.slot(fakePanel(true), uriOf('file:///w/a'));
  assert.strictEqual(none.item.visible, false, 'no tools');
});

test('cycle2a: the pick lists each Pro tool with its tries, then Get Zovo Pro', async () => {
  const counts = [1, 0, 0];
  const { r, vscode } = setup({ left: (id) => counts[TOOLS.findIndex((t) => t.id === id)] ?? 1 });
  r.slot(fakePanel(true), uriOf('file:///w/report.bin'));
  await vscode._commands.get(`${PREFIX}.zovoPro.status`)();
  const ui = vscode._ui.find((u) => u.kind === 'pick');
  assert.ok(ui, 'a quick pick after the click');
  const labels = ui.list.filter((x) => x.kind !== -1).map((x) => x.label);
  // CONV6: PRO first in each tool's description, $(lock) before a tool whose free try is used
  assert.deepStrictEqual(labels, [...TOOLS.map((t, i) => `${(counts[i] ?? 1) === 0 ? '$(lock) ' : ''}${t.title}`), 'Get Zovo Pro']);
  assert.strictEqual(ui.list[0].description, 'PRO \u00b7 1 free try');
  if (TOOLS.length > 1) assert.strictEqual(ui.list[1].description, 'PRO \u00b7 0 tries left');
  assert.match(ui.list.at(-1).description, /USD 19 once/);
  assert.match(ui.opts.placeHolder, /report\.bin/);
  assert.strictEqual(vscode._log.length, 0, 'Escape runs nothing');
});

test('cycle2a: Get Zovo Pro from the status bar and the title bar carries status / title', async () => {
  const buy = (list) => list.find((x) => x.buy);
  const s = setup({ pick: buy });
  s.r.slot(fakePanel(true), uriOf('file:///w/a'));
  await s.vscode._commands.get(`${PREFIX}.zovoPro.status`)();
  await s.vscode._commands.get(`${PREFIX}.zovoPro.title`)(uriOf('file:///w/a'));
  const calls = s.vscode._log.filter((l) => l.id === `${PREFIX}.getPro`);
  assert.deepStrictEqual(calls.map((c) => c.args[0]), [{ surface: 'status' }, { surface: 'title' }]);
  assert.deepStrictEqual(calls.map((c) => lic.surfaceOf(c.args[0])), ['status', 'title']);
});

test('cycle2a: a tool picked from the title bar runs on that file with the title tag, then the tag clears', async () => {
  const seen = [];
  const tool = (id) => ({ id, title: 'Tool ' + id, ctx: async () => seen.push(['ctx', host.withSurface({ detail: 'd' })]), view: async (u) => seen.push(['view', host.withSurface({ detail: 'd' }), String(u)]) });
  const tools = [tool('a'), tool('b')];
  const s = setup({ tools, pick: (list) => list.find((x) => x.tool && x.tool.id === 'b') });
  s.r.slot(fakePanel(true), uriOf('file:///w/b.dat'));
  await s.vscode._commands.get(`${PREFIX}.zovoPro.title`)(uriOf('file:///w/b.dat'));
  await s.vscode._commands.get(`${PREFIX}.zovoPro.status`)();
  // a webview panel passes a webview-panel: uri; the active viewer's file is used instead
  await s.vscode._commands.get(`${PREFIX}.zovoPro.title`)({ scheme: 'webview-panel', path: '/x', toString: () => 'webview-panel://x' });
  assert.deepStrictEqual(seen.map((x) => x[1]), [{ detail: 'd', surface: 'title' }, { detail: 'd', surface: 'status' }, { detail: 'd', surface: 'title' }]);
  assert.ok(seen.every((x) => x[0] === 'view' && /b\.dat/.test(x[2])), 'runs on the open file, the viewer path');
  assert.strictEqual(host.currentSurface(), null);
  assert.deepStrictEqual(host.withSurface({ detail: 'x' }), { detail: 'x' });
});

test('cycle2a: a product tool command gets the file and the surface (string tools)', async () => {
  const t = TOOLS.find((x) => typeof (x.view || x.ctx) === 'string');
  if (!t) return; // tools built in extension.js (functions): covered by the test above
  const s = setup({ pick: (list) => list.find((x) => x.tool && x.tool.id === t.id) });
  s.r.slot(fakePanel(true), uriOf('file:///w/c.x'));
  await s.vscode._commands.get(`${PREFIX}.zovoPro.status`)();
  const run = s.vscode._log.find((l) => l.id === (t.view || t.ctx));
  assert.ok(run, 'tool command ran');
  assert.strictEqual(run.surface, 'status');
  assert.deepStrictEqual(run.detail, { detail: 'd', surface: 'status' });
  assert.strictEqual(String(run.args[0]), 'file:///w/c.x');
});

test('cycle2a: package.json: both commands hidden from the palette, title row only on our viewer and Pro off', () => {
  const cmds = new Map(pkg.contributes.commands.map((c) => [c.command, c]));
  const palette = pkg.contributes.menus.commandPalette || [];
  for (const id of [`${PREFIX}.zovoPro.title`, `${PREFIX}.zovoPro.status`]) {
    assert.ok(cmds.has(id), id);
    assert.ok(palette.some((m) => m.command === id && m.when === 'false'), `${id} hidden from the palette`);
    assert.ok(!(pkg.contributes.menus['explorer/context'] || []).some((m) => m.command === id), `${id} not in the Explorer menu`);
  }
  assert.strictEqual(cmds.get(`${PREFIX}.zovoPro.title`).title, 'Zovo Pro Tools');
  const rows = (pkg.contributes.menus['editor/title'] || []).filter((m) => m.command === `${PREFIX}.zovoPro.title`);
  assert.ok(rows.length <= 1);
  for (const row of rows) {
    assert.match(row.when, /active(CustomEditorId|WebviewPanelId)/, 'only on our viewer');
    assert.ok(row.when.includes(`${PREFIX}.zovoProEntry`), 'hidden with Pro on or the setting off');
    assert.ok(!/^navigation/.test(row.group), 'in the "..." menu, not an icon in the title bar');
  }
  assert.ok(!(pkg.contributes.menus['editor/title'] || []).some((m) => m.command === `${PREFIX}.zovoPro.status`));
});
