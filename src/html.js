'use strict';
// Builds the webview HTML. Kept free of the vscode module so tests can check the CSP.

const crypto = require('crypto');
const { footerHtml, FOOTER_CSS } = require('./support');
const reach1Host = require('./reach1Host');

/** CSP nonce from a cryptographic source: 32 base64url characters (192 bits). */
function nonce() {
  return crypto.randomBytes(24).toString('base64url');
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * @param {{cspSource:string, scriptUri:string, styleUri:string, title:string, nonce?:string, showSupportLinks?:boolean}} p
 * showSupportLinks false hides the small Sponsor and More free viewers footer (setting sqliteTableViewer.showSupportLinks).
 * The webview script moves the footer into the status line at the bottom.
 */
function buildHtml(p) {
  const n = p.nonce || nonce();
  const footer = footerHtml('sqliteTableViewer', p.showSupportLinks !== false, '');
  const csp = [
    "default-src 'none'",
    footer || p.reach1 ? `style-src ${p.cspSource} 'nonce-${n}'` : `style-src ${p.cspSource}`,
    `script-src 'nonce-${n}'`,
    `img-src ${p.cspSource} data:`,
    `font-src ${p.cspSource}`,
  ].join('; ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${escapeAttr(p.styleUri)}">
${footer ? `<style nonce="${n}">${FOOTER_CSS}</style>` : ''}
${p.reach1 ? reach1Host.style(n) : ''}
<title>${escapeAttr(p.title)}</title>
</head>
<body>
${p.reach1 || ''}
<div id="app" data-title="${escapeAttr(p.title)}"></div>
${footer}
<script nonce="${n}" src="${escapeAttr(p.scriptUri)}"></script>
${p.reach1 ? reach1Host.script(n) : ''}
</body>
</html>`;
}

module.exports = { buildHtml, escapeAttr, nonce };
