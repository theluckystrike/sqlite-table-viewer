'use strict';
// REACH2 (0.4.18): each Pro tool where the user acts. The Pro tools row (toolbar), a right-click entry (the Explorer
// "Zovo Pro: <tool>" for database-wide tools; the cell menu of the grid for the tools that work on the open table),
// one Command Palette entry "<tool> (Pro, 1 free try)", and the quiet "Also: <tool> (1 free try)" line in the row right
// after a related free action. Every place runs the same tool command. Nothing on open.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const host = require(path.join(root, 'src', 'reach1Host.js'));
const { PREFIX, TOOLS } = require(path.join(root, 'src', 'reach1Tools.js'));
const { validateWebviewMessage } = require(path.join(root, 'src', 'core', 'protocol.js'));
const pkg = require(path.join(root, 'package.json'));
const EXT = fs.readFileSync(path.join(root, 'src', 'extension.js'), 'utf8');
const WV = fs.readFileSync(path.join(root, 'src', 'webview', 'main.js'), 'utf8');
// the palette entry of each tool
const PALETTE = { compare: 'sqliteTableViewer.compareDatabases', erd: 'sqliteTableViewer.erDiagram', exportAll: 'sqliteTableViewer.exportAllTables', sqlFiles: 'sqliteTableViewer.sqlFile.runFile', fkNav: 'sqliteTableViewer.followForeignKeys', batchEdit: 'sqliteTableViewer.batchEdit', sqlScript: 'sqliteTableViewer.sqlScript' };

function setup({ left = () => 1, pro = false } = {}) {
  const log = [];
  const registry = new Map();
  const vscode = {
    Uri: { parse: (s) => ({ scheme: s.split(':')[0], path: s.replace(/^[a-z]+:\/\/[^/]*/, ''), toString: () => s }) },
    window: {},
    commands: { registerCommand: (id, fn) => { registry.set(id, fn); return { dispose() {} }; }, executeCommand: async (id, ...args) => { log.push({ id, args, surface: host.currentSurface() }); return true; } },
  };
  const r = host.createReach1({ vscode, context: { subscriptions: [] }, prefix: PREFIX, tools: TOOLS, triesLeft: left, isPro: () => pro });
  r.register();
  return { r, registry, log };
}
const panel = () => { const sent = []; return { sent, webview: { postMessage: (m) => { sent.push(m); return Promise.resolve(true); } }, onDidDispose() {} }; };
const U = 'file:///w/shop.db';

test('REACH2 palette: one entry per Pro tool, "(Pro, 1 free try)"', () => {
  const pal = pkg.contributes.menus.commandPalette;
  const shown = (id) => { const m = pal.find((x) => x.command === id); return !m || m.when !== 'false'; };
  for (const t of TOOLS) {
    const c = pkg.contributes.commands.find((x) => x.command === PALETTE[t.id]);
    assert.ok(c && / \(Pro, 1 free try\)$/.test(c.title), `${t.id}: ${c && c.title}`);
    assert.ok(shown(PALETTE[t.id]), t.id);
    assert.ok(!shown(`${PREFIX}.zovoPro.${t.id}`), `${t.id}: the row/Explorer twin is hidden in the palette`);
  }
  assert.ok(!shown('sqliteTableViewer.runSqlFileOnDatabase'));
  // Run SQL Statement (the second action of the .sql tool) is in the palette only inside a .sql editor
  assert.strictEqual(pal.find((x) => x.command === 'sqliteTableViewer.sqlFile.runStatement').when, 'editorLangId == sql && sqliteTableViewer.proVisible');
});

test('REACH2 right-click: Explorer entries for the database tools; the cell menu for the open-table tools', () => {
  const ex = pkg.contributes.menus['explorer/context'];
  for (const id of ['compare', 'erd', 'exportAll', 'sqlFiles', 'sqlScript']) assert.ok(ex.some((m) => m.command === `${PREFIX}.zovoPro.${id}`), id);
  assert.match(WV, /items\.push\(\['Batch Edit a Column \(Pro\)', \(\) => vscode\.postMessage\(\{ type: 'proTool', id: 'batchEdit' \}\)\]\)/);
  assert.match(WV, /items\.push\(\['Export as a SQL Script \(Pro\)', \(\) => vscode\.postMessage\(\{ type: 'proTool', id: 'sqlScript' \}\)\]\)/);
  assert.ok(WV.includes("items.push([`Open parent row in ${f.parentOf}`, () => fkGo('parent')]);")); // Follow Foreign Keys (PROVAL3)
  assert.deepStrictEqual(validateWebviewMessage({ type: 'proTool', id: 'batchEdit' }), { type: 'proTool', id: 'batchEdit' });
  assert.deepStrictEqual(validateWebviewMessage({ type: 'proTool', id: 'sqlScript', x: 1 }), { type: 'proTool', id: 'sqlScript' });
  assert.strictEqual(validateWebviewMessage({ type: 'proTool', id: 'compare' }), null);
  assert.strictEqual(validateWebviewMessage({ type: 'proTool', id: 'workbench.action.quit' }), null);
  assert.match(EXT, /if \(msg\.type === 'proTool'\) \{ vscode\.commands\.executeCommand\(`sqliteTableViewer\.zovoPro\.\$\{msg\.id\}`, \{ surface: 'cell', uri: uri\.toString\(\) \}\); return; \}/);
});

test('REACH2 Also line: none on open; after a free action one link that runs the same tool command (surface also)', async () => {
  const { r, registry, log } = setup();
  const p = panel();
  assert.ok(!/zovo-reach2-also|Also:/.test(r.slot(p, U)), 'nothing on open');
  assert.strictEqual(r.also('sqlScript', U), true);
  const html = p.sent.at(-1).html;
  const m = /<div class="zovo-reach2-also"><a href="command:sqliteTableViewer\.zovoPro\.sqlScript\?([^"]+)"[^>]*>Also: Export as a SQL Script \(1 free try\)<\/a><\/div><\/nav>$/.exec(html);
  assert.ok(m, html.slice(-300));
  const args = JSON.parse(decodeURIComponent(m[1]));
  assert.deepStrictEqual(args, [{ surface: 'also', uri: U }]);
  await registry.get('sqliteTableViewer.zovoPro.sqlScript')(args[0]);
  assert.strictEqual(log.at(-1).id, 'sqliteTableViewer.sqlScript');
  assert.strictEqual(log.at(-1).surface, 'also');
  assert.strictEqual(r.alsoNote, null);
  // the cell menu surface runs the same command too
  await registry.get('sqliteTableViewer.zovoPro.batchEdit')({ surface: 'cell', uri: U });
  assert.strictEqual(log.at(-1).id, 'sqliteTableViewer.batchEdit');
  assert.strictEqual(log.at(-1).surface, 'cell');
  const s2 = setup({ left: () => 0 });
  s2.r.slot(panel(), U);
  s2.r.also('erd', U);
  assert.match(s2.r.rowHtml(U), />Also: ER Diagram of the Database \(Pro\)</);
  assert.strictEqual(setup({ pro: true }).r.rowHtml(U), '');
});

test('REACH2 Also line: which free action names which tool (extension wiring)', () => {
  assert.match(EXT, /reach\.also\('sqlScript', uri\); \/\/ REACH2: after a free copy of rows/);
  assert.match(EXT, /reach\.also\('exportAll', uri\); \/\/ REACH2: after a free export of one table/);
  assert.match(EXT, /msg\.type === 'saved' && reach\) reach\.also\('compare', uri\)/);
  assert.match(EXT, /msg\.type === 'sqlDone' && reach\) reach\.also\(\/\\bjoin\\b\/i\.test\(lastSql\) \? 'fkNav' : 'sqlFiles', uri\)/);
  assert.match(EXT, /msg\.type === 'schema' && schemaAsked && reach\) \{ schemaAsked = false; reach\.also\('erd', uri\); \}/);
  assert.match(EXT, /\/\^Replaced in \/\.test\(String\(msg\.message \|\| ''\)\) && reach\) reach\.also\('batchEdit', uri\)/);
  const ids = new Set([...EXT.matchAll(/reach\.also\((.*?), uri\)/g)].flatMap((x) => [...x[1].matchAll(/'([A-Za-z]+)'/g)].map((y) => y[1])));
  for (const t of TOOLS) assert.ok(ids.has(t.id), `${t.id} has an Also line`);
  // the Schema tab reply right after a (re)load is not a click: no Also line on open
  assert.match(EXT, /msg\.type === 'schema' && webviewReadyAt && Date\.now\(\) - webviewReadyAt > 3000\) schemaAsked = true/);
});

test('REACH2 rating: policy reach2', () => {
  assert.match(EXT, /createRatingPrompt\(\{[^}]*policy: 'reach2'[^}]*\}\)/);
});
