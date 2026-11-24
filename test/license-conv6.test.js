'use strict';
// CONV6 (2026-11-17.conv6, wave18): PRO and lock marks at the point of use, the direct card button in the Pro panel,
// the maker note and the local count of opened files. No network, no browser. Run: node --test test/conv6.test.js
// In an extension repo this file is test/license-conv6.test.js and the module is in src/license/ (or src/zovo/).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const dir = ['..', '../src/license', '../src/zovo'].find((d) => fs.existsSync(path.join(__dirname, d, 'reach1.js'))) || '../src/license';
const IDX = require(`${dir}/index.js`);
const R = require(`${dir}/reach1.js`);

const CARD = 'https://license.zovo.one/buy/zovo-pro';
const refOfUrl = (u) => new URL(u).searchParams.get('client_reference_id');

function fakeVscode({ answer, lagging = false } = {}) {
  const log = { modal: [], opened: [], info: [] };
  const vscode = {
    Uri: { parse: (s) => ({ toString: () => s, s }) },
    env: { openExternal: async (u) => { log.opened.push(u.s); return true; }, language: 'en' },
    window: {
      showInformationMessage: async (msg, ...rest) => {
        if (rest[0] && rest[0].modal) { log.modal.push({ msg, detail: rest[0].detail, buttons: rest.slice(1) }); return answer; }
        log.info.push(msg); return undefined;
      },
      showWarningMessage: async () => undefined,
      showErrorMessage: async () => undefined,
      showQuickPick: async () => undefined,
      state: { focused: true },
      onDidChangeWindowState: () => ({ dispose() {} }),
    },
    commands: { registerCommand: () => ({ dispose() {} }) },
  };
  const global = new Map();
  const context = {
    subscriptions: [],
    secrets: { get: async () => undefined, store: async () => {}, delete: async () => {}, onDidChange: () => ({ dispose() {} }) },
    // lagging: a read returns the value before the last write (the globalState lag seen in real gates)
    globalState: lagging
      ? (() => { const prev = new Map(); return { get: (k) => prev.get(k), update: async (k, v) => { prev.set(k, global.get(k)); global.set(k, v); } }; })()
      : { get: (k) => global.get(k), update: async (k, v) => { global.set(k, v); } },
  };
  return { vscode, context, log, global };
}
const stub = () => ({ id: 'github-sponsors', ready: Promise.resolve(), isPro: () => false, unlock: async () => ({ pro: false }), refresh: async () => false, remove: async () => {}, state: () => null, onDidChange: () => ({ dispose() {} }) });
const mk = (f, extra = {}) => IDX.createLicense({
  vscode: f.vscode, context: f.context, sku: 'hex-pro', name: 'Zovo', product: 'Hex Viewer', commandPrefix: 'hexViewer',
  cardBuyUrl: CARD, listing: 'hex', rails: [stub()], sharedFile: '', ...extra,
});

test('CONV6 module version and labels; prices unchanged', () => {
  assert.equal(IDX.MODULE_VERSION, '2026-11-21.reach2'); // SPON1
  assert.equal(IDX.PANEL_CARD_LABEL, 'Pay USD 19 by card');
  assert.equal(IDX.SEE_PRO_LABEL, 'See details');
  assert.equal(IDX.MAKER_LINE, 'Free features stay free. USD 19 once funds the Pro tools.');
  assert.deepEqual(IDX.PRICE, { one: 19, team: 59, seats: 5 });
  assert.equal(IDX.payUrlOf(CARD), 'https://license.zovo.one/pay/zovo-pro');
  assert.equal(IDX.payUrlOf('https://license-test.zovo.one/buy/zovo-pro'), 'https://license-test.zovo.one/pay/zovo-pro');
  assert.equal(IDX.payUrlOf('https://buy.stripe.com/test_abc123'), '');
});

test('CONV6 panel buttons: "Pay USD 19 by card" first, "See details" second; a direct Stripe link keeps the old button', async () => {
  const p = mk(fakeVscode());
  await p.ready;
  assert.deepEqual([p.buttons()[0], p.buttons()[2]], ['Pay USD 19 by card', 'See details']); // CONV8: card first, GitHub Sponsors second
  assert.ok(p.buttons().includes('Not now (tell us why)'));
  const s = mk(fakeVscode(), { cardBuyUrl: 'https://buy.stripe.com/test_eVq3cw2oagsgeklaYZ43S0Q' });
  assert.equal(s.buttons()[0], 'Pay by card (USD 19)');
  assert.ok(!s.buttons().includes('Pay USD 19 by card'));
});

test('CONV6 card button opens the Worker /pay/zovo-pro link (302 to the USD 19 Payment Link) with the panel tag, from any surface', async () => {
  for (const surface of [undefined, 'toolbar', 'ctx', 'pick']) {
    const f = fakeVscode({ answer: 'Pay USD 19 by card' });
    const p = mk(f);
    await p.ready;
    assert.equal(await p.requirePro('Checksums of File', { detail: 'x', surface }), false);
    assert.equal(f.log.opened.length, 1);
    assert.match(f.log.opened[0], /^https:\/\/license\.zovo\.one\/pay\/zovo-pro\?client_reference_id=[0-9a-f-]{36}_panel_hex_vscode$/);
    assert.ok(refOfUrl(f.log.opened[0]).endsWith('_panel_hex_vscode'));
    assert.doesNotMatch(f.log.opened[0], /stripe\.com/);
    assert.equal(p.panelCardUrl(), f.log.opened[0]);
  }
});

test('CONV6 "See details" still opens the /buy page as before (surface tag kept)', async () => {
  const f = fakeVscode({ answer: 'See details' });
  const p = mk(f);
  await p.ready;
  await p.requirePro('Checksums of File', { detail: 'x', surface: 'toolbar' });
  assert.match(f.log.opened[0], /^https:\/\/license\.zovo\.one\/buy\/zovo-pro\?client_reference_id=[0-9a-f-]{36}_toolbar_hex_vscode&lang=en$/);
  const g = fakeVscode({ answer: 'See details' });
  await mk(g).requirePro('Checksums of File', { detail: 'x' });
  assert.ok(refOfUrl(g.log.opened[0]).endsWith('_panel_hex_vscode'));
});

test('CONV6 nothing opens without a click: no modal, message or URL at creation; the panel only from requirePro', async () => {
  const f = fakeVscode({ answer: 'Pay USD 19 by card' });
  const p = mk(f);
  await p.ready;
  p.noteOpen('file:///a/b.bin');
  assert.equal(f.log.modal.length + f.log.info.length + f.log.opened.length, 0);
});

test('CONV6 maker note and local open count in the panel text', async () => {
  const f = fakeVscode();
  const p = mk(f);
  await p.ready;
  let d = p.panelDetail('Checksums of File', { value: 'You tried Checksums of File once for free on a.bin.', tools: [] });
  assert.match(d, /Free features stay free\. USD 19 once funds the Pro tools\./);
  assert.doesNotMatch(d, /You opened/); // 0 files: no count line
  assert.doesNotMatch(d, /Everything that is free today stays free/);
  assert.equal(p.noteOpen('file:///w/a.bin'), 1);
  assert.equal(p.noteOpen('file:///w/a.bin'), 1); // the same file counts once
  assert.equal(p.noteOpen({ toString: () => 'file:///w/b.bin' }), 2);
  assert.equal(p.opensCount(), 2);
  d = p.panelDetail('Checksums of File', { value: 'v', tools: [] });
  assert.match(d, /Free features stay free\. USD 19 once funds the Pro tools\. You opened 2 files with Hex Viewer\. Only this computer keeps that count\./);
  // stored: a count and short hashes only, never a path or a file name
  const st = f.global.get(IDX.OPENS_KEY);
  assert.equal(st.n, 2);
  assert.ok(st.h.every((h) => /^[0-9a-f]{12}$/.test(h)));
  assert.doesNotMatch(JSON.stringify(st), /a\.bin|\/w\//);
  assert.equal(IDX.opensLine(1, 'Hex Viewer'), 'You opened 1 file with Hex Viewer. Only this computer keeps that count.');
  assert.equal(IDX.opensLine(1234, 'Hex Viewer'), 'You opened 1,234 files with Hex Viewer. Only this computer keeps that count.');
  assert.equal(IDX.opensLine(0, 'Hex Viewer'), '');
});

test('CONV6 open count never goes down with a lagging globalState, and survives a new license object', async () => {
  const f = fakeVscode({ lagging: true });
  const p = mk(f);
  for (let i = 0; i < 5; i += 1) p.noteOpen(`file:///x/${i}.bin`);
  assert.equal(p.opensCount(), 5);
  const g = fakeVscode();
  const a = mk(g);
  a.noteOpen('file:///1'); a.noteOpen('file:///2'); a.noteOpen('file:///3');
  const b = mk(g); // a restart: reads the stored count
  assert.equal(b.opensCount(), 3);
  assert.equal(b.noteOpen('file:///2'), 3);
  assert.equal(b.noteOpen('file:///4'), 4);
});

test('CONV6 row marks: PRO on every Pro tool link, a lock after the free try only', () => {
  const tools = [{ id: 'a', title: 'Tool A', command: 'x.a' }, { id: 'b', title: 'Tool B', command: 'x.b' }];
  const html = R.renderToolbarRow({ tools, tries: { a: 1, b: 0 }, commandPrefix: 'x' });
  const links = html.match(/<a class="zovo-reach1-tool"[\s\S]*?<\/a>/g);
  assert.equal(links.length, 2);
  assert.ok(links.every((l) => l.includes(R.PRO_MARK)));
  assert.ok(!links[0].includes('zovo-reach1-lock'));
  assert.ok(links[1].includes(R.LOCK_MARK));
  assert.match(links[1], /aria-label="Tool B, Zovo Pro, free try used"/);
  assert.match(links[0], /aria-label="Tool A, Zovo Pro, 1 free try"/);
  // unknown tries: no lock
  assert.ok(!R.renderToolbarRow({ tools, tries: {}, commandPrefix: 'x' }).includes('zovo-reach1-lock'));
  assert.ok(R.USED_CSS.includes('.zovo-reach1-pro') && R.USED_CSS.includes('.zovo-reach1-lock'));
  assert.equal(R.renderToolbarRow({ tools, tries: { a: 1 }, commandPrefix: 'x', closed: true }), '');
});

test('CONV6 pick marks: PRO in the description, $(lock) before the label after the free try', () => {
  assert.deepEqual(R.pickItem({ label: 'Strings', description: 'list text' }, 1), { label: 'Strings', description: 'PRO · list text' });
  assert.deepEqual(R.pickItem({ label: 'Strings' }, 0), { label: '$(lock) Strings', description: 'PRO' });
  const twice = R.pickItem(R.pickItem({ label: 'S', description: 'd', id: 7 }, 0), 0);
  assert.deepEqual(twice, { label: '$(lock) S', description: 'PRO · d', id: 7 });
  assert.equal(R.triedOut(undefined), false);
  assert.equal(R.triedOut(null), false);
  assert.equal(R.triedOut(0), true);
  assert.equal(R.triedOut('0'), true);
  assert.equal(R.triedOut(1), false);
});
