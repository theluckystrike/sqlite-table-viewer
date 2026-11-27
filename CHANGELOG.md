# Changelog

## 0.4.21 (2026-11-27)

- Changed: each Pro tool in the in-editor Zovo Pro tools picker now shows a short summary of what it exports, edits or compares before you run it.
- Added: Open VSX links for related Zovo viewers and the Open VSX catalog in the README.
- No price change. Free features stay free. Nothing shows when a file opens.

## 0.4.20 (2026-11-26)

- Open VSX host telemetry (`hostOf` 4-segment `client_reference_id`), dynamic host `appName`, and in-editor Not Now dismissal (license module `2026-11-21.reach2`).
- Added `vscode.zovo.one` extension page link in README.
- Removed legacy Sponsors tier copy from `src/license/sponsors.js`; no price change.

## 0.4.19 (2026-11-24)

- Changed: the Zovo Pro checkout tag now names the editor host (for example VS Code, Cursor, Windsurf or VSCodium) and shows the current editor name in prompts.
- Changed: choosing "Not now (tell us why)" in the Zovo Pro window now closes the window in the editor without opening a browser tab.
- Added: a link to the extension page on zovo.one in the README.
- No price change. Free features stay free. Nothing shows when a file opens.

## 0.4.18 (2026-11-21)

- Each Zovo Pro tool is now where you work. It is in the Pro tools row and in the Command Palette as "<tool> (Pro, 1 free try)". Database tools are also in the Explorer right-click menu ("Zovo Pro: <tool>"). Batch Edit a Column and Export as a SQL Script are also in the right-click menu of a cell, next to a free Copy.
- After a free action, the Pro tools row shows one line for a related tool. Examples: after a copy of rows, "Also: Export as a SQL Script (1 free try)"; after Save, "Also: Compare SQLite Databases (1 free try)". The first click runs the free try. A later click opens the Zovo Pro window.
- "Run SQL Statement on a SQLite Database" shows in the Command Palette only while a .sql file is open. It stays in the editor's right-click menu and above each statement.
- The Zovo Pro window and this README say: "Pay once. Key works offline, no account. 14-day refund." The seller is Zovo.
- The rating question shows one time at most, after 3 files opened on 2 different days, and never after the Zovo Pro window.

No price change. Free features stay free. Nothing shows when a file opens.

## 0.4.17 (2026-11-21)

### Export as a SQL script

- New Pro tool: Export as a SQL script. It writes the whole database, or one table, as one SQL script: the schema and every row. Run the script on an empty SQLite database to get the same tables and rows.
- It can also write the rows of the open table as statements: INSERT, upsert (`INSERT ... ON CONFLICT DO UPDATE`), UPDATE or DELETE by primary key. Pick the selected rows, or every row that the filter and the search show.
- The script opens in a new SQL tab. Nothing is written to a file until you save it. You can also save it as a .sql file. If the file is there already, a backup copy is made first. The database is only read.
- Start it from the DB tools list, the Pro tools row, "Table tools" while editing, a right-click on a database file in the Explorer, or the Command Palette. It has 1 free try. After that, a click on it opens the Zovo Pro window.

### Zovo Pro window

- Changed: the Zovo Pro links ("Get Zovo Pro" and "Zovo Pro, USD 19") now open the Zovo Pro window in VS Code. Before, they opened a web page. The window opens only when you click a link.
- Changed: in the Zovo Pro window, "Pay USD 19 by card" is now before "Pay with GitHub Sponsors". Until you start a trial, the 7-day trial button stays first. After you click "Pay USD 19 by card", the window no longer shows the GitHub Sponsors button. This stops a second payment for the same key.
- Fixed: a vscode:// license link with no valid key now shows one error message. Before, nothing happened.

The free "Copy as SQL INSERT", the free export of the rows in view, editing and Save stay free. No price change. Nothing shows when a file opens.

## 0.4.16 (2026-11-20)

- New Pro tool: Batch edit a column. It sets one column on many rows in one step. Pick the selected rows, or every row that the filter and the search show. Set a value, NULL or a SQL expression, for example `upper(name)` or `price * 1.1`.
- A preview shows the number of rows and the first old and new values before anything changes.
- The batch edit is one change in the pending list. Undo takes it back. Nothing is written to the file before you click Save. Save makes a backup copy first, as before.
- Start it from "Table tools" in the edit bar, the Pro tools row, the DB tools list or the Command Palette. It has 1 free try. After that, a click on it opens the Zovo Pro window.
- Fix: "Enable editing and run" in a .sql file run (Pro) now turns on editing and runs the statements. Before, it stopped and ran nothing.

Editing cells, Save, the SQL tab, find and replace and CSV import stay free. No price change. Nothing shows when a file opens.

## 0.4.15 (2026-11-19)

- New: a 7-day trial of all Pro tools. The Zovo Pro window opens only when you click a Pro tool after its free try. Its first button is now "Try all Pro tools for 7 days, free, no card". The trial starts only when you click that button. No card and no account are necessary.
- During the trial, every Pro tool works and uses no free try. A status bar item shows the days left while a SQLite Viewer tab is active. The trial ends on its own after 7 days. Then each Pro tool you did not use before has its free try again.
- The setting `zovo.sqlite.trial.enabled` removes the trial button when you set it to off.
- No price change. Free features stay free. Nothing shows when a file opens.

## 0.4.14 (2026-11-18)

- Pro panel: "Pay with GitHub Sponsors (USD 19 once)" is now the first button. "Pay USD 19 by card" is second. "See details" is third.
- No price change. Free features stay free. Nothing shows when a file opens. The Pro panel opens only after you click a Pro tool.

## 0.4.13 (2026-11-18)

- Each Pro tool in the Pro tools row now has a small "PRO" mark. After you use its free try, it also has a lock mark. The status bar Pro tools list and the "SQLite Editor Pro tools" list show the same marks.
- The Zovo Pro window after the free try has a new first button, "Pay USD 19 by card". It opens the USD 19 card page directly. "See details" opens the Zovo Pro page on license.zovo.one, as before.
- The Zovo Pro window now says "Free features stay free. USD 19 once funds the Pro tools." It also says how many files you opened with SQLite Editor. Only this computer keeps that count. Nothing is sent.
- No price change. Each Pro tool still has 1 free try. Nothing shows when a file opens. The Zovo Pro window opens only after you click a Pro tool.

## 0.4.12 (2026-11-17)

- README: a new "Teams and companies" section. Zovo Pro Team (USD 59 once, a team of 5) is the company licence. Commercial use is allowed, the key works offline, and you can ask for an invoice with your tax ID.
- No code change. Prices, the free try and the free features are unchanged. Nothing new shows on open.

## 0.4.11 (2026-11-17)

- Right after you use the free try of a Zovo Pro tool, the Pro tools row in the viewer shows one line: "You used your free try of <tool> on <file>. Zovo Pro keeps it on, USD 19 once. See Zovo Pro". It is a line in the row, not a popup. The row's close button hides it.
- The Zovo Pro window after the free try is shorter. It names the tool and the file of your free try, and its first button is "See Zovo Pro (USD 19 once)". That button opens the same Zovo Pro page on license.zovo.one as before.
- "Zovo Pro, USD 19" in the viewer footer opens that Zovo Pro page directly. The "Zovo Pro" tab still opens from the Command Palette.
- No price change. Free features stay free. Each Pro tool still has 1 free try. Nothing shows when a file opens.

## 0.4.10 (2026-11-15)

- "Get Zovo Pro" in the Pro tools row and in the status bar Pro tools list now opens the Zovo Pro buy page on license.zovo.one directly, the same page the Pro panel's "Pay by card" opens. The "Zovo Pro" tab still opens from the Command Palette. Nothing opens unless you click.
- Command Palette: "Get Zovo Pro (USD 19 once, all Zovo extensions)", without a count of extensions.
- No price change. Free features stay free; each Pro tool still has 1 free try.

## 0.4.9 (2026-11-15)

- New Pro tool: Run SQL from .sql files. Pick a SQLite database for a .sql file once (it is remembered for that file), then click "Run on <database>" above a statement or "Run file" at the top. The Command Palette and the editor's right-click menu also run the selection or the statement under the cursor. Parameters (`:name`, `@name`, `$name`, `?`, `?3`) are asked in an input box. The results show in the viewer's grid, with a bar to switch between the result sets of one run. Statements that change data run only after Enable editing, as staged changes. After a run, table and column names complete in that file.
- New Pro tool: Follow foreign keys. In a table, Parent row opens the row a key points to, and Rows that point here lists the rows in other tables that point to the selected row, with counts. Also on a right-click on a cell. Back returns to the row you came from, for free.
- Both have 1 free try, counted like the other Pro tools: a try counts when the run or the jump finished, and every later use asks again in any file or tab. Escape, Cancel or an error costs nothing. They are in the Pro tools row, the DB tools list, the status bar list and the Zovo Pro tab.
- The SQL tab, editing, Save and every other free feature are unchanged. Prices are unchanged. No popup, message or Pro window shows when a database or a .sql file opens. The setting `sqliteTableViewer.sqlFileCodeLens` hides the lines in .sql files.

## 0.4.8 (2026-11-15)

- Pro tools now have 1 free try each (before: 3). Each Pro tool still runs fully once on this computer. The next use opens the Zovo Pro window, and only after you click the tool.
- If you already used a Pro tool once or more, its next use opens that window. A key or Zovo Pro you already have keeps working.
- The Pro tools row, the status bar list, the Zovo Pro tab and the Pro window now count 1 free try ("1 free try", "0 of 1 free try used").
- The Pro tools row and the status bar list show the new count as soon as a Pro tool has used its free try.
- Prices and free features are unchanged. Nothing new shows on open.

## 0.4.7 (2026-11-14)

- After paying by card, "Open in VS Code" on the license page turns Zovo Pro on here in one click, with one message. VS Code asks first whether SQLite Editor may open the link. A link with a broken or wrong key changes nothing and shows one error. "Copy key" and "Enter a key" still work.
- The window of a Pro tool with no free tries left starts with one line on what Zovo Pro is (one key, every Zovo extension, for life, USD 19 once), shows how many free tries you used of each other Pro tool ("1 of 3 free tries used"), and ends with the name the card page shows (BeLikeNative, our payments account).
- Its "Pay by card (USD 19)" button now opens the Zovo Pro page on license.zovo.one at once. "Get Zovo Pro" elsewhere still opens the Zovo Pro tab first; its "Pay by card" button now sits right under the price.
- New button in that window only: "Not now (tell us why)". It opens a page where you can pick a reason in one click. Cancel still just closes the window.
- The Zovo Pro page opens in your VS Code display language when it has that language.

Prices and free features are unchanged. Nothing new shows on open.

## 0.4.6 (2026-11-13)

- "Get Zovo Pro" now opens a short "Zovo Pro" tab in VS Code first, before any web page. It lists the Pro tools of this extension with one line each and the free tries you have left, the price and the team price, how the key arrives, and who sells it. "Pay by card" and "Other ways (GitHub Sponsors, PayPal)" are on that tab. It opens only when you click Get Zovo Pro, never by itself.
- New command "Zovo Pro: Enter a key", for the key from the card page.

## 0.4.5 (2026-11-12)

- "Pro tools" in the status bar while a database is open in the viewer and its tab is the active one. A click opens a short list of the Pro tools with their free tries left ("3 free tries", "2 tries left"), then "Get Zovo Pro". Nothing opens by itself. The item is not there on other tabs, when Zovo Pro is on, when "Show Pro Features" is off, or after × on the Pro tools row. Right-click the status bar to hide it for good.
- The same list is in the "..." menu at the top right of the viewer, as "Zovo Pro Tools".
- The README opens with one line on what it does, a short recording of the extension in VS Code, what is free, and the Zovo Pro line (same price). The old opening text follows under "More about it".

## 0.4.4 (2026-11-12)

- A small "Pro tools" row under the toolbar: Compare SQLite Databases, ER Diagram of the Database and Export All Tables to Excel or CSV, each with its free tries left ("3 free tries", "2 tries left"), then "Get Zovo Pro". It sits above the table, never over it. Click × to hide it until VS Code restarts. It does not show when Zovo Pro is on or when "Show Pro Features" is off.
- Explorer right-click on a database: one entry per Pro tool, named "Zovo Pro: <tool>", in place of the "Pro Tools" entry.
- The README and the GitHub Sponsors reply name only the Zovo Pro prices (USD 19, team USD 59).
- A SQLite file with another extension that opens as text no longer shows a message. A quiet "Open in SQLite Editor" button shows in the status bar while that tab is active.

## 0.4.3 (2026-11-11)

- Zovo Pro links ("Zovo Pro, USD 19" and "Get Zovo Pro") now open one short list: Pay by card (USD 19, no account) first, then GitHub Sponsors, PayPal and Enter a key. Nothing about Pro shows when a file opens.
- The rating question waits for a better moment: the 2nd file that opens at least 30 minutes after the first, and never in a window's first 2 minutes. At most 2 asks in all; `sqliteTableViewer.askForRating` turns it off.
- README: the first screen shows what the extension does, a screenshot, and what Zovo Pro adds.

## 0.4.1 (2026-11-10)

### Links to other Zovo extensions

- "More free viewers" now starts with the Zovo extensions most related to this one. Picking one opens its Marketplace page, where you choose to install it.
- The README has a "Support Zovo" section with GitHub Sponsors and the developer's GitHub profile, and "More tools by Zovo" lists related extensions.
- The walkthrough ends with a step that links free Zovo extensions for the files that often come with this one. A link opens the extension page; nothing installs on its own.
- The footer reads "Rate · More free viewers · Zovo Pro, USD 19 · PayPal · Hide". "Zovo Pro, USD 19" and the Marketplace Sponsor button open the Zovo Pro tier; "PayPal" opens the PayPal steps with the amount.

### Zovo Pro

- Zovo Pro buy path: the Pro message names the other Pro tools in SQLite Editor and the number of Zovo extensions Pro covers, with 4 buttons: Get Zovo Pro (USD 19), Pay with PayPal, I already paid, Cancel. "I already paid" turns Pro on with GitHub Sponsors or a license key.
- Turn Zovo Pro on once per computer: the other Zovo extensions you have pick it up from `~/.zovo/pro.json`, with no second sign-in or paste. After you activate Pro, you get one offer to turn it on in your other Zovo tools; "Not now" is final.
- "Support the developer" lists Zovo Pro first. Every Pro link opens the USD 19 Zovo Pro tier on GitHub Sponsors, not the general Sponsors page.
- The 5 Zovo Pro commands share one "Zovo Pro" group in the Command Palette, with the same names in every Zovo extension.
- The Pro tools have names that start with the tool and end in "(Pro)" (for example "Compare SQLite Databases (Pro)"), so typing "Pro" in the Command Palette finds them.

Nothing that was free changed. No popup on open.

## 0.4.0 (2026-11-10)

0.3.0 was never published on its own. 0.4.0 has everything listed under 0.3.0 below: editing, safe Save, CSV import and SQL export.

### Zovo Pro

- Optional Zovo Pro (USD 19 once, all Zovo extensions) with three new tools, each with 3 free tries on every computer. A try counts only when the tool wrote its files.
  - Compare with another database: schema and rows, matched by primary key or rowid. Writes a Markdown report and a SQL script that makes the second database match the first. The script is opened, never run.
  - ER diagram and schema document: SVG and Mermaid diagram of the tables and foreign keys, and a Markdown document of every table.
  - Export all tables: one Excel workbook with a sheet per table, or one CSV file per table.
- A "DB tools" button with a small PRO badge in the editor toolbar, and the same tools in the Command Palette and the Explorer menu of a database file. Nothing about Pro shows when a database opens. The setting `sqliteTableViewer.showProFeatures` (default `true`) hides them. New setting `sqliteTableViewer.compareMaxStatements` (1,000,000).

### Rating and related extensions

- In Cursor, Windsurf, VSCodium and other editors that install from Open VSX, "Rate" opens the Open VSX review page. VS Code still opens the Marketplace page. The rating question also comes to people who keep one window open for days.
- "More free viewers" now starts with the Zovo extensions most related to this one. The README lists them under "More tools by Zovo".

Everything that is free stays free, including the table tools (add, rename and drop columns, rename a table, find and replace) and the CSV column transforms.

## 0.3.0 (2026-11-09, not published, shipped in 0.4.0)

### Editing

- A database still opens read-only. Click "Enable editing" to change it. Before that it tells you when another program has the file open, when the `-wal` file holds transactions that are not in the main file yet, or when a `-journal` shows a write in progress.
- Change cells in place (double-click, Enter, F2 or just type). Values are stored by the column type: INTEGER, REAL, TEXT, NULL, or a BLOB from hex or from a file. Delete sets a cell to NULL.
- Insert, duplicate and delete rows. INSERT, UPDATE, DELETE, CREATE and ALTER run in the SQL box.
- Every change waits in a pending list that shows the SQL, with Undo and Discard. A CHECK, NOT NULL, UNIQUE or foreign key error refuses only that change.
- Table tools: add, rename and drop columns, rename a table, and find and replace in a column. All staged with Undo.

### Save

- Save (Ctrl+S or Cmd+S) checks foreign keys and `quick_check`, makes a backup copy (`name.db.YYYYMMDD-HHMMSS.bak` next to the file, or in `~/.zovo-sqlite-backups`), writes the new file to a temp file, flushes it to disk and swaps it in with a rename. A file that changed on disk since you opened it is never overwritten, and your changes stay.
- "Checkpoint and reload" for a database whose `-wal` file has transactions in it (runs `PRAGMA wal_checkpoint(TRUNCATE)` with the sqlite3 tool).
- New settings: `sqliteTableViewer.editMaxFileSizeMB` (256), `sqliteTableViewer.backupLocation`, `sqliteTableViewer.enforceForeignKeys`. Larger files still open read-only.

### Import and export

- CSV and TSV import into a new or an existing table: preview of the first 200 rows, delimiter, encoding (UTF-8, Windows-1252, UTF-16), header row, column names, types and mapping. The file is read in 1 MB pieces with a progress bar and Cancel. 1,000,000 rows import and save in about 3 seconds in the tests.
- "Import CSV into a new SQLite database" on any `.csv` file in the Explorer.
- Export to SQL INSERT statements, next to CSV and JSON.

### Viewer and listing

- Grid rows of a table are now always in row key order when no sort is set, so a row number points at the same row for every query.
- Support links: PayPal next to GitHub Sponsors. "More free viewers" lists the XLSX viewer and the Spreadsheet Editor first.
- The Marketplace name is now "SQLite Editor & Viewer, SQLite3 Database Browser (Edit Cells, CSV Import)". The extension ID, settings and commands stay the same.

## 0.2.3 (2026-11-08)

- The Marketplace name is now "SQLite Viewer & SQLite3 DB File Browser, Database Explorer" (was "SQLite DB Viewer & SQLite Viewer, Database Viewer (Read-Only)"), so more searches find it. The extension ID, settings and commands stay the same.
- The short description now starts with what the name does not say: free and read-only, with no paywall, ads or sign-in.
- A brighter icon with the file type on it, easier to spot in the Extensions view. No change to how files open or look.

## 0.2.2 (2026-11-08)

- The Marketplace name is now "SQLite DB Viewer & SQLite Viewer, Database Viewer (Read-Only)", so a search for SQLite DB finds it. The extension ID, settings and commands stay the same.
- The README and the Marketplace description now start with what was already true: it is free, with no paywall, no ads, no license banner and no sign-in.
- A 0-byte file now says that the file is empty, instead of "This database has no tables or views".
- A view that returns rows without end (a `WITH RECURSIVE` view with no stop) no longer leaves the table list blank. View counts in the list stop at 1,000,000 (the "count" button shows instead), and paging over a view or a SQL query stops at 10,000,000 rows.
- The rating question now comes after 3 databases that opened without an error on 2 different days, and never after an error. "Later" asks one more time after 7 days, "No thanks" ends it, and it never asks more than 2 times. `sqliteTableViewer.askForRating: false` turns it off.

## 0.2.1 (2026-11-08)

- The "More free viewers" list and the README now use the current Marketplace names and include the newest Zovo extensions: ZIP, GCode, EPUB, HAR, font and audio viewers.

## 0.2.0 (2026-11-07)

- Rows that are still in the `-wal` file now show. An app with the database open in WAL mode (Django, Rails, Prisma, Electron apps, browsers) keeps new rows in `name.db-wal` until a checkpoint. The viewer reads the committed transactions from that file into its in-memory copy, the way SQLite does, and a blue line says how many it added. A half-written transaction at the end is skipped. Neither file is written.
- Live reload. When the database or its `-wal` file changes on disk, the view reloads by itself and keeps the table, sort, filters, scroll position and open cell. The "Live" button turns this off (setting `sqliteTableViewer.autoReload`), and then a notice with a Reload button shows instead. "Reload" in the toolbar reads the file again at any time.
- If a reload fails because the file is in the middle of a write, the old view stays on screen and the viewer tries once more.

## 0.1.6 (2026-11-07)

- "More free viewers" now starts with the Zovo extensions most related to this one. Picking one opens its Marketplace page, where you choose to install it.
- The README has a "Support Zovo" section with GitHub Sponsors and the developer's GitHub profile, and "More tools by Zovo" lists related extensions.

## 0.1.5 (2026-11-07)

- The footer under the viewer has a "Rate" link next to Sponsor and More free viewers. It opens the review page of this extension on the Marketplace. Nothing pops up and nothing asks you for a rating. "Hide" still hides the whole line.
- The Marketplace description now starts with the file types and the viewer name people search for.
- Marketplace search keywords updated.

## 0.1.4 (2026-11-07)

- The "More free viewers" list and the README list now show the 15 Zovo extensions on the Marketplace under their current names, and 12 that are coming soon.
- Extensions for related files now come first, starting with CSV Viewer, Excel Viewer & Parquet Viewer and Large JSON Viewer & JSON Tree.

## 0.1.3 (2026-11-07)

- The Marketplace name is now "SQLite Viewer & DB Viewer (Read-Only)", so a search for SQLite viewer or DB viewer finds it. The extension ID, settings and commands stay the same.

## 0.1.2 (2026-11-06)

- The status line at the bottom of the viewer ends with two small links, "Sponsor" (GitHub Sponsors) and "More free viewers". The new setting `sqliteTableViewer.showSupportLinks` (default `true`) hides them, and so does the "Hide" link next to them. There is no popup, and nothing is sent anywhere.
- New commands "SQLite Table Viewer: Support the developer" and "SQLite Table Viewer: More free viewers". The second one lists the other Zovo extensions and installs only the one you pick. Ones that are not on the Marketplace yet open their GitHub page.
- The listing gets a Sponsor button. The README has a short Support section and lists all Zovo extensions.

## 0.1.1 (2026-11-06)

- SQLite Table Viewer asks one time for a Marketplace rating. It counts each database that opens in the viewer. After 5 of them, and no sooner than 2 days after the first, it shows a small message with "Rate it", "Later" and "Don't ask again". "Later" waits for 20 more, at most two more times. It never shows in your first session, more than once per session, when the window is not focused, or in a remote or untrusted workspace.
- New setting `sqliteTableViewer.askForRating` (default `true`) turns it off. Nothing is sent anywhere; "Rate it" only opens the review page in your browser.
- The hex view of a BLOB cell no longer runs past the side panel. It fits the panel width and scrolls inside it.

## 0.1.0 (2026-11-06)

First release.

- Read-only custom editor for .db, .sqlite, .sqlite3, .db3, .s3db, .sl3, .vscdb and .gpkg files, plus a header check for other names.
- Tables, views, indexes and triggers with row counts. Paged grid with sort, column filters and search, all with bound parameters.
- Schema tab, a read-only SQL box with a 20-query history, and a cell viewer for JSON, images, float32 vectors and hex.
- Copy as CSV, JSON or INSERT. Export to CSV or JSON.
- Warnings for -wal files, a 512 MB limit, and clear errors for encrypted, damaged and non-SQLite files.
