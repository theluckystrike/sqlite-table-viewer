'use strict';
// SPON1 (wave18, 18 Nov 2026, module 2026-11-20.conv8b): in the SQLite Editor Pro panel, "Pay with GitHub Sponsors
// (USD 19 once)" is first (the license Worker /gh/ link, tag _panel_sqlite), the card button second, "See details" third.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const root = path.join(__dirname, '..');
const { createPro } = require(path.join(root, 'src', 'pro.js'));

function fakeVscode(answer, log) {
  return {
    Uri: { parse: (s) => ({ toString: () => s, s }) },
    env: { openExternal: async (u) => { log.opened.push(String(u)); return true; }, language: 'en' },
    window: {
      showInformationMessage: async (msg, ...rest) => { if (rest[0] && rest[0].modal) { log.modal.push(rest.slice(1)); return answer; } log.info.push(msg); return undefined; },
      showQuickPick: async () => undefined,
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
  };
}
const make = (answer) => { const log = { opened: [], modal: [], info: [] }; const pro = createPro({ vscode: fakeVscode(answer, log), context: fakeContext() }); return { pro, log }; };

test('SPON1: Pro panel order is Sponsors, card, See details; the Sponsors URL has the _panel_sqlite tag', () => {
  const { pro } = make();
  assert.deepStrictEqual(pro.license.buttons().slice(0, 3), ['Pay USD 19 by card', 'Pay with GitHub Sponsors (USD 19 once)', 'See details']);
  assert.match(pro.license.panelSponsorsUrl(), /^https:\/\/license\.zovo\.one\/gh\/zovo-pro\?client_reference_id=[0-9a-f-]{36}_panel_sqlite_vscode(&lang=[a-z-]+)?$/);
});

test('SPON1: a click on each of the first 3 buttons opens one Worker URL with the right route and tag', async () => {
  const want = [
    ['Pay with GitHub Sponsors (USD 19 once)', /^https:\/\/license\.zovo\.one\/gh\/zovo-pro\?client_reference_id=[0-9a-f-]{36}_panel_sqlite_vscode(&lang=[a-z-]+)?$/],
    ['Pay USD 19 by card', /^https:\/\/license\.zovo\.one\/pay\/zovo-pro\?client_reference_id=[0-9a-f-]{36}_panel_sqlite_vscode$/],
    ['See details', /^https:\/\/license\.zovo\.one\/buy\/zovo-pro\?client_reference_id=[0-9a-f-]{36}_panel_sqlite_vscode(&lang=[a-z-]+)?$/],
  ];
  for (const [label, re] of want) {
    const { pro, log } = make(label);
    assert.strictEqual(await pro.license.requirePro('Compare databases', { detail: 'x' }), false);
    assert.strictEqual(log.opened.length, 1, label);
    assert.match(log.opened[0], re, label);
    assert.doesNotMatch(log.opened[0], /stripe\.com|github\.com/);
  }
});

test('SPON1: nothing shows or opens when the extension starts', () => {
  const { log } = make('Pay with GitHub Sponsors (USD 19 once)');
  assert.strictEqual(log.opened.length + log.modal.length + log.info.length, 0);
});
