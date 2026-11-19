'use strict';
// REACH1 (wave18 REACHA): the Pro tools row and the "Zovo Pro: <tool>" Explorer entries of this listing.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const root = path.join(__dirname, '..');
const host = require(path.join(root, 'src', 'reach1Host.js'));
const { PREFIX, TOOLS } = require(path.join(root, 'src', 'reach1Tools.js'));
const pkg = require(path.join(root, 'package.json'));

function fakeVscode(log) {
  const registry = new Map();
  return {
    _commands: registry,
    Uri: { parse: (s) => ({ scheme: s.split(':')[0], path: s.replace(/^[a-z]+:\/\/[^/]*/, ''), toString: () => s }) },
    window: {},
    commands: {
      registerCommand: (id, fn) => { registry.set(id, fn); return { dispose() { registry.delete(id); } }; },
      executeCommand: async (id, ...args) => { log.push({ id, args, surface: host.currentSurface() }); return true; },
    },
  };
}

function setup({ left = () => 1, pro = false, enabled = true } = {}) {
  const log = [];
  const vscode = fakeVscode(log);
  const context = { subscriptions: [] };
  const r = host.createReach1({ vscode, context, prefix: PREFIX, tools: TOOLS, triesLeft: left, isPro: () => pro, enabled: () => enabled });
  r.register();
  return { r, vscode, log, context };
}

function fakePanel() {
  const sent = [];
  let disposeFn = null;
  return { sent, webview: { postMessage: (m) => { sent.push(m); return Promise.resolve(true); } }, onDidDispose: (fn) => { disposeFn = fn; }, dispose: () => disposeFn && disposeFn() };
}

test('reach1: module version is 2026-11-12.reach1', () => {
  const lic = require(path.join(root, 'src', process.env.ZOVO_LICENSE_DIR || 'license', 'index.js'));
  assert.strictEqual(lic.MODULE_VERSION, '2026-11-19.trial2'); // CONV6 (was 2026-11-16.conv3); CONV4 (was 2026-11-15.conv2); TRIES2: 1 free try per Pro tool (OFFERAPPLY: offer module)
});

test('reach1: tries labels in the row (1 free try, 0 tries left; TRIES2)', () => {
  const counts = { 0: 1, 1: 0, 2: 0 };
  const { r } = setup({ left: (id) => counts[TOOLS.findIndex((t) => t.id === id)] ?? 1 });
  const html = r.rowHtml('file:///tmp/a');
  assert.match(html, /1 free try/);
  if (TOOLS.length > 1) assert.match(html, /0 tries left/);
  if (TOOLS.length > 2) assert.match(html, /0 tries left/);
  for (const t of TOOLS) assert.ok(html.includes(`command:${PREFIX}.zovoPro.${t.id}?`), t.id);
  assert.match(html, /Get Zovo Pro/);
  assert.ok(html.includes(`command:${PREFIX}.getPro?`));
  assert.ok(html.includes(encodeURIComponent('"surface":"toolbar"')), 'toolbar tag on the links');
  assert.ok(html.includes(`command:${PREFIX}.zovoPro.hideRow`), 'close button');
  assert.doesNotMatch(html, /<script|onclick=/i);
});

test('reach1: a fresh tool shows "1 free try", a used one "0 tries left" (TRIES2)', () => {
  assert.strictEqual(host.MODULE.DEFAULT_TRIES, 1);
  assert.strictEqual(host.MODULE.triesLabel(1), '1 free try');
  assert.strictEqual(host.MODULE.triesLabel(0), '0 tries left');
  assert.strictEqual(host.MODULE.triesLabel(2), '2 tries left');
});

test('reach1: surface tags: Explorer click runs with ctx, row click with toolbar, then clears', async () => {
  const { vscode, log } = setup();
  const t = TOOLS[0];
  const run = vscode._commands.get(`${PREFIX}.zovoPro.${t.id}`);
  assert.ok(run, 'command registered');
  const uri = { scheme: 'file', path: '/w/a', fsPath: '/w/a', toString: () => 'file:///w/a' };
  let seen = null;
  const wrapped = typeof t.ctx === 'function' || typeof t.view === 'function';
  if (!wrapped) {
    await run(uri, [uri]);
    assert.strictEqual(log[0].surface, 'ctx');
    assert.strictEqual(log[0].id, t.ctx || t.view);
    await run({ surface: 'toolbar', uri: 'file:///w/a' });
    assert.strictEqual(log[1].surface, 'toolbar');
    assert.strictEqual(log[1].id, t.view || t.ctx);
    assert.strictEqual(String(log[1].args[0]), 'file:///w/a');
  }
  seen = host.withSurface({ detail: 'x', triesUsed: 3 });
  assert.deepStrictEqual(seen, { detail: 'x', triesUsed: 3 }, 'no surface outside a run');
  assert.strictEqual(host.currentSurface(), null);
});

test('reach1: withSurface adds ctx/toolbar to the Pro panel detail during a run', async () => {
  const log = [];
  const vscode = fakeVscode(log);
  const seen = [];
  const r = host.createReach1({ vscode, context: { subscriptions: [] }, prefix: PREFIX, tools: [{ id: 'x', title: 'X', ctx: async () => seen.push(host.withSurface({ detail: 'd' })), view: async () => seen.push(host.withSurface({ detail: 'd' })) }], triesLeft: () => 0, isPro: () => false });
  const tool = { id: 'x', title: 'X', ctx: async () => seen.push(host.withSurface({ detail: 'd' })), view: async () => seen.push(host.withSurface({ detail: 'd' })) };
  await r.run(tool, { scheme: 'file', path: '/a' });
  await r.run(tool, { surface: 'toolbar' });
  assert.deepStrictEqual(seen, [{ detail: 'd', surface: 'ctx' }, { detail: 'd', surface: 'toolbar' }]);
});

test('reach1: the row is hidden after close in every open viewer and in new ones', async () => {
  const { r, vscode } = setup();
  const p1 = fakePanel();
  assert.match(r.slot(p1, 'file:///a'), /zovo-reach1-tool/);
  await vscode._commands.get(`${PREFIX}.zovoPro.hideRow`)();
  assert.strictEqual(p1.sent.at(-1).type, 'zovo-reach1');
  assert.strictEqual(p1.sent.at(-1).html, '');
  assert.strictEqual(r.slot(fakePanel(), 'file:///b'), '<div class="zovo-reach1-slot"></div>');
  const js = host.script('n0nce');
  assert.match(js, /sessionStorage/);
  assert.match(js, /zovo\.reach1\.closed/);
  assert.match(js, /nonce="n0nce"/);
});

test('reach1: no row with no tools, with Pro on, or with the Pro setting off', () => {
  const vscode = fakeVscode([]);
  const none = host.createReach1({ vscode, context: { subscriptions: [] }, prefix: PREFIX, tools: [], triesLeft: () => 3, isPro: () => false });
  assert.strictEqual(none.rowHtml('file:///a'), '');
  assert.strictEqual(setup({ pro: true }).r.rowHtml('file:///a'), '');
  assert.strictEqual(setup({ enabled: false }).r.rowHtml('file:///a'), '');
});

test('reach1: live labels after a tool run (refresh posts the new row)', async () => {
  let left = 1;
  const { r, vscode } = setup({ left: () => left });
  const p = fakePanel();
  r.slot(p, 'file:///a');
  left = 0;
  const t = TOOLS[0];
  if (typeof t.ctx !== 'function' && typeof t.view !== 'function') {
    await vscode._commands.get(`${PREFIX}.zovoPro.${t.id}`)({ surface: 'toolbar', uri: 'file:///a' });
  } else r.refresh();
  assert.match(p.sent.at(-1).html, /0 tries left/);
  p.dispose();
  r.refresh();
  assert.strictEqual(p.sent.filter((m) => m.type === 'zovo-reach1').length, 1, 'no message to a closed viewer');
});

test('reach1: package.json has one "Zovo Pro: <tool>" command per tool, hidden from the palette, in the Explorer menu', () => {
  const cmds = new Map(pkg.contributes.commands.map((c) => [c.command, c]));
  const palette = pkg.contributes.menus.commandPalette || [];
  const ctx = pkg.contributes.menus['explorer/context'] || [];
  for (const t of TOOLS) {
    const id = `${PREFIX}.zovoPro.${t.id}`;
    assert.ok(cmds.has(id), id);
    assert.strictEqual(cmds.get(id).title, `Zovo Pro: ${t.title}`);
    assert.ok(palette.some((m) => m.command === id && m.when === 'false'), `${id} hidden from the palette`);
    const row = ctx.find((m) => m.command === id);
    if (t.menu === false) { assert.ok(!row, `${id} is row-only`); continue; }
    assert.ok(row, `${id} in explorer/context`);
    assert.ok(row.when && row.when.length > 0, `${id} has a when clause`);
    assert.strictEqual(row.title, undefined, 'menus take the command title');
    for (const name of [t.ctx, t.view]) if (typeof name === 'string') assert.ok(cmds.has(name) || /^vscode\./.test(name) || name.startsWith(PREFIX + '.'), `${name} exists`);
  }
  const hide = `${PREFIX}.zovoPro.hideRow`;
  assert.ok(palette.some((m) => m.command === hide && m.when === 'false'), 'the close command is hidden from the palette');
  assert.ok(!ctx.some((m) => m.command === hide), 'the close command is not in the Explorer menu');
});

test('reach1 (TRIES2): a viewer shown again gets the current row (its webview dropped the update while hidden)', () => {
  let left = 1;
  const { r } = setup({ left: () => left });
  let viewFn = null;
  const p = { sent: [], visible: true, webview: { postMessage(m) { p.sent.push(m); return Promise.resolve(true); } }, onDidDispose() {}, onDidChangeViewState(fn) { viewFn = fn; } };
  assert.match(r.slot(p, 'file:///w/a'), /1 free try/);
  p.visible = false; left = 0;
  viewFn({ webviewPanel: p });
  assert.strictEqual(p.sent.filter((m) => m.type === 'zovo-reach1').length, 0, 'nothing sent to a hidden viewer');
  p.visible = true;
  viewFn({ webviewPanel: p });
  const last = p.sent.filter((m) => m.type === 'zovo-reach1').at(-1);
  assert.ok(last, 'sent when shown');
  assert.match(last.html, /0 tries left/);
});
