'use strict';
// CONV6 (wave18, 17 Nov 2026, module 2026-11-17.conv6): the SQLite Editor wiring of the PRO and lock marks, the
// direct card button, the maker note and the local count of the opened files.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = (f) => fs.readFileSync(path.join(root, 'src', f), 'utf8');
const lic = require(path.join(root, 'src', 'license', 'index.js'));
const reach1 = require(path.join(root, 'src', 'license', 'reach1.js'));
const host = require(path.join(root, 'src', 'reach1Host.js'));
const { createPro } = require(path.join(root, 'src', 'pro.js'));
const { createProTools } = require(path.join(root, 'src', 'proHost.js'));

function fakeVscode(pickLog) {
  return {
    Uri: { parse: (s) => ({ toString: () => s, s }) },
    env: { openExternal: async () => true, language: 'en' },
    window: {
      showInformationMessage: async () => undefined,
      showQuickPick: async (items, opts) => { if (pickLog) pickLog.push({ items, opts }); return undefined; },
      onDidChangeWindowState: () => ({ dispose() {} }),
      state: { focused: true },
    },
    workspace: { getConfiguration: () => ({ get: (k, d) => d }), onDidChangeConfiguration: () => ({ dispose() {} }) },
    commands: { registerCommand: () => ({ dispose() {} }), executeCommand: async () => undefined },
  };
}
function fakeContext() {
  const m = new Map();
  return {
    subscriptions: [],
    secrets: { get: async () => undefined, store: async () => {}, delete: async () => {}, onDidChange: () => ({ dispose() {} }) },
    globalState: { get: (k, d) => (m.has(k) ? m.get(k) : d), update: async (k, v) => { m.set(k, v); } },
    _m: m,
  };
}

test('CONV6: the module is 2026-11-20.conv8b (PRO8; was SPON1 on CONV6) and the package version is 0.4.17', () => {
  assert.strictEqual(lic.MODULE_VERSION, '2026-11-21.reach2');
  assert.strictEqual(require(path.join(root, 'package.json')).version, '0.4.18'); // REACH2 (was 0.4.17) // PRO7B (was 0.4.15)
});

test('CONV6: the viewer counts each opened file (noteOpen in resolveCustomEditor), with no UI', () => {
  const ext = src('extension.js');
  const body = ext.slice(ext.indexOf('async resolveCustomEditor('), ext.indexOf('panel.webview.html = buildHtml('));
  assert.match(body, /pro\.license\.noteOpen\(uri\)/);
  assert.match(body, /try \{[^\n]*noteOpen\(uri\);[^\n]*\} catch/);
});

test('CONV6: the Pro panel names SQLite Editor in the open count, has the maker note and the card button first', async () => {
  const context = fakeContext();
  const pro = createPro({ vscode: fakeVscode(), context });
  assert.strictEqual(typeof pro.license.noteOpen, 'function');
  pro.license.noteOpen({ toString: () => 'file:///w/shop.db' });
  pro.license.noteOpen({ toString: () => 'file:///w/shop.db' });
  pro.license.noteOpen({ toString: () => 'file:///w/blog.sqlite' });
  const d = pro.license.panelDetail('Compare databases', { value: 'v', tools: [] });
  assert.match(d, /Free features stay free\. USD 19 once funds the Pro tools\. You opened 2 files with SQLite Editor\. Only this computer keeps that count\./);
  assert.doesNotMatch(JSON.stringify([...context._m.values()]), /shop\.db|blog\.sqlite/);
  assert.deepStrictEqual(pro.license.buttons().slice(0, 3), ['Pay USD 19 by card', 'Pay with GitHub Sponsors (USD 19 once)', 'See details']); // PRO8: module conv8b, card first
  assert.match(pro.license.panelCardUrl(), /^https:\/\/license\.zovo\.one\/pay\/zovo-pro\?client_reference_id=[0-9a-f-]{36}_panel_sqlite$/);
});

test('CONV6: the "SQLite Editor Pro tools" pick marks each Pro tool with PRO, and with $(lock) after its free try', async () => {
  const log = [];
  const left = { compare: 1, erd: 0, exportAll: 1 };
  const pro = { has: () => false, triesLeft: (t) => left[t] };
  const tools = createProTools({ vscode: fakeVscode(log), pro, extensionPath: root });
  tools.more = {};
  await tools.pick();
  const items = log[0].items;
  assert.deepStrictEqual(items.map((i) => i.description), ['PRO · 1 free try left', 'PRO · free try used', 'PRO · 1 free try left']);
  assert.ok(!items[0].label.startsWith('$(lock)'));
  assert.ok(items[1].label.startsWith('$(lock) $(type-hierarchy) ER diagram'));
  assert.deepStrictEqual(items.map((i) => i.id), ['compare', 'erd', 'exportAll']);
  // Pro on: no marks, as before
  const log2 = [];
  const t2 = createProTools({ vscode: fakeVscode(log2), pro: { has: () => true, triesLeft: () => Infinity }, extensionPath: root });
  t2.more = {};
  await t2.pick();
  assert.deepStrictEqual(log2[0].items.map((i) => i.description), ['Zovo Pro', 'Zovo Pro', 'Zovo Pro']);
  assert.ok(log2[0].items.every((i) => !i.label.includes('$(lock)')));
});

test('CONV6: the row style carries the PRO and lock marks, and the row shows them', () => {
  const css = host.style('n');
  assert.ok(css.includes('.zovo-reach1-pro') && css.includes('.zovo-reach1-lock'));
  const html = reach1.renderToolbarRow({ tools: [{ id: 'compare', title: 'Compare', command: 'c' }, { id: 'erd', title: 'ER', command: 'e' }], tries: { compare: 1, erd: 0 }, commandPrefix: 'sqliteTableViewer' });
  assert.strictEqual((html.match(/class="zovo-reach1-pro"/g) || []).length, 2);
  assert.strictEqual((html.match(/class="zovo-reach1-lock"/g) || []).length, 1);
});
