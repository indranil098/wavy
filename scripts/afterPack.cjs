// electron-builder rewrites dependency package.json files inside the app
// (both app.asar and app.asar.unpacked) down to a minimal manifest, dropping
// fields such as `bugs`, `keywords` and `scripts`.
//
// youtubei.js reads its own manifest at runtime: the parser's error reporter
// dereferences `bugs.url`. With the field stripped, every unknown YouTube
// shelf escalated from a logged warning into a fatal
// "Cannot read properties of undefined (reading 'url')" — which surfaced as a
// blank home feed with "The home feed failed to load". Restore what the
// library reads, after packing, so the shipped tree matches the installed one.
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const MANIFEST = join('node_modules', 'youtubei.js', 'dist', 'package.json');
const ISSUES = 'https://github.com/LuanRT/YouTube.js/issues';

module.exports = async function afterPack(context) {
  const file = join(context.appOutDir, 'resources', 'app.asar.unpacked', MANIFEST);
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    // not fatal: the feed degrades, the app still runs
    console.warn(`[afterPack] youtubei.js manifest unavailable: ${err.message}`);
    return;
  }
  if (pkg.bugs && pkg.bugs.url) return;
  pkg.bugs = { url: ISSUES };
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  console.log('[afterPack] restored youtubei.js manifest (bugs.url)');
};
