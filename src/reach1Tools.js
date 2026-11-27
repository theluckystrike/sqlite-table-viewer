'use strict';
// REACH1 (wave18 REACHA): the Pro tools in the viewer's "Pro tools" row and in the Explorer right-click menu.
// id = the tool id of the free tries (src/pro.js FEATURES). ctx = the command run from the Explorer with the database,
// view = the command run from the row on the open database. The three entries take the place of the older
// "Pro Tools: ..." Explorer entry (same when clause), one per tool.
const PREFIX = 'sqliteTableViewer';
const DB_WHEN = 'resourceExtname =~ /^\\.(db|sqlite|sqlite3|db3|s3db|sl3|vscdb|gpkg)$/i && sqliteTableViewer.proVisible';
const TOOLS = [
  { id: 'compare', title: 'Compare SQLite Databases', detail: 'Diffs schema and rows against another SQLite file into a Markdown report and SQL sync script.', ctx: 'sqliteTableViewer.compareDatabases', view: 'sqliteTableViewer.compareDatabases', menu: { replace: 'sqliteTableViewer.proTools' } },
  { id: 'erd', title: 'ER Diagram of the Database', detail: 'Exports an SVG and Mermaid ER diagram plus a Markdown schema document for every table.', ctx: 'sqliteTableViewer.erDiagram', view: 'sqliteTableViewer.erDiagram', menu: { when: DB_WHEN, group: 'navigation@24' } },
  { id: 'exportAll', title: 'Export All Tables to Excel or CSV', detail: 'Exports every table to one Excel workbook or one CSV file per table.', ctx: 'sqliteTableViewer.exportAllTables', view: 'sqliteTableViewer.exportAllTables', menu: { when: DB_WHEN, group: 'navigation@25' } },
  // PROVAL3 (0.4.9): from the row or the Explorer, pick a .sql file and run it on this database.
  { id: 'sqlFiles', title: 'Run .sql Files on the Database', detail: 'Runs statements from a .sql file with parameters and shows the result rows in the grid.', ctx: 'sqliteTableViewer.runSqlFileOnDatabase', view: 'sqliteTableViewer.runSqlFileOnDatabase', menu: { when: DB_WHEN, group: 'navigation@26' } },
  // PROVAL3: needs a selected cell in the open viewer, so it is in the row (and the Pro pick), not the Explorer.
  { id: 'fkNav', title: 'Follow Foreign Keys', detail: 'Jumps to a foreign-key parent row or lists child rows in other tables that point here.', view: 'sqliteTableViewer.followForeignKeys', menu: false },
  // PRO7B (0.4.16): works on the open table (its selected rows or the rows in view), so it is in the row, not the Explorer.
  { id: 'batchEdit', title: 'Batch Edit a Column', detail: 'Sets one column on selected or filtered rows to a value, NULL or SQL expression, with Undo.', view: 'sqliteTableViewer.batchEdit', menu: false },
  // PRO8 (0.4.17): the whole database from the Explorer, or the open table and its rows from the row.
  { id: 'sqlScript', title: 'Export as a SQL Script', detail: 'Exports the database, a table or filtered rows as schema, INSERT, upsert, UPDATE or DELETE SQL.', ctx: 'sqliteTableViewer.sqlScript', view: 'sqliteTableViewer.sqlScript', menu: { when: DB_WHEN, group: 'navigation@28' } },
];
module.exports = { PREFIX, TOOLS };
