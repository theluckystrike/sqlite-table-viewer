// CONV8FIX (20 Nov 2026, module 2026-11-20.conv8b): the panel order in all 3 panels (tool, badge, trial-end), the kill
// switch, no GitHub Sponsors after a card click, and the error for a /license link with no valid key. Order of the
// items given to VS Code: the 7-day trial (no trial yet), then "Pay USD 19 by card", then GitHub Sponsors.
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


const PP = 'Pay with PayPal';
const EK = 'Enter a key';
const NN = 'Not now (tell us why)';
const BADGE = 'The Pro tools of Hex Viewer are part of Zovo Pro.';
const ref = (u) => new URL(u).searchParams.get('client_reference_id');

// VS Code's custom dialog (base/browser/ui/dialog) on macOS and Linux: the Cancel button moves next to the first
// item, then the row is reversed. So the DOM (and the screen, left to right) shows the first item last, as the blue
// primary button on the right. Gates read the order from the primary button: drop Cancel, then reverse.
const macRow = (items) => { const b = [...items, 'Cancel']; const c = b.pop(); b.splice(1, 0, c); return b.reverse(); };
const fromPrimary = (row) => [...row.filter((x) => x !== 'Cancel')].reverse();

test('CONV8FIX module version 2026-11-20.conv8b, the card-click key, prices and labels unchanged', () => {
  assert.match(IDX.MODULE_VERSION, /^2026-11-2[01]\.(conv8b|reach2)(-conv3)?$/);
  assert.equal(IDX.CARD_CLICK_KEY, 'zovo.cardClick');
  assert.deepEqual(IDX.PRICE, { one: 19, team: 59, seats: 5 });
  assert.deepEqual(IDX.BADGE_SURFACES, ['toolbar', 'status', 'footer', 'panel']);
  assert.equal(IDX.TRIAL_LABEL, 'Try all Pro tools for 7 days, free, no card');
});

test('CONV8FIX order, no trial yet: trial first, then card, then Sponsors, in the tool panel and the badge panel', async () => {
  const f = fakeVscode();
  const p = mk(f);
  await p.ready;
  await p.requirePro('Checksums', { triesUsed: 1 });
  await p.getPro({ surface: 'toolbar' });
  for (const m of f.log.modal) {
    assert.deepEqual(m.buttons.slice(0, 3), [T, CB, SP], m.msg);
    assert.deepEqual(m.buttons, [T, CB, SP, SD, PP, EK, NN], m.msg);
    // what macOS shows: the trial is the primary button (last in the row), card left of VS Code's Cancel
    const row = macRow(m.buttons);
    assert.equal(row.at(-1), T);
    assert.deepEqual(row.slice(-4), [SP, CB, 'Cancel', T]);
    assert.deepEqual(fromPrimary(row).slice(0, 3), [T, CB, SP]);
  }
  assert.deepEqual(f.log.opened, []);
  assert.equal(f.global.get(IDX.TRIAL_STATE_KEY), undefined);
});

test('CONV8FIX order, trial-end panel: card first, then Sponsors, See details, Enter a key; no trial button', async () => {
  const f = fakeVscode();
  f.global.set(IDX.TRIAL_STATE_KEY, { start: '2026-11-20', at: 1 });
  const p = mk(f, { env: day('2026-11-27') });
  await p.ready;
  assert.equal(await p.requirePro('Checksums', { triesUsed: 1 }), false);
  const end = f.log.modal[0];
  assert.equal(end.msg, IDX.TRIAL_ENDED_LINE);
  assert.deepEqual(end.buttons, [CB, SP, SD, EK]);
  assert.deepEqual(fromPrimary(macRow(end.buttons)), [CB, SP, SD, EK]);
  assert.equal(f.global.get(IDX.TRIAL_STATE_KEY).endShown, true);
  // the next tool click: the normal panel, card first, no trial button
  await p.requirePro('Checksums', { triesUsed: 1 });
  assert.deepEqual(f.log.modal[1].buttons, [CB, SP, SD, PP, EK, NN]);
  assert.deepEqual(f.log.opened, []);
});

test('CONV8FIX kill switch off: no trial button in any panel, the trial cannot start, card first, no trial state', async () => {
  const f = fakeVscode({ setting: false, answers: [undefined, undefined, CB] });
  const p = mk(f);
  await p.ready;
  assert.equal(p.trial.enabled(), false);
  assert.equal(p.trial.offerable(), false);
  await p.requirePro('Checksums', { triesUsed: 1 });
  await p.getPro({ surface: 'footer' });
  for (const m of f.log.modal) {
    assert.ok(!m.buttons.includes(T), m.msg);
    assert.equal(m.buttons[0], CB);
    assert.ok(!/Try all Pro tools/.test(m.detail));
  }
  assert.equal(await p.trial.start(), false);
  assert.equal(p.isPro(), false);
  assert.equal(f.global.get(IDX.TRIAL_STATE_KEY), undefined);
  // the card button still works, with the panel tag (not trialstart)
  await p.requirePro('Checksums', { triesUsed: 1 });
  assert.equal(f.log.opened.length, 1);
  assert.match(ref(f.log.opened[0]), /^[0-9a-f-]{36}_panel_hex_vscode$/);
  assert.match(f.log.opened[0], /^https:\/\/license\.zovo\.one\/pay\/zovo-pro\?/);
});

test('CONV8FIX kill switch: a trial that already started runs to its end (TRIAL2 rule), then no trial button', async () => {
  const f = fakeVscode({ setting: false });
  f.global.set(IDX.TRIAL_STATE_KEY, { start: '2026-11-20', at: 1 });
  const p = mk(f, { env: day('2026-11-23') });
  await p.ready;
  assert.equal(p.isPro(), true);
  assert.equal(await p.requirePro('Checksums'), true);
  assert.equal(f.log.modal.length, 0);
});

test('CONV8FIX after a card click, no panel offers GitHub Sponsors again (tool, badge, trial-end), card stays first', async () => {
  const f = fakeVscode({ answers: [CB] });
  const p = mk(f);
  await p.ready;
  await p.getPro({ surface: 'toolbar' });
  assert.equal(f.log.opened.length, 1);
  assert.match(f.log.opened[0], /\/pay\/zovo-pro\?client_reference_id=[0-9a-f-]{36}_toolbar_hex_vscode$/);
  assert.ok(f.global.get(IDX.CARD_CLICK_KEY) && Number.isFinite(f.global.get(IDX.CARD_CLICK_KEY).at));
  await p.requirePro('Checksums', { triesUsed: 1 });
  await p.getPro({ surface: 'status' });
  assert.deepEqual(f.log.modal[1].buttons, [T, CB, SD, PP, EK, NN]);
  assert.deepEqual(f.log.modal[2].buttons, [T, CB, SD, PP, EK, NN]);
  // a new session (globalState only) keeps it; the trial-end panel too
  const g = fakeVscode();
  g.global.set(IDX.CARD_CLICK_KEY, f.global.get(IDX.CARD_CLICK_KEY));
  g.global.set(IDX.TRIAL_STATE_KEY, { start: '2026-11-20', at: 1 });
  const q = mk(g, { env: day('2026-11-27') });
  await q.ready;
  await q.requirePro('Checksums', { triesUsed: 1 });
  assert.deepEqual(g.log.modal[0].buttons, [CB, SD, EK]);
  await q.requirePro('Checksums', { triesUsed: 1 });
  assert.deepEqual(g.log.modal[1].buttons, [CB, SD, PP, EK, NN]);
  assert.deepEqual(g.log.opened, []);
});

test('CONV8FIX every card path marks the click: the 3 panel card buttons, payByCard, the buy pick card row', async () => {
  const paths = [
    async (p, f) => { f.answer(CB); await p.requirePro('Checksums', { triesUsed: 1 }); },
    async (p, f) => { f.answer(CB); await p.getPro({ surface: 'footer' }); },
    async (p, f) => { f.global.set(IDX.TRIAL_STATE_KEY, { start: '2026-11-01', at: 1 }); f.answer(CB); await p.requirePro('Checksums', { triesUsed: 1 }); },
    async (p) => { await p.payByCard('palette'); },
    async (p, f) => { f.vscode.window.showQuickPick = async (items) => items.find((i) => i.id === 'card'); await p.getPro('menu'); },
  ];
  for (const [i, run] of paths.entries()) {
    const f = fakeVscode();
    const p = mk(f, { proInfo: false });
    await p.ready;
    await run(p, f);
    assert.equal(f.log.opened.length, 1, `path ${i}`);
    assert.ok(f.global.get(IDX.CARD_CLICK_KEY), `path ${i} marks the card click`);
    assert.ok(!p.buttons().includes(SP), `path ${i}: no Sponsors after it`);
  }
});

test('CONV8FIX See details, Sponsors, PayPal, Not now and Escape are not card clicks: Sponsors stays', async () => {
  for (const a of [SD, SP, NN, undefined]) {
    const f = fakeVscode({ answers: [a, a] });
    const p = mk(f);
    await p.ready;
    await p.getPro({ surface: 'toolbar' });
    await p.requirePro('Checksums', { triesUsed: 1 });
    assert.equal(f.global.get(IDX.CARD_CLICK_KEY), undefined, String(a));
    assert.ok(p.buttons().includes(SP), String(a));
  }
  // the tool panel without the trial button: See details opens /buy and is not a card click either
  const g = fakeVscode({ setting: false, answers: [SD] });
  const q = mk(g);
  await q.ready;
  await q.requirePro('Checksums', { triesUsed: 1 });
  assert.match(g.log.opened[0], /^https:\/\/license\.zovo\.one\/buy\/zovo-pro\?client_reference_id=[0-9a-f-]{36}_panel_hex_vscode&lang=en$/);
  assert.equal(g.global.get(IDX.CARD_CLICK_KEY), undefined);
});

test('CONV8FIX after a card click the buy pick has no Sponsors row; card, PayPal and the key stay', async () => {
  const f = fakeVscode();
  const p = mk(f, { proInfo: false });
  await p.ready;
  let seen = null;
  f.vscode.window.showQuickPick = async (items) => { seen = items.map((i) => i.id); return undefined; };
  await p.getPro('menu');
  assert.ok(seen.includes('sponsors'));
  await p.payByCard('palette');
  await p.getPro('menu');
  assert.deepEqual(seen.filter((x) => x === 'sponsors'), []);
  assert.ok(seen.includes('card') && seen.includes('key'));
});

test('CONV8FIX a /license link with no valid key shows one error and changes nothing; a ZOVO1 key still asks first', async () => {
  for (const query of ['key=nope', '', 'other=1']) {
    const f = fakeVscode();
    const p = mk(f);
    await p.ready;
    assert.equal(await p.handleUri({ path: '/license', query }), false);
    assert.equal(f.log.modal.length, 0);
    assert.deepEqual(f.log.info.map((i) => i.msg), [IDX.ACTIVATE_ERROR]);
    assert.deepEqual(f.log.opened, []);
    assert.equal(p.isPro(), false);
  }
  const g = fakeVscode();
  const q = mk(g);
  await q.ready;
  assert.equal(await q.handleUri({ path: '/license', query: 'key=ZOVO1.x.y' }), false);
  assert.equal(g.log.modal.length, 1);
  assert.match(g.log.modal[0].msg, /^Add a Zovo Pro license key from the license page\?$/);
  // other paths stay silent
  const h = fakeVscode();
  const r = mk(h);
  await r.ready;
  assert.equal(await r.handleUri({ path: '/other', query: 'key=nope' }), false);
  assert.deepEqual([h.log.modal.length, h.log.info.length], [0, 0]);
});

test('CONV8FIX nothing on open: no panel, no message, no URL, no card-click or trial state at activation', async () => {
  const f = fakeVscode();
  const p = mk(f);
  await p.ready;
  assert.deepEqual([f.log.modal.length, f.log.info.length, f.log.opened.length], [0, 0, 0]);
  assert.equal(f.global.get(IDX.CARD_CLICK_KEY), undefined);
  assert.equal(f.global.get(IDX.TRIAL_STATE_KEY), undefined);
});
