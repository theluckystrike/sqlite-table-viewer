// REACH2 (21 Nov 2026, module 2026-11-21.reach2): the trust line "Pay once. Key works offline, no account. 14-day refund."
// in the 3 Pro panels (tool, badge, trial-end), trust_refund false drops the refund part, and every Pro panel stores
// its time in globalState zovo.proPanel, so the rating ask never follows a Pro panel. Order and buttons unchanged.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
// factory/sprint/license/test or a listing's test/ folder (module in src/license or src/zovo)
const dir = ['..', '../src/license', '../src/zovo'].find((d) => fs.existsSync(path.join(__dirname, d, 'index.js')) && fs.existsSync(path.join(__dirname, d, 'license.js'))) || '../src/license';
const IDX = require(`${dir}/index.js`);
const SRC = fs.readFileSync(path.join(__dirname, dir, 'index.js'), 'utf8');

const CARD = 'https://license.zovo.one/buy/zovo-pro';
const T = IDX.TRIAL_LABEL;
const SP = 'Pay with GitHub Sponsors (USD 19 once)';
const CB = 'Pay USD 19 by card';
const SD = 'See details';
function fakeVscode({ answers = [], setting, tabs } = {}) {
  const log = { modal: [], info: [], opened: [], items: [] };
  const global = new Map();
  const q = [...answers];
  const tabState = { active: tabs || null, listeners: [] };
  const vscode = {
    Uri: { parse: (s) => ({ toString: () => s, s }) },
    StatusBarAlignment: { Left: 1, Right: 2 },
    env: { openExternal: async (u) => { log.opened.push(u.toString()); return true; }, language: 'en', uriScheme: 'vscode', appName: 'Visual Studio Code' },
    window: {
      showInformationMessage: async (msg, ...rest) => {
        if (rest[0] && rest[0].modal) { log.modal.push({ msg, detail: rest[0].detail, buttons: rest.slice(1) }); return q.shift(); }
        log.info.push({ msg, buttons: rest }); return undefined;
      },
      showWarningMessage: async (m) => { log.info.push({ msg: m }); }, showErrorMessage: async (m) => { log.info.push({ msg: m }); },
      showQuickPick: async () => undefined, showInputBox: async () => undefined,
      onDidChangeWindowState: () => ({ dispose() {} }),
      createWebviewPanel: undefined,
      createStatusBarItem: (id, align, prio) => { const it = { id, align, prio, text: '', shown: false, show() { this.shown = true; }, hide() { this.shown = false; }, dispose() {} }; log.items.push(it); return it; },
      tabGroups: {
        get activeTabGroup() { return { activeTab: tabState.active }; },
        all: [],
        onDidChangeTabs: (fn) => { tabState.listeners.push(fn); return { dispose() {} }; },
        onDidChangeTabGroups: () => ({ dispose() {} }),
      },
    },
    commands: { registerCommand: () => ({ dispose() {} }), executeCommand: async () => undefined },
    extensions: { all: [] },
    workspace: { getConfiguration: (section) => ({ get: (k, d) => (section === 'zovo.hex.trial' && k === 'enabled' && setting !== undefined ? setting : d) }) },
    authentication: { getSession: async () => undefined },
  };
  const context = { subscriptions: [], extension: { id: 'zovo.zovo-hex-viewer', packageJSON: { version: '9.9.9', contributes: { customEditors: [{ viewType: 'hexViewer.editor' }] } } },
    globalState: { get: (k) => global.get(k), update: async (k, v) => { global.set(k, v); } },
    secrets: { get: async () => undefined, store: async () => {}, delete: async () => {} } };
  return { vscode, context, log, global, tabState, answer: (a) => q.push(a) };
}
const stub = (pro = false) => ({ id: 'github-sponsors', ready: Promise.resolve(), isPro: () => pro, unlock: async () => ({ pro: false }), refresh: async () => false, remove: async () => {}, state: () => null, onDidChange: () => ({ dispose() {} }) });
const mk = (f, extra = {}) => IDX.createLicense({
  vscode: f.vscode, context: f.context, sku: 'hex-pro', name: 'Zovo', product: 'Hex Viewer', commandPrefix: 'hexViewer',
  cardBuyUrl: CARD, listing: 'hex', rails: [stub()], sharedFile: '', returnDelayMs: 0, trial: true, env: { ZOVO_TRIAL_TODAY: '2026-11-20' }, ...extra,
});
const day = (d) => ({ ZOVO_TRIAL_TODAY: d });
const TAG = (tag) => new RegExp(`client_reference_id=[0-9a-f-]{36}_${tag}_hex(&|$)`);



const TL = 'Pay once. Key works offline, no account. 14-day refund.';
const CB2 = 'Pay USD 19 by card';

test('REACH2 module version, trust line text and the panel key', () => {
  assert.match(IDX.MODULE_VERSION, /^2026-11-21\.reach2(-conv3)?$/);
  assert.equal(IDX.TRUST_LINE, TL);
  assert.equal(IDX.TRUST_BASE, 'Pay once. Key works offline, no account.');
  assert.equal(IDX.PRO_PANEL_KEY, 'zovo.proPanel');
  assert.deepEqual(IDX.PRICE, { one: 19, team: 59, seats: 5 });
});

test('REACH2 tool panel: the trust line above the open hint and the seller line; buttons unchanged; panel time stored', async () => {
  const f = fakeVscode();
  const p = mk(f);
  await p.ready;
  const t0 = Date.now();
  assert.equal(await p.requirePro('Checksums', { triesUsed: 1 }), false);
  const m = f.log.modal[0];
  assert.ok(m.detail.endsWith(`${TL}\nVisual Studio Code will ask to open license.zovo.one, our Stripe checkout. Choose Open.\n${IDX.SELLER_LINE}`), m.detail);
  assert.deepEqual(m.buttons.slice(0, 3), [T, CB, SP]);
  const at = f.global.get(IDX.PRO_PANEL_KEY).at;
  assert.ok(at >= t0 && at <= Date.now());
  assert.ok(p.lastPanelAt() >= t0);
  assert.deepEqual(f.log.opened, []);
});

test('REACH2 badge panel and trial-end panel carry the trust line and store the panel time', async () => {
  const f = fakeVscode();
  const p = mk(f);
  await p.ready;
  await p.getPro('toolbar');
  const b = f.log.modal[0];
  assert.equal(b.msg, 'The Pro tools of Hex Viewer are part of Zovo Pro.');
  assert.ok(b.detail.includes(`\n\n${TL}\n`), b.detail);
  assert.ok(f.global.get(IDX.PRO_PANEL_KEY).at > 0);
  const g = fakeVscode();
  g.global.set(IDX.TRIAL_STATE_KEY, { start: '2026-11-20', at: 1 });
  const q = mk(g, { env: day('2026-11-27') });
  await q.ready;
  await q.requirePro('Checksums', { triesUsed: 1 });
  const e = g.log.modal[0];
  assert.equal(e.msg, IDX.TRIAL_ENDED_LINE);
  assert.ok(e.detail.endsWith(`\n\n${TL}`), e.detail);
  assert.deepEqual(e.buttons, [CB, SP, SD, 'Enter a key']);
  assert.ok(g.global.get(IDX.PRO_PANEL_KEY).at > 0);
});

test('REACH2 trust_refund false: the trust line without the refund part', async () => {
  const f = fakeVscode();
  const p = mk(f, { trustRefund: false });
  await p.ready;
  await p.requirePro('Checksums', { triesUsed: 1 });
  const d = f.log.modal[0].detail;
  assert.ok(d.includes('Pay once. Key works offline, no account.\n'), d);
  assert.ok(!/refund/i.test(d), d);
  assert.equal(p.trustLine(), 'Pay once. Key works offline, no account.');
});

test('REACH2 notePanel for a product panel; nothing stored on open or on the free path', async () => {
  const f = fakeVscode();
  const p = mk(f);
  await p.ready;
  assert.equal(f.global.get(IDX.PRO_PANEL_KEY), undefined);
  assert.equal(p.lastPanelAt(), 0);
  p.notePanel();
  assert.ok(p.lastPanelAt() > 0);
  assert.ok(f.global.get(IDX.PRO_PANEL_KEY).at > 0);
  assert.deepEqual(f.log.modal, []);
  assert.deepEqual(f.log.info, []);
});

test('REACH2 a paid user: no panel, no panel time', async () => {
  const f = fakeVscode();
  const p = mk(f, { rails: [stub(true)] });
  await p.ready;
  assert.equal(await p.requirePro('Checksums', { triesUsed: 1 }), true);
  assert.equal(f.global.get(IDX.PRO_PANEL_KEY), undefined);
  assert.deepEqual(f.log.modal, []);
});

test('REACH2 source: the trust line and the panel time are local only (no network, no telemetry)', () => {
  const block = SRC.slice(SRC.indexOf('function notePanel()'), SRC.indexOf('function noteCardClick()'));
  assert.ok(block.length > 50);
  assert.ok(!/fetch\(|https?:|telemetry/i.test(block), block);
});
