'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { buildHtml } = require('./html');
const { validateWebviewMessage } = require('./core/protocol');
const { sniff } = require('./core/sqlutil');
const { createRatingPrompt } = require('./rate');
const { registerSupport, commandUris, showLinks } = require('./support');
const { createEditHost, emptyDatabase } = require('./editHost');
const { createPro } = require('./pro');
const { createProTools } = require('./proHost');
const reach1Host = require('./reach1Host');
const { TOOLS: REACH1_TOOLS } = require('./reach1Tools');
const { createSqlFiles } = require('./sqlFiles');
const { createFkNav } = require('./fkNav');
const { createBatchEdit } = require('./batchEdit'); // PRO7B: Zovo Pro "Batch Edit a Column"
const { createSqlScript } = require('./sqlScript'); // PRO8: Zovo Pro "Export as a SQL Script"
let sqlFiles = null; // PROVAL3: Zovo Pro "Run SQL from .sql files"
let fkNav = null; // PROVAL3: Zovo Pro "Follow foreign keys"
let batchEdit = null; // PRO7B: Zovo Pro "Batch edit a column"
let sqlScript = null; // PRO8: Zovo Pro "Export as a SQL script"
let reach = null; // REACH1 Pro tools row and Explorer entries

let pro = { enabled: false, isPro: () => true, require: async () => true, state: () => ({ enabled: false, licensed: true, visible: false }), onDidChange: () => ({ dispose() {} }) };
let proTools = null;

let rating = { success() {}, failure() {} };

const VIEW_TYPE = 'sqliteTableViewer.database';
const KNOWN_EXT = /\.(db|sqlite|sqlite3|db3|s3db|sl3|vscdb|gpkg)$/i;
const STATE_MESSAGES = new Set(['meta', 'view', 'rows', 'objects', 'reloaded', 'reloadFailed', 'pending', 'importProgress']);
const HISTORY_KEY = 'sqliteTableViewer.history';
const HISTORY_MAX = 20;

function settings() {
  const c = vscode.workspace.getConfiguration('sqliteTableViewer');
  return {
    maxFileSizeMB: c.get('maxFileSizeMB', 512),
    copyMaxRows: c.get('copyMaxRows', 100000),
    exportMaxRows: c.get('exportMaxRows', 1000000),
    autoReload: c.get('autoReload', true),
  };
}

const EXPORT_CHOICES = [
  { id: 'csv', label: 'CSV', description: 'comma-separated, with a header row' },
  { id: 'json', label: 'JSON', description: 'one array of objects' },
  { id: 'sql', label: 'SQL INSERT statements', description: 'one INSERT per row, for another SQLite or SQL database' },
];

/** First 16 bytes of a file, or null when it cannot be read. */
async function readHead(uri) {
  try {
    if (uri.scheme === 'file') {
      const fd = await fs.promises.open(uri.fsPath, 'r');
      try { const b = Buffer.alloc(16); const { bytesRead } = await fd.read(b, 0, 16, 0); return b.subarray(0, bytesRead); } finally { await fd.close(); }
    }
    const stat = await vscode.workspace.fs.stat(uri);
    if (stat.size > 64 * 1024 * 1024) return null;
    return (await vscode.workspace.fs.readFile(uri)).subarray(0, 16);
  } catch { return null; }
}

class DatabaseEditorProvider {
  constructor(context) { this.context = context; this.pendingImports = new Map(); this.tabs = new Set(); this.lastActive = null; }

  // PROVAL3: the open viewer tabs, so a .sql file run and the foreign key commands can reach a database's worker.
  addTab(t) { this.tabs.add(t); }
  removeTab(t) { this.tabs.delete(t); if (this.lastActive === t) this.lastActive = null; }
  allTabs() { return [...this.tabs]; }
  forUri(uri) {
    const k = String(uri);
    let best = null;
    for (const t of this.tabs) if (t.uri.toString() === k) { if (t.panel.active) return t; if (!best || t === this.lastActive) best = t; }
    return best;
  }
  activeTab() {
    for (const t of this.tabs) if (t.panel.active) return t;
    return this.lastActive && this.tabs.has(this.lastActive) && this.lastActive.panel.visible ? this.lastActive : null;
  }
  waitFor(uri, ms) {
    return new Promise(resolve => {
      const t0 = Date.now();
      const tick = () => { const t = this.forUri(uri); if (t || Date.now() - t0 > ms) resolve(t || null); else setTimeout(tick, 100); };
      tick();
    });
  }

  openCustomDocument(uri) { return { uri, dispose() {} }; }

  async resolveCustomEditor(document, panel) {
    const ctx = this.context;
    const dist = vscode.Uri.joinPath(ctx.extensionUri, 'dist');
    const media = vscode.Uri.joinPath(ctx.extensionUri, 'media');
    // Command links are limited to the two support commands and the settings page (footer "Hide" link).
    panel.webview.options = { enableScripts: true, localResourceRoots: [dist, media], enableCommandUris: [...commandUris('sqliteTableViewer'), ...(reach ? reach.commandUris() : [])] };
    const uri = document.uri;
    const name = path.posix.basename(uri.path);
    // CONV6 (T7): the local count of the files opened with this viewer, for the Pro panel's maker note. No UI, no network.
    try { if (pro && pro.license && typeof pro.license.noteOpen === 'function') pro.license.noteOpen(uri); } catch { /* the count is optional */ }
    panel.webview.html = buildHtml({
      cspSource: panel.webview.cspSource,
      scriptUri: panel.webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js')).toString(),
      styleUri: panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'webview.css')).toString(),
      title: name,
      showSupportLinks: showLinks(vscode, 'sqliteTableViewer'),
      reach1: reach ? reach.slot(panel, document.uri) : '',
    });

    const opts = settings();
    let worker = null;
    let disposed = false;
    let webviewReady = false;
    let webviewReadyAt = 0; // REACH2: a schema reply right after a (re)load is not a user action
    let schemaAsked = false;
    let lastSql = ''; // REACH2: the last query (a JOIN names Follow Foreign Keys in the Also line)
    let fatal = null;
    let exportTarget = null;
    let counted = false; // one success per opened tab, for the rating prompt
    const warnings = [];
    const queue = [];
    const toWebview = msg => {
      if (disposed) return;
      if (webviewReady) { panel.webview.postMessage(msg); return; }
      if (!STATE_MESSAGES.has(msg.type) && !(msg.type === 'error' && !msg.transient)) queue.push(msg);
    };
    const editHost = createEditHost({
      vscode, uri, name, pro, toWebview: m => toWebview(m), getWorker: () => worker,
      reload: r => reload(r),
    });
    // PROVAL3: requests from the host to this tab's worker (a .sql file run, a foreign key jump) and their replies.
    const replies = new Map();
    let replySeq = 0;
    let readyDone = null;
    const whenReady = new Promise(r => { readyDone = r; });
    const dropReplies = message => { for (const r of replies.values()) r({ ok: false, message }); replies.clear(); };
    const request = m => new Promise(resolve => {
      if (!worker || disposed || fatal) { resolve({ ok: false, message: fatal ? fatal.message : 'The database is not open.' }); return; }
      const hostReq = ++replySeq;
      replies.set(hostReq, resolve);
      worker.postMessage({ ...m, hostReq });
    });
    const tab = {
      uri, panel, request, whenReady, focus: null, local: uri.scheme === 'file',
      get editing() { return editHost.editing; },
      enableEditing: () => editHost.enableEditing(),
    };
    this.addTab(tab);
    if (panel.active) this.lastActive = tab;
    const failHost = message => { fatal = { type: 'error', message }; rating.failure(); toWebview(fatal); readyDone({ ok: false, message }); dropReplies(message); };
    const history = () => ctx.globalState.get(HISTORY_KEY, []);

    const startWorker = async () => {
      const limit = opts.maxFileSizeMB * 1024 * 1024;
      const stat = await vscode.workspace.fs.stat(uri);
      if (stat.size > limit) {
        throw new Error(`This database is ${(stat.size / 1048576).toFixed(0)} MB. SQLite Editor loads the whole file into memory, and the limit is ${opts.maxFileSizeMB} MB (setting sqliteTableViewer.maxFileSizeMB). Open a smaller copy, or raise the limit if this machine has the memory.`);
      }
      const source = await readSource();
      worker = new Worker(path.join(ctx.extensionPath, 'dist', 'worker.js'), { resourceLimits: { maxOldGenerationSizeMb: 4096 } });
      worker.on('message', msg => {
        if (!msg) return;
        if (msg.type === 'hostReply') { const r = replies.get(msg.hostReq); replies.delete(msg.hostReq); if (r) r(msg); return; }
        if (msg.type === 'opened') readyDone({ ok: true });
        if (msg.type === 'error' && !msg.transient) { readyDone({ ok: false, message: msg.message }); dropReplies(msg.message); }
        if (msg.type === 'copyResult') return onCopy(msg);
        if (msg.type === 'saved' && reach) reach.also('compare', uri); // REACH2: after a free save of edits
        if (msg.type === 'sqlDone' && reach) reach.also(/\bjoin\b/i.test(lastSql) ? 'fkNav' : 'sqlFiles', uri); // REACH2: after a free query
        if (msg.type === 'schema' && schemaAsked && reach) { schemaAsked = false; reach.also('erd', uri); } // REACH2: after a Schema tab click
        if (msg.type === 'flash' && /^Replaced in /.test(String(msg.message || '')) && reach) reach.also('batchEdit', uri); // REACH2: after a free find and replace
        if (editHost.onWorker(msg)) return;
        if (msg.type === 'exportResult') return onExport(msg);
        if (msg.type === 'error' && !msg.transient) { fatal = msg; rating.failure(); }
        if (msg.type === 'opened' || msg.type === 'reloaded') lastWal = msg.wal || null;
        if (msg.type === 'reloaded' || msg.type === 'reloadFailed') reloadDone(msg);
        if (msg.type === 'meta' && !counted && !fatal) { counted = true; rating.success(uri); }
        if (msg.type === 'objects' && this.pendingImports.has(uri.toString())) {
          const csv = this.pendingImports.get(uri.toString());
          this.pendingImports.delete(uri.toString());
          editHost.importFrom(csv);
        }
        toWebview(msg);
      });
      worker.on('error', e => failHost(`The reader stopped: ${e.message}`));
      worker.on('exit', code => { dropReplies('The reader stopped.'); if (!disposed && code !== 0 && !fatal) failHost('The reader ran out of memory or crashed. Lower sqliteTableViewer.maxFileSizeMB and reopen the file.'); });
      worker.postMessage({ type: 'open', source, options: workerOptions(stat.size) });
      if (warnings.length) toWebview({ type: 'warnings', warnings });
    };

    const workerOptions = size => ({ fileSize: size, copyMaxRows: opts.copyMaxRows, exportMaxRows: opts.exportMaxRows });
    // Local files are read by the worker itself (with their -wal). Other file systems are read here.
    const readSource = async () => {
      if (uri.scheme === 'file') return { path: uri.fsPath };
      const bytes = await vscode.workspace.fs.readFile(uri);
      let wal = null;
      try { wal = await vscode.workspace.fs.readFile(uri.with({ path: uri.path + '-wal' })); } catch { /* no WAL file */ }
      return { bytes, wal };
    };

    // ---------- reload when the file or its -wal changes ----------
    let lastWal = null;
    let reloading = false;
    let reloadAgain = null;
    let retried = false;
    const reload = async reason => {
      if (!worker || fatal || disposed) return;
      if (editHost.editing || editHost.importing) { toWebview({ type: 'reloadFailed', message: 'Editing is on. Save or discard your changes, then reload.', editing: true }); return; }
      if (reloading) { reloadAgain = reason; return; }
      reloading = true;
      try {
        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.size > opts.maxFileSizeMB * 1024 * 1024) throw new Error(`The file grew past ${opts.maxFileSizeMB} MB (sqliteTableViewer.maxFileSizeMB), so it was not reloaded.`);
        worker.postMessage({ type: 'reload', reason, source: await readSource(), options: workerOptions(stat.size) });
      } catch (e) {
        reloading = false;
        toWebview({ type: 'reloadFailed', message: e.message || String(e) });
      }
    };
    const reloadDone = msg => {
      reloading = false;
      if (msg.type === 'reloadFailed' && !retried && !reloadAgain) {
        // A write in progress can leave the file half-updated for a moment. Try once more.
        retried = true;
        setTimeout(() => reload('file'), 1500);
        return;
      }
      retried = false;
      if (reloadAgain) { const r = reloadAgain; reloadAgain = null; reload(r); }
    };
    let changeTimer = null;
    const onFileChange = () => {
      if (disposed) return;
      clearTimeout(changeTimer);
      changeTimer = setTimeout(() => {
        // While editing, a reload would drop the staged changes. Show the notice; Save refuses a changed file anyway.
        if (editHost.editing || editHost.importing) toWebview({ type: 'fileChanged', editing: true });
        else if (settings().autoReload) reload('file');
        else toWebview({ type: 'fileChanged' });
      }, 300);
    };
    const watchers = [];
    try {
      if (uri.scheme === 'file') {
        // A stat of the database and its -wal once a second. VS Code's file watcher and fs.watch both
        // missed writes from another process on macOS (VS Code 1.142, a Python WAL writer), so poll.
        for (const f of [uri.fsPath, uri.fsPath + '-wal']) {
          const onStat = (cur, prev) => {
          if (cur.mtimeMs === prev.mtimeMs && cur.size === prev.size) return;
          if (f === uri.fsPath && editHost.isOwnWrite(cur)) return; // our own Save
          onFileChange();
        };
          fs.watchFile(f, { interval: 1000, persistent: false }, onStat);
          watchers.push({ dispose: () => fs.unwatchFile(f, onStat) });
        }
      } else {
        const dirUri = vscode.Uri.joinPath(uri, '..');
        for (const f of [name, name + '-wal']) {
          const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(dirUri, f));
          watchers.push(w, w.onDidChange(onFileChange), w.onDidCreate(onFileChange), w.onDidDelete(onFileChange));
        }
      }
    } catch { /* this file system cannot be watched; the Reload button still works */ }

    const onCopy = async msg => {
      await vscode.env.clipboard.writeText(msg.text || '');
      toWebview({ type: 'copied', rows: msg.rows, format: msg.format, truncated: !!msg.truncated });
      if (reach && msg.rows > 0) reach.also('sqlScript', uri); // REACH2: after a free copy of rows
      if (msg.truncated) vscode.window.showWarningMessage(`Copied the first ${Number(msg.rows).toLocaleString('en-US')} rows (sqliteTableViewer.copyMaxRows).`);
    };

    const startExport = async suggested => {
      if (exportTarget || !worker) return;
      let fmt = suggested;
      if (!fmt) {
        const pick = await vscode.window.showQuickPick(EXPORT_CHOICES, { title: 'Export the rows in view', placeHolder: 'Pick a format' });
        if (!pick) return;
        fmt = pick.id;
      }
      const choice = EXPORT_CHOICES.find(c => c.id === fmt);
      const base = name.replace(/\.[^.]+$/, '');
      const dir = uri.scheme === 'file' ? vscode.Uri.joinPath(uri, '..') : undefined;
      const target = await vscode.window.showSaveDialog({
        title: `Export ${choice.label}`, saveLabel: 'Export',
        defaultUri: dir ? vscode.Uri.joinPath(dir, `${base}-export.${fmt}`) : undefined,
        filters: { [choice.label]: [fmt] },
      });
      if (!target) return;
      if (target.toString() === uri.toString()) { vscode.window.showErrorMessage('Pick another file. The export never overwrites the database.'); return; }
      exportTarget = target;
      toWebview({ type: 'exporting', format: fmt });
      worker.postMessage({ type: 'export', format: fmt });
    };

    const onExport = async msg => {
      const target = exportTarget;
      exportTarget = null;
      try {
        if (!msg.ok) throw new Error(msg.error);
        await vscode.workspace.fs.writeFile(target, Buffer.from(msg.text, 'utf8'));
      } catch (e) {
        toWebview({ type: 'exported', ok: false });
        vscode.window.showErrorMessage(`Export failed: ${e.message || e}`);
        return;
      }
      toWebview({ type: 'exported', ok: true, rows: msg.rows, bytes: msg.bytes, format: msg.format, truncated: msg.truncated });
      if (reach) reach.also('exportAll', uri); // REACH2: after a free export of one table
      vscode.window.showInformationMessage(`Exported ${Number(msg.rows).toLocaleString('en-US')} rows to ${path.posix.basename(target.path)}.` + (msg.truncated ? ' The export stopped at sqliteTableViewer.exportMaxRows.' : ''));
    };

    panel.onDidChangeViewState(e => { if (!e.webviewPanel.visible) webviewReady = false; if (e.webviewPanel.active) this.lastActive = tab; });

    panel.webview.onDidReceiveMessage(async raw => {
      const msg = validateWebviewMessage(raw);
      if (!msg) return;
      if (msg.type === 'schema' && webviewReadyAt && Date.now() - webviewReadyAt > 3000) schemaAsked = true; // REACH2: a click, not a restored tab
      if (msg.type === 'runSql') lastSql = String(msg.sql || ''); // REACH2
      if (msg.type === 'ready') {
        webviewReady = true;
        webviewReadyAt = Date.now(); // REACH2
        // proEnabled stays false: the 0.3.0 table tools it marked are free. The 0.4.0 Pro tools use the 'pro' message.
        panel.webview.postMessage({ type: 'init', fileName: name, history: history(), canEdit: uri.scheme === 'file', proEnabled: false, isPro: true });
        panel.webview.postMessage({ type: 'pro', ...pro.state(), local: uri.scheme === 'file' });
        if (warnings.length) panel.webview.postMessage({ type: 'warnings', warnings });
        panel.webview.postMessage({ type: 'settings', autoReload: settings().autoReload });
        if (lastWal) panel.webview.postMessage({ type: 'wal', wal: lastWal });
        while (queue.length) { const q = queue.shift(); if (q.type !== 'warnings') panel.webview.postMessage(q); }
        if (fatal) panel.webview.postMessage(fatal);
        else if (worker) worker.postMessage({ type: 'resync' });
        return;
      }
      if (msg.type === 'openSettings') { vscode.commands.executeCommand('workbench.action.openSettings', 'sqliteTableViewer'); return; }
      if (msg.type === 'reload') { reload('manual'); return; }
      if (msg.type === 'setAutoReload') {
        await vscode.workspace.getConfiguration('sqliteTableViewer').update('autoReload', msg.on, vscode.ConfigurationTarget.Global);
        toWebview({ type: 'settings', autoReload: msg.on });
        if (msg.on) reload('manual');
        return;
      }
      if (msg.type === 'export') { startExport(msg.format); return; }
      if (msg.type === 'proTools') { if (proTools) proTools.pick(uri); return; }
      if (msg.type === 'proTool') { vscode.commands.executeCommand(`sqliteTableViewer.zovoPro.${msg.id}`, { surface: 'cell', uri: uri.toString() }); return; } // REACH2: the cell right-click menu
      if (msg.type === 'focus') { tab.focus = msg.row === null ? null : { row: msg.row, col: msg.col, version: msg.version, r0: msg.r0, r1: msg.r1 }; return; }
      if (msg.type === 'batchEdit') { if (batchEdit) batchEdit.onWebview(tab, msg); return; } // PRO7B: Pro tool, checked in batchEdit.js
      if (msg.type === 'sqlScript') { if (sqlScript) sqlScript.onWebview(tab, msg); return; } // PRO8: Pro tool, checked in sqlScript.js
      if (msg.type === 'fkParent' || msg.type === 'fkChildren') { if (fkNav) fkNav.onWebview(tab, msg); return; } // PROVAL3: Pro jump, checked in fkNav.js
      if (editHost.handle(msg)) return;
      if (msg.type === 'runSql') {
        const h = [msg.sql.trim(), ...history().filter(s => s !== msg.sql.trim())].slice(0, HISTORY_MAX);
        await ctx.globalState.update(HISTORY_KEY, h);
        toWebview({ type: 'history', history: h });
      }
      if (worker) worker.postMessage(msg);
    });

    const proSub = pro.onDidChange(s => { if (!disposed) panel.webview.postMessage({ type: 'pro', ...s, local: uri.scheme === 'file' }); });
    panel.onDidDispose(() => {
      proSub.dispose();
      this.removeTab(tab);
      dropReplies('The SQLite Editor tab was closed.');
      readyDone({ ok: false, message: 'The SQLite Editor tab was closed.' });
      if (editHost.pending > 0) {
        vscode.window.showWarningMessage(`${name} was closed with ${editHost.pending} unsaved change${editHost.pending === 1 ? '' : 's'}. They were dropped, and the file was not changed.`);
      }
      disposed = true;
      clearTimeout(changeTimer);
      watchers.forEach(w => w.dispose());
      if (worker) worker.terminate();
    });

    try { await startWorker(); } catch (e) { failHost(e.message || String(e)); }
  }
}

function activate(context) {
  pro = createPro({ vscode, context });
  proTools = createProTools({ vscode, pro, extensionPath: context.extensionPath });
  proTools.register(context);
  const provider = new DatabaseEditorProvider(context);
  const tabs = { all: () => provider.allTabs(), forUri: u => provider.forUri(u), active: () => provider.activeTab(), waitFor: (u, ms) => provider.waitFor(u, ms) };
  // PROVAL3: never stop the viewer from opening because of a Pro tool (an editor without one of these APIs)
  try { sqlFiles = createSqlFiles({ vscode, context, pro, tabs }); sqlFiles.register(); } catch { sqlFiles = null; }
  try { fkNav = createFkNav({ vscode, pro, tabs }); fkNav.register(context); } catch { fkNav = null; }
  try { batchEdit = createBatchEdit({ vscode, pro, tabs }); batchEdit.register(context); } catch { batchEdit = null; }
  try { sqlScript = createSqlScript({ vscode, pro, tabs }); sqlScript.register(context); } catch { sqlScript = null; }
  proTools.more = { ...(sqlFiles ? { sqlFiles: arg => sqlFiles.runFileOn(arg) } : {}), ...(fkNav ? { fkNav: arg => fkNav.command(arg) } : {}), ...(batchEdit ? { batchEdit: arg => batchEdit.command(arg) } : {}), ...(sqlScript ? { sqlScript: arg => sqlScript.command(arg) } : {}) };
  reach = reach1Host.createReach1({ vscode, context, prefix: 'sqliteTableViewer', tools: REACH1_TOOLS, triesLeft: t => pro.triesLeft(t), isPro: () => pro.has(), enabled: () => vscode.workspace.getConfiguration('sqliteTableViewer').get('showProFeatures', true) !== false });
  reach.register();
  reach.entries(); // CYCLE2A: status bar item while a viewer is active, editor title bar menu
  context.subscriptions.push(pro.onDidChange(() => reach.refresh()));
  context.subscriptions.push(pro.onDidUse(() => reach.refresh())); // TRIES2: new tries label right after a try is used
  rating = createRatingPrompt({ vscode, context, extensionId: 'zovo.sqlite-table-viewer', section: 'sqliteTableViewer', name: 'SQLite Editor', policy: 'reach2' }); // REACH2: once, 3 good files on 2 days, never after a Pro panel
  registerSupport({ vscode, context, prefix: 'sqliteTableViewer', selfId: 'zovo.sqlite-table-viewer' });
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, { webviewOptions: { retainContextWhenHidden: false }, supportsMultipleEditorsPerDocument: true }),
    vscode.commands.registerCommand('sqliteTableViewer.open', async uri => {
      const target = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri;
      if (!target) { vscode.window.showInformationMessage('Right-click a file in the Explorer and pick "Open in SQLite Editor".'); return; }
      const head = await readHead(target);
      if (!head || sniff(head) === 'other') {
        vscode.window.showWarningMessage(`${path.posix.basename(target.path)} does not start with the "SQLite format 3" header, so it is not a SQLite database.`);
        return;
      }
      await vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE);
    }),
    vscode.commands.registerCommand('sqliteTableViewer.csvToNewDatabase', async arg => {
      let csv = arg instanceof vscode.Uri ? arg : null;
      if (!csv) {
        const picked = await vscode.window.showOpenDialog({ title: 'Pick a CSV or TSV file to import into a new SQLite database', openLabel: 'Pick CSV', canSelectMany: false, filters: { 'CSV and TSV': ['csv', 'tsv', 'tab', 'txt', 'psv'], 'All files': ['*'] } });
        csv = picked && picked[0];
      }
      if (!csv) return;
      if (csv.scheme !== 'file') { vscode.window.showWarningMessage('Pick a file on this computer.'); return; }
      const target = await vscode.window.showSaveDialog({
        title: 'Name the new SQLite database', saveLabel: 'Create database',
        defaultUri: vscode.Uri.file(csv.fsPath.replace(/\.[^.\\/]+$/, '') + '.db'), filters: { 'SQLite database': ['db', 'sqlite', 'sqlite3'] },
      });
      if (!target) return;
      if (target.scheme !== 'file') { vscode.window.showWarningMessage('Pick a folder on this computer.'); return; }
      if (fs.existsSync(target.fsPath)) {
        vscode.window.showWarningMessage(`${path.basename(target.fsPath)} already exists. Open it and use Import CSV to add a table, or pick a new name.`);
        return;
      }
      fs.writeFileSync(target.fsPath, emptyDatabase(), { flag: 'wx' });
      provider.pendingImports.set(target.toString(), csv.fsPath);
      await vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE);
    }),
    vscode.commands.registerCommand('sqliteTableViewer.openWalkthrough', () => vscode.commands.executeCommand('workbench.action.openWalkthrough', 'zovo.sqlite-table-viewer#sqliteTableViewer.start', false)),
  );
  // A SQLite file with another extension (.data, .store, no extension) opens as binary text.
  // Check its header once. 0.4.4: no message any more (nothing pops up on open); a quiet status bar button
  // "Open in SQLite Editor" shows while that file's text tab is the active one.
  const offered = new Set();
  const sqliteTabs = new Set();
  const offer = vscode.window.createStatusBarItem ? vscode.window.createStatusBarItem((vscode.StatusBarAlignment || {}).Right, 100) : null;
  if (offer) context.subscriptions.push(offer);
  const activeTextUri = () => {
    const g = vscode.window.tabGroups.activeTabGroup;
    const t = g && g.activeTab;
    return t && t.input instanceof vscode.TabInputText ? t.input.uri : null;
  };
  const updateOffer = () => {
    if (!offer) return;
    const u = activeTextUri();
    if (!u || !sqliteTabs.has(u.toString())) { offer.hide(); return; }
    offer.text = '$(database) Open in SQLite Editor';
    offer.tooltip = `${path.posix.basename(u.path)} is a SQLite database. Click to open it in SQLite Editor.`;
    offer.command = { command: 'vscode.openWith', title: 'Open in SQLite Editor', arguments: [u, VIEW_TYPE] };
    offer.show();
  };
  const checkTabs = async tabs => {
    for (const tab of tabs) {
      const input = tab.input;
      if (!(input instanceof vscode.TabInputText) || input.uri.scheme !== 'file' || KNOWN_EXT.test(input.uri.path)) continue;
      const key = input.uri.toString();
      if (offered.has(key)) continue;
      offered.add(key);
      const head = await readHead(input.uri);
      if (!head || sniff(head) !== 'sqlite') continue;
      sqliteTabs.add(key);
    }
    updateOffer();
  };
  context.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(e => { checkTabs(e.opened); updateOffer(); }));
  // Tabs opened before activation (onStartupFinished) get the same check.
  checkTabs(vscode.window.tabGroups.all.flatMap(g => g.tabs));
}

function deactivate() {}

module.exports = { activate, deactivate, KNOWN_EXT, VIEW_TYPE, DatabaseEditorProvider };
