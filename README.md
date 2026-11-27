# SQLite Viewer & Editor, SQLite3 Database Browser

Open a .db or .sqlite file in VS Code as a table, then edit cells, run SQL or import a CSV, with Undo.

![store.db open in SQLite Viewer in VS Code. The customers table shows 8,000 rows, a click opens the orders table with 15,000 rows, then the Schema tab.](https://raw.githubusercontent.com/theluckystrike/sqlite-table-viewer/main/images/list2-first.gif)

- Read-only until you click Enable editing. Save makes a backup copy first.
- SQL, views, indexes and triggers, and a live reload from the -wal file.
- 1,000,000 CSV rows import in about 2 seconds.

Zovo Pro is USD 19 once and turns on the Pro tools in every Zovo extension on your computer. Here it adds database compare with a sync script, ER diagrams, export of every table at once, running statements from your .sql files with parameters, following foreign keys from row to row, and batch edit of a column on many rows, with 1 free try each. Pay by card, no account needed ([what is free and what is Pro](#free-and-zovo-pro)).

## Teams and companies

- Zovo Pro Team is the company licence: USD 59 once for a team of 5, one key, the Pro tools in every Zovo extension that has them. [See Zovo Pro Team](https://license.zovo.one/buy/zovo-pro-team?client_reference_id=readme-sqlite)
- Commercial use is allowed.
- The key is checked on your computer, so it works offline. No account and no subscription.
- Invoice with your company name and tax ID on request: support@zovo.one.

## More about it

<a href="https://raw.githubusercontent.com/theluckystrike/sqlite-table-viewer/main/images/edit-dark.png"><img src="https://raw.githubusercontent.com/theluckystrike/sqlite-table-viewer/main/images/edit-dark.png" alt="VS Code with chinook.db open on the Track table in editing mode. Three staged changes are listed as UPDATE statements above the grid, with Undo, Show SQL and Save buttons in the edit bar." width="100%"></a>

*A real VS Code window with the Chinook sample database. Three cells were changed; nothing is on disk until Save.*

<a href="https://marketplace.visualstudio.com/items?itemName=zovo.sqlite-table-viewer"><img src="https://img.shields.io/visual-studio-marketplace/i/zovo.sqlite-table-viewer?label=VS%20Code%20installs" alt="VS Code installs"></a>
<a href="https://marketplace.visualstudio.com/items?itemName=zovo.sqlite-table-viewer"><img src="https://img.shields.io/visual-studio-marketplace/v/zovo.sqlite-table-viewer?label=version" alt="Version"></a>
<a href="https://github.com/theluckystrike/sqlite-table-viewer/blob/HEAD/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>

Free, no paywall, no sign-in, works offline. Click a `.db` or `.sqlite` file and it opens read-only. Click Enable editing to change cells and rows, run INSERT or UPDATE, or import a CSV file. Every change waits in a pending list with its SQL and Undo. Save checks the constraints, makes a backup copy and replaces the file in one step.

- Read-only until you say so. Nothing is written before you click Enable editing and then Save. Before editing starts it tells you when another program has the file open, when the `-wal` file holds transactions that are not in the main file yet, or when a `-journal` shows a write in progress.
- Safe Save. A backup copy first (`name.db.20261109-143000.bak`), then the new file goes to a temp file, is flushed to disk and replaces the old one with a rename. If the file changed on disk since you opened it, Save refuses and keeps your changes.
- CSV and TSV import. 1,000,000 rows import in about 2 seconds with a progress bar and Cancel. Pick the delimiter, encoding and header row, map the columns, then Save.
- Sees the `-wal` file and reloads live while your app writes, as before.
- No network. Plain JavaScript and SQLite compiled to WebAssembly, running in VS Code. No telemetry.

## Quick start

1. Install SQLite Editor & Viewer.
2. Click any `.db`, `.sqlite`, `.sqlite3`, `.db3`, `.s3db`, `.sl3`, `.vscdb` or `.gpkg` file. It opens as a table, read-only.
3. To change it, click Enable editing. Double-click a cell (or press Enter, F2, or just type), change it, press Enter. Press Save (Ctrl+S or Cmd+S) when you are done.

To make a new database from a CSV file, right-click the `.csv` file in the Explorer and pick Import CSV into a new SQLite database.

## Editing

| Action | How |
|---|---|
| Change a cell | Double-click, Enter, F2 or type. Enter saves the cell and moves down, Tab moves right, Esc cancels. |
| Set NULL | Select one cell and press Delete. |
| Long text, JSON, BLOB | Space opens the cell panel. Pick TEXT, INTEGER, REAL, NULL or BLOB (hex), or Load file into cell. Save BLOB to file writes a BLOB out. |
| Add, copy, remove rows | + Row, Duplicate, Delete rows (or click row numbers and press Delete). A new row fills NOT NULL columns, and a NOT NULL foreign key gets an existing parent key. |
| SQL | INSERT, UPDATE, DELETE, REPLACE, CREATE, DROP and ALTER run in the SQL tab as staged changes. BEGIN, COMMIT, ATTACH and VACUUM do not: the editor owns the transaction. |
| Table tools | Add, rename and drop columns, rename a table, find and replace in a column. |
| Undo | Undo (Ctrl+Z or Cmd+Z in the grid) takes back the last change. Show SQL lists every staged statement, Discard all drops them. |

Values are stored the way the column asks: typing `42` into an INTEGER column stores the number 42, `007` stays text, and a 64-bit integer keeps every digit. A CHECK, NOT NULL, UNIQUE or foreign key error refuses only that one change and says which constraint it was. Your other pending changes stay.

### What Save does

1. Looks at the file again. If its size, modified time or header changed since it was loaded, Save stops: another program wrote to it.
2. Stops when the `-wal` file holds committed frames or a hot `-journal` exists. "Checkpoint and reload" runs `PRAGMA wal_checkpoint(TRUNCATE)` with the sqlite3 tool when it is installed.
3. Checks foreign keys (`PRAGMA foreign_key_check`) and runs `PRAGMA quick_check`. A deferred foreign key that breaks is named with its table and row.
4. Copies the file to `name.db.YYYYMMDD-HHMMSS.bak` next to it, or to `~/.zovo-sqlite-backups` (setting `sqliteTableViewer.backupLocation`).
5. Writes the new database to a temp file in the same folder, flushes it to disk, and renames it over the original. A WAL-mode database stays in WAL mode.

A crash at any point leaves the old file or the new one, never half of each. The tests open every saved file in the sqlite3 tool and run `PRAGMA integrity_check`.

## Import CSV and TSV

<a href="https://raw.githubusercontent.com/theluckystrike/sqlite-table-viewer/main/images/import-preview-dark.png"><img src="https://raw.githubusercontent.com/theluckystrike/sqlite-table-viewer/main/images/import-preview-dark.png" alt="The import panel for million.csv: comma delimiter, UTF-8, header row, a new table named orders, five columns with guessed types INTEGER, TEXT, REAL, TEXT, TEXT, and a preview of the first rows." width="100%"></a>

- Import CSV in the toolbar adds a table to the open database, or adds rows to an existing table (CSV columns map to table columns by name).
- The preview shows the first 200 rows. The delimiter (comma, semicolon, tab, pipe), the encoding (UTF-8, Windows-1252, UTF-16) and the header row are guessed and can be changed. Column types are guessed as INTEGER, REAL or TEXT, and values with leading zeros (ZIP codes, IDs) stay TEXT.
- Quoted fields with commas, doubled quotes and line breaks inside quotes are read correctly.
- The file is read in 1 MB pieces, so a large file never sits in memory as text. The progress bar shows rows and bytes, and Cancel rolls everything back.
- A row that breaks a constraint stops the import at its line number and adds nothing.

The whole import is one staged change: Undo removes it, Save writes it.

<a href="https://raw.githubusercontent.com/theluckystrike/sqlite-table-viewer/main/images/import-done-dark.png"><img src="https://raw.githubusercontent.com/theluckystrike/sqlite-table-viewer/main/images/import-done-dark.png" alt="orders.db after the import: the orders table with 1,000,000 rows in the grid and one staged change, CREATE TABLE orders and INSERT INTO orders repeated 1,000,000 times." width="100%"></a>

*1,000,000 rows (46 MB of CSV) imported in a real VS Code window in about 2 seconds, then saved. The grid stayed responsive the whole time.*

## Why this one

People who use SQLite tools in VS Code have reported these problems. The right column says how this extension behaves, and which test checks it.

| Reported problem | Link | Here |
|---|---|---|
| A paid tier blocks basic use: "paywall makes it really bad, can't even open the db" (September 2026), "Says it's free but it's not free" (September 2026). | [Marketplace reviews of a popular SQLite viewer](https://marketplace.visualstudio.com/items?itemName=qwtel.sqlite-viewer&ssr=false#review-details) | Opening, viewing, editing, Save and CSV import are free, with no account and no license banner. |
| Changes reached the disk only after the editor tab was closed. | [sqlite3-editor issue 87](https://github.com/yy0931/sqlite3-editor/issues/87) | Save writes the file at once. The real VS Code test opens the file in the sqlite3 tool right after Save and finds the new values and `integrity_check` ok. |
| Opening a database locked it, so the app that owns it got "attempt to write a readonly database". | [sqlite3-editor issue 60](https://github.com/yy0931/sqlite3-editor/issues/60) | The file is read into memory and closed. Another program can keep writing while it is open, and the view reloads. The test writes to the file from the sqlite3 tool during an edit. |
| A database was reported damaged after it was opened in an editor while it was in use. | [sqlite3-editor issue 49](https://github.com/yy0931/sqlite3-editor/issues/49) | Read-only until Enable editing. Save refuses a file that changed, a `-wal` with pending transactions and a hot journal, makes a backup, and replaces the file atomically. |

## Free and Zovo Pro

Everything in the sections above is free and stays free: opening, reading, the SQL tab, editing cells and rows, Save with a backup, CSV and TSV import with column transforms, the table tools, and export of the rows in view. There is no trial timer and no license banner, and nothing about Pro shows when a database opens.

Zovo Pro is USD 19 once and unlocks the Pro tools in every Zovo extension. It adds seven tools for work across a whole database. Each one can be used once for free on each computer. The try counts only when the tool finished its work (it wrote its files, showed the results of a .sql run, opened the rows of a key, staged a batch edit, or opened or saved a SQL script); Escape, Cancel or an error costs nothing. Every later use asks again, in any file or tab. After that, starting the tool shows one dialog with Pay by card (USD 19, no account) first, then GitHub Sponsors (the "$19 one time" tier), Pay with PayPal (you get a license key) and Enter a key. Turn Pro on once: the other Zovo extensions on the same computer read it from `~/.zovo/pro.json` (readable only by you; the key, or your GitHub login and tier, never a token) and are Pro too, with no second sign-in or paste.

"Zovo Pro, USD 19" links and "Zovo Pro: Get Zovo Pro" in the Command Palette open one short list: "Pay by card, USD 19, no account" comes first, then GitHub Sponsors, PayPal and "Enter a key". VS Code asks once before it opens the card checkout; choose Open. After you pay, the page shows your license key (it starts with `ZOVO1.`). Paste it with "Zovo Pro: Enter Zovo Pro license key".

Start them from the DB tools button (with a small PRO badge) in the editor, the small "Pro tools" row under the toolbar (it shows the free try left for each tool; × hides it until VS Code restarts), the Command Palette, or a right-click on a database file in the Explorer: "Zovo Pro: Compare SQLite Databases", "Zovo Pro: ER Diagram of the Database", "Zovo Pro: Export All Tables to Excel or CSV" and "Zovo Pro: Run .sql Files on the Database". In a .sql file, use "Run on <database>" above a statement, or "Run SQL Statement on a SQLite Database (Pro)" and "Run SQL File on a SQLite Database (Pro, 1 free try)" in the Command Palette and the editor's right-click menu. For foreign keys, use the Parent row and Rows that point here buttons in the viewer, a right-click on a cell, or "Follow Foreign Keys from the Selected Cell (Pro, 1 free try)". For a batch edit, use "Batch edit a column (PRO)" in Table tools while editing, the Pro tools row, a right-click on a cell ("Batch Edit a Column (Pro)"), or "Batch Edit a Column of the Open Table (Pro, 1 free try)" in the Command Palette. For a SQL script, use the DB tools button, the Pro tools row, "Export as a SQL script (PRO)" in Table tools while editing, a right-click on a database file in the Explorer ("Zovo Pro: Export as a SQL Script"), a right-click on a cell ("Export as a SQL Script (Pro)"), or "Export as a SQL Script (Pro, 1 free try)" in the Command Palette. Compare, ER Diagram and Export All are in the Command Palette as "Compare SQLite Databases (Pro, 1 free try)", "ER Diagram of a SQLite Database (Pro, 1 free try)" and "Export All SQLite Tables to Excel or CSV (Pro, 1 free try)".

After a free action, the Pro tools row shows one line for a related tool. Examples: after a copy of rows, "Also: Export as a SQL Script (1 free try)"; after an export of the rows in view, "Also: Export All Tables to Excel or CSV (1 free try)"; after Save, "Also: Compare SQLite Databases (1 free try)". It is a line in the row, not a popup.

| Pro tool | What you get |
|---|---|
| Compare SQLite Databases (Pro) | Tables, columns, indexes, views, triggers and rows of two SQLite files, with rows matched by primary key (or rowid). A Markdown report with counts and the first differences of each table, and `a-vs-b-sync.sql`, a script that makes the second database match the first. The script is opened in an editor and never run for you. |
| ER Diagram of a SQLite Database (Pro) | `name-er.svg` (tables, columns, keys and a line for each foreign key), `name-er.mmd` (Mermaid `erDiagram`, renders on GitHub) and `name-schema.md` with every table, column, key, index, trigger and view. |
| Export All SQLite Tables to Excel or CSV (Pro) | One Excel workbook with a sheet per table (bold, frozen header row), or a folder with one CSV file per table. |
| Run SQL from .sql files (Pro) | Run the statement under the cursor, the selection or the whole file on a database you pick once per .sql file. `:name`, `@name`, `$name`, `?` and `?3` parameters are asked in an input box and remember the last value. Each SELECT becomes a result set in the grid, and a bar above it switches between them. INSERT, UPDATE and DDL run only after Enable editing, as staged changes with Undo, and BEGIN and COMMIT lines are skipped. After a run, table and column names complete in that .sql file. One run is one use. |
| Batch edit a column (Pro) | Set one column on the selected rows, or on every row that the filter and the search show, to a value, NULL or a SQL expression on the row (`upper(name)`, `price * 1.1`, `trim(email)`). A preview shows the row count and the first old and new values. The edit is one staged change with Undo, and Save writes it with a backup copy first. A CHECK, NOT NULL, UNIQUE or foreign key error refuses the whole edit. One staged edit is one use. |
| Export as a SQL script (Pro) | The whole database or one table as one SQL script: the schema and every row, in one transaction, in the order of the sqlite3 shell's `.dump`. It loads into an empty SQLite database again and gives the same rows (exact REAL values, blobs, generated columns, AUTOINCREMENT counters, indexes, triggers and views). Or the rows of the open table (the selected rows, or every row that the filter and the search show) as INSERT, upsert (`INSERT ... ON CONFLICT DO UPDATE`), UPDATE or DELETE statements by primary key (or rowid). The script opens in a new SQL tab, or goes to a .sql file that you name. A file that is there already gets a backup copy first. One script is one use. |
| Follow foreign keys (Pro) | From a cell in a key column (marked FK in the header), open the row it points to. From any row, list the rows in other tables that point to it, with counts, and open them. Keys match exactly (text, 64-bit integers, several columns). Back returns to the row you came from, and "Show all rows" drops the key filter; both are free. One jump is one use. |

Pay once. Key works offline, no account. 14-day refund. Seller: Zovo.

The setting `sqliteTableViewer.showProFeatures` set to `false` hides the button and the Pro commands. Compare, ER Diagram, Export, the SQL script and Follow foreign keys only read the database. A .sql run and a batch edit change data only after you turn on editing, and nothing reaches the file before Save. The SQL tab in the viewer stays free and works as before.

## Large files

The whole database is loaded into memory. Files up to 512 MB open (setting `sqliteTableViewer.maxFileSizeMB`), and rows are fetched one page at a time, so a table with millions of rows scrolls as fast as a small one. Editing is limited to 256 MB (setting `sqliteTableViewer.editMaxFileSizeMB`), because Save needs a second copy in memory. A larger file stays open read-only and says so. In the real VS Code test a 301 MB database with 1,000,000 rows opened in under 2 seconds and scrolled to its last row.

## Reading

Pick a table or view on the left. Click a column header to sort, type under a header to filter (`>10`, `5..9`, `=word`, `!word`, `empty`), or search every column at once. Filter values are bound parameters, never pasted into the SQL text.

When a database is in WAL mode, new transactions sit in `name.db-wal` until a checkpoint. This viewer reads the committed transactions from the `-wal` file, the way SQLite does, and a blue line says how many came from it. It checks the database and its `-wal` once a second and reloads with the same table, sort, filters and scroll position (the Live button turns this off). While editing is on, it does not reload. It shows a notice instead.

The Schema tab shows columns, keys, foreign keys and the CREATE statements. The SQL tab runs one statement at a time with a history of the last 20. The cell panel shows JSON as a tree, images as pictures and float32 BLOBs as vectors. Copy as puts the selection on the clipboard as CSV, TSV, JSON or INSERT statements. Export saves every row in view as CSV, JSON or SQL INSERT statements.

<a href="https://raw.githubusercontent.com/theluckystrike/sqlite-table-viewer/main/images/edit-light.png"><img src="https://raw.githubusercontent.com/theluckystrike/sqlite-table-viewer/main/images/edit-light.png" alt="The same editing view in the Light Modern theme, with the staged UPDATE statements above the Track table." width="100%"></a>

## Settings

| Setting | Default | What it does |
|---|---|---|
| `sqliteTableViewer.maxFileSizeMB` | `512` | Larger files show a message instead of loading |
| `sqliteTableViewer.editMaxFileSizeMB` | `256` | Larger files open read-only; Enable editing says why |
| `sqliteTableViewer.backupLocation` | `nextToFile` | `nextToFile` or `homeFolder` (`~/.zovo-sqlite-backups`) |
| `sqliteTableViewer.enforceForeignKeys` | `true` | While editing, `PRAGMA foreign_keys = ON`, and Save checks every foreign key |
| `sqliteTableViewer.sqlFileCodeLens` | `true` | In .sql files, "Pick a SQLite database to run this file on" at the top and "Run on <database>" above each statement (Pro tool). `false` hides them; the commands still work |
| `sqliteTableViewer.copyMaxRows` | `100000` | Most rows copied to the clipboard at once |
| `sqliteTableViewer.exportMaxRows` | `1000000` | Most rows written to one export |
| `sqliteTableViewer.autoReload` | `true` | Reload when the database or its `-wal` file changes (not while editing) |
| `sqliteTableViewer.askForRating` | `true` | Ask for a rating at most twice, never after an error |
| `sqliteTableViewer.showProFeatures` | `true` | Show the Zovo Pro tools and license commands; `false` hides them unless Pro is unlocked |
| `sqliteTableViewer.compareMaxStatements` | `1000000` | Compare: the sync script stops (and rolls back) after this many statements |

## Limits

- Editing works for files on this computer. Files on remote or virtual file systems open read-only.
- If you close the tab with unsaved changes, they are dropped and the file stays as it was. A notice says so.
- Encrypted databases (SQLCipher, SEE) cannot be opened. They get a clear message, and so do damaged files and files that are not SQLite.
- The `-shm` file is not read. It only speeds up the app that owns the database.

## Privacy

No network requests and no telemetry. The only exception is a click you make on a Zovo Pro buy or activate button: GitHub Sponsors asks VS Code for your GitHub sign-in and sends one request to GitHub, and the buy buttons open a page in your browser. The database is read and edited in a worker thread on your computer. Two local tools may run: `lsof` (macOS and Linux) to see whether another program has the file open before editing and saving, and `sqlite3` only when you click "Checkpoint and reload". The webview runs under a strict Content Security Policy with no remote scripts, and every value from the file is written as plain text, never as HTML.

## Development

```sh
npm install
npm test          # builds with esbuild, then node --test, incl. a 1,000,000-row CSV import and save
npm run package   # writes dist/sqlite-table-viewer-<version>.vsix
```

## Support Zovo

Zovo Pro: USD 19 once, every Zovo viewer. [Get Zovo Pro on GitHub Sponsors](https://github.com/sponsors/theluckystrike/sponsorships?tier_id=679878) to turn on the Pro tools in this extension and in the other Zovo extensions you use. The free features stay free.

Zovo extensions have no ads and no tracking. They are made by [theluckystrike](https://github.com/theluckystrike) on GitHub. You can also support the work with no Pro:

- [Sponsor on GitHub](https://github.com/sponsors/theluckystrike)
- [PayPal](https://www.paypal.com/paypalme/najzzz)
- [Follow theluckystrike on GitHub](https://github.com/theluckystrike)

### Need your format supported?

Open a [format request](https://github.com/theluckystrike/sqlite-table-viewer/issues/new?template=format-request.yml) with a sample file, and I reply there whether it can be done.

## More tools by Zovo

- [XLSX Viewer, Excel Viewer, CSV Viewer & Parquet Viewer (XLS, CSV Preview)](https://marketplace.visualstudio.com/items?itemName=zovo.table-viewer-vscode) opens CSV, TSV, Excel and Parquet files as a sortable, filterable table.
- [Postgres & MySQL Query Client - SQL Database Tool (SQLite, CSV Export)](https://marketplace.visualstudio.com/items?itemName=zovo.zovo-sql-client) runs Postgres and MySQL queries, edits rows and exports CSV.
- [MongoDB Client & MongoDB GUI: Query, Edit Documents, Aggregation & Indexes](https://marketplace.visualstudio.com/items?itemName=zovo.zovo-mongodb-client) queries and edits MongoDB documents in a grid or as JSON.
- [Oracle SQL & SQL Server Query Client (MSSQL, T-SQL, PLSQL, Oracle Database Tool)](https://marketplace.visualstudio.com/items?itemName=zovo.zovo-oracle-sqlserver-client) runs Oracle SQL and T-SQL and browses tables.
- [Large JSON Viewer, JSON Browser & JSON Tree](https://marketplace.visualstudio.com/items?itemName=zovo.zovo-json-tree-viewer) shows large JSON files as a searchable tree, copies JSONPath and turns arrays of objects into a table.

See the [extension page on zovo.one](https://vscode.zovo.one/extensions/sqlite-table-viewer/) or [all Zovo extensions on the Marketplace](https://marketplace.visualstudio.com/publishers/zovo).

### More Zovo viewers on Open VSX

- [Table Viewer (XLSX, CSV & Parquet)](https://open-vsx.org/extension/zovo/table-viewer-vscode): open Excel, CSV, TSV and Parquet files as sortable tables.
- [DOCX Viewer & Word Viewer](https://open-vsx.org/extension/zovo/docx-viewer-vscode): open .docx, .odt and .doc files in dark mode with search, outline and redline compare.
- [JSON Tree Viewer](https://open-vsx.org/extension/zovo/zovo-json-tree-viewer): browse large JSON files as a searchable tree, copy JSONPath and view arrays as tables.

Browse all Zovo extensions for Cursor, Windsurf and VSCodium at [vscode.zovo.one/open-vsx](https://vscode.zovo.one/open-vsx/).

## License

MIT. sql.js is MIT and SQLite is public domain. See [THIRD-PARTY-NOTICES.txt](https://github.com/theluckystrike/sqlite-table-viewer/blob/HEAD/THIRD-PARTY-NOTICES.txt).
