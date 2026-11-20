'use strict';
// CONV4 (wave18, 17 Nov 2026, REACH1 pick 2, as CONV3): the short Pro panel. After the free try, the next use of the
// tool shows one value line that names the tool and the file of the free try, then the tool's text. No "N of 1 free
// try used" list; the first button is "See Zovo Pro (USD 19 once)" (the same license Worker page).
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const M = require(path.join(root, 'src/pro.js'));
const IDX = require(path.join(root, 'src', 'license', 'index.js'));
const F = 'compare';
const ROW_ID = 'compare';

function env(editorFile) {
  const store = new Map();
  const context = { subscriptions: [], globalState: { get: (k, d) => (store.has(k) ? store.get(k) : d), update: async (k, v) => { store.set(k, v); } }, secrets: { get: async () => undefined, store: async () => {}, delete: async () => {}, onDidChange: () => ({ dispose() {} }) } };
  class EventEmitter { constructor() { this.l = []; this.event = (fn) => { this.l.push(fn); return { dispose() {} }; }; } fire(v) { for (const f of this.l) f(v); } dispose() {} }
  const editor = editorFile ? { document: { uri: { scheme: 'file', path: '/w/' + editorFile, fsPath: '/w/' + editorFile } } } : undefined;
  const vscode = { EventEmitter, window: { activeTextEditor: editor, setStatusBarMessage() {}, showInformationMessage: async () => undefined }, workspace: { getConfiguration: () => ({ get: (k, d) => d }) }, commands: { registerCommand: () => ({ dispose() {} }), executeCommand: async () => undefined }, env: {} };
  const calls = [];
  const lic = { ready: Promise.resolve(), isPro: () => false, onDidChange: () => ({ dispose() {} }), refresh: async () => false, getPro: async () => false, handleUri() {}, requirePro: async (title, d) => { calls.push({ title, d }); return false; } };
  return { store, context, vscode, calls, lic };
}

test('CONV4: after the free try the panel value line names the tool and the file of the try', async () => {
  const { store, context, vscode, calls, lic } = env();
  const pro = M.createPro({ vscode, context, license: lic });
  const run = (f) => pro.allow(f);
  const title = M.TOOLS[F].name;
  const others = Object.keys(M.TOOLS).length - 1;
  store.set(M.TRIES_KEY, { [F]: 1 });
  store.set('zovo.reach1.triedOn', { [ROW_ID]: 'shop.db' });
  await run(F);
  assert.strictEqual(calls.length, 1, 'the panel after the free try');
  const d = calls[0].d;
  assert.strictEqual(d.value, `You tried ${title} once for free on shop.db. Zovo Pro keeps it on for every file, with the other ${others} Pro tools of SQLite Editor.`);
  assert.deepStrictEqual(d.tools, [], 'no list of the other tools');
  // the real module text: the value line, then the tool text; no "free try used" lines
  const real = IDX.createLicense({ vscode: { window: {}, commands: { registerCommand: () => ({ dispose() {} }) } }, context: { subscriptions: [], secrets: { get: async () => undefined, onDidChange: () => ({ dispose() {} }) }, globalState: { get: () => undefined, update: async () => {} } }, sku: 'x', name: 'Zovo', product: 'SQLite Editor', cardBuyUrl: 'https://license.zovo.one/buy/zovo-pro', listing: 'sqlite', rails: [], sharedFile: '' });
  const text = real.panelDetail(title, d);
  assert.ok(text.includes(`\n\n${d.value}\n`), text.slice(0, 300));
  assert.doesNotMatch(text, /free tr(y|ies) used|You used the free try/);
  assert.match(text, /Free features stay free\. USD 19 once funds the Pro tools\./); // CONV6 maker note (was "Everything that is free today stays free.")
  assert.deepStrictEqual(real.buttons().slice(0, 3), ['Pay USD 19 by card', 'Pay with GitHub Sponsors (USD 19 once)', 'See details']); // PRO8: module conv8b, card first (was SPON1: Sponsors, card); CONV6 (was 'See Zovo Pro (USD 19 once)')
  assert.doesNotMatch(text, /USD (?!19\b)\d+/);
});

test('CONV4: without a kept file name the value line still names the tool', async () => {
  const { store, context, vscode, calls, lic } = env();
  const pro = M.createPro({ vscode, context, license: lic });
  const run = (f) => pro.allow(f);
  const title = M.TOOLS[F].name;
  const others = Object.keys(M.TOOLS).length - 1;
  store.set(M.TRIES_KEY, { [F]: 1 });
  await run(F);
  assert.strictEqual(calls[0].d.value, `You tried ${title} once for free. Zovo Pro keeps it on for every file, with the other ${others} Pro tools of SQLite Editor.`);
});

test('CONV4: a free try left: no panel (1 free try per Pro tool is kept)', async () => {
  const { context, vscode, calls, lic } = env();
  const pro = M.createPro({ vscode, context, license: lic });
  const run = (f) => pro.allow(f);
  const title = M.TOOLS[F].name;
  const others = Object.keys(M.TOOLS).length - 1;
  const ok = await run(F);
  assert.ok(ok === true || ok === 'try', String(ok));
  assert.strictEqual(calls.length, 0);
});
