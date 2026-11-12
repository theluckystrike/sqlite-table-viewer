'use strict';
// REACH1 (wave18 REACHA): the Pro tools in the viewer's "Pro tools" row and in the Explorer right-click menu.
// id = the tool id of the free tries (src/pro.js FEATURES). ctx = the command run from the Explorer with the database,
// view = the command run from the row on the open database. The three entries take the place of the older
// "Pro Tools: ..." Explorer entry (same when clause), one per tool.
const PREFIX = 'sqliteTableViewer';
const DB_WHEN = 'resourceExtname =~ /^\\.(db|sqlite|sqlite3|db3|s3db|sl3|vscdb|gpkg)$/i && sqliteTableViewer.proVisible';
const TOOLS = [
  { id: 'compare', title: 'Compare SQLite Databases', ctx: 'sqliteTableViewer.compareDatabases', view: 'sqliteTableViewer.compareDatabases', menu: { replace: 'sqliteTableViewer.proTools' } },
  { id: 'erd', title: 'ER Diagram of the Database', ctx: 'sqliteTableViewer.erDiagram', view: 'sqliteTableViewer.erDiagram', menu: { when: DB_WHEN, group: 'navigation@24' } },
  { id: 'exportAll', title: 'Export All Tables to Excel or CSV', ctx: 'sqliteTableViewer.exportAllTables', view: 'sqliteTableViewer.exportAllTables', menu: { when: DB_WHEN, group: 'navigation@25' } },
];
module.exports = { PREFIX, TOOLS };
