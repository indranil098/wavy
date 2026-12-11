#!/usr/bin/env node
// wavy-tui — Wavy Terminal. YouTube Music in your terminal, beautifully cached.
//
//   node terminal/wavy-tui.mjs                live TUI (search / play / queue / lyrics)
//   node terminal/wavy-tui.mjs play "daft punk"   TUI, autoplay first hit (headless if no TTY)
//   node terminal/wavy-tui.mjs search "query"  [--json]
//   node terminal/wavy-tui.mjs cache status    storage transparency printout
//   node terminal/wavy-tui.mjs cache clear
//   node terminal/wavy-tui.mjs update [--check] [--force]   auto-updater (also automatic at boot)
//   node terminal/wavy-tui.mjs setup [--yes]   find/install mpv + yt-dlp
//   npm run terminal                           same as bare TUI

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Cache } from './cache.mjs';
import { findBin, binVersion, search as searchFn, resolve as resolveFn, download as downloadFn } from './resolver.mjs';
import { Mpv } from './mpv.mjs';
import { VizTap } from './viz.mjs';
import { loadArt } from './art.mjs';
import { fetchLyrics } from './lyrics.mjs';
import { App, parseKeys, makeDemoState, renderFrame } from './app.mjs';
import { maybeAutoUpdate, localVersion } from './updater.mjs';
import { fmtBytes, RESET, BOLD, rgb } from './term.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const flagVal = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

const HELP = `
Wavy Terminal ${localVersion()} — YouTube Music in your terminal

  (no args)               open the TUI
  play <query>            open the TUI playing the first hit (headless if not a TTY)
  search <query>          list results        [--json] [--limit N]
  cache status            show storage used for free
  cache clear             wipe the audio cache
  update                  check + apply updates now  [--check] [--force]
  setup [--yes]           locate/install mpv + yt-dlp
  --demo-frame            print one demo frame (snapshots/tests)
  --no-update             skip the boot auto-update check
  --reduce-motion         disable marquee/shimmer/reveal animations

Keys inside the TUI:  / search · Enter play · space pause · n/p next/prev ·
  ←/→ seek · +/- volume · s shuffle · r repeat · 1/2/3 tabs · d pin ·
  Tab tabs · ? help · q quit

Storage & RAM are always visible in the RESOURCES panel (bottom-left).
Cache lives in ${'~/.wavy-terminal'} and survives condition of the repo folder.
Auto-update is on by default (yt-dlp daily, app every 6h). WAVY_TUI_NO_UPDATE=1 opts out.
`;

/* ---------------- memory transparency ---------------- */

class MemPoller {
  constructor(mpvPidRef) {
    this.mpvPidRef = mpvPidRef; // () => pid|null
    this.mpvMB = null;
    this._last = 0;
    this._timer = null;
  }
  start() { this._poll(); this._timer = setInterval(() => this._poll(), 3000); this._timer.unref?.(); }
  stop() { clearInterval(this._timer); }
  _poll() {
    const pid = this.mpvPidRef();
    if (!pid) { this.mpvMB = null; return; }
    if (process.platform === 'win32') {
      const r = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).WorkingSet64`], { encoding: 'utf8', timeout: 8000, windowsHide: true });
      const n = Number((r.stdout || '').trim());
      this.mpvMB = Number.isFinite(n) && n > 0 ? Math.round(n / 1048576) : null;
    } else {
      const r = spawnSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 });
      const n = Number((r.stdout || '').trim());
      this.mpvMB = Number.isFinite(n) && n > 0 ? Math.round(n / 1024) : null;
    }
  }
  getMem() {
    return {
      selfMB: Math.round(process.memoryUsage().rss / 1048576),
      mpvMB: this.mpvMB
    };
  }
}

/* ---------------- setup / missing bins ---------------- */

function missingBins() {
  const missing = [];
  if (!findBin('mpv')) missing.push('mpv');
  if (!findBin('yt-dlp')) missing.push('yt-dlp');
  return missing;
}

function printSetupHelp() {
  const accent = rgb([94, 234, 212]);
  console.log(`\n${accent}${BOLD}Wavy Terminal needs mpv + yt-dlp${RESET}`);
  console.log('  mpv      plays the audio (gapless, one idle daemon for the whole session)');
  console.log('  yt-dlp   finds the real YouTube Music audio streams');
  console.log('  ffmpeg   optional: real spectrum + ASCII artwork (winget install ffmpeg)');
  if (process.platform === 'win32') {
    console.log('\nWindows (either works):');
    console.log('  winget install -e --id shinchiro.mpv --accept-package-agreements --accept-source-agreements');
    console.log('  winget install -e --id yt-dlp.yt-dlp --accept-package-agreements --accept-source-agreements');
    console.log('  # or scoop install mpv yt-dlp');
  } else {
    console.log('\n  brew install mpv yt-dlp ffmpeg   # macOS');
    console.log('  sudo apt install mpv yt-dlp ffmpeg  # Debian/Ubuntu');
  }
  console.log('\nThen run again. Or:  node terminal/wavy-tui.mjs setup --yes   (Windows, via winget)\n');
}

async function cmdSetup() {
  const missing = missingBins();
  const ffmpeg = findBin('ffmpeg');
  console.log(`mpv:    ${findBin('mpv') || 'MISSING'} ${binVersion(findBin('mpv')) || ''}`);
  console.log(`yt-dlp: ${findBin('yt-dlp') || 'MISSING'} ${binVersion(findBin('yt-dlp')) || ''}`);
  console.log(`ffmpeg: ${ffmpeg || 'missing (optional — spectrum/art will be synthesized)'} ${binVersion(ffmpeg) || ''}`);
  if (!missing.length) { console.log('\n✓ all set.'); return 0; }
  printSetupHelp();
  if (flag('--yes') && process.platform === 'win32') {
    console.log('Installing via winget…');
    if (missing.includes('yt-dlp')) spawnSync('winget', ['install', '-e', '--id', 'yt-dlp.yt-dlp', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { stdio: 'inherit' });
    if (missing.includes('mpv')) spawnSync('winget', ['install', '-e', '--id', 'shinchiro.mpv', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { stdio: 'inherit' });
    console.log('Done — re-run setup to verify (may need a new terminal for PATH).');
  }
  return missing.length ? 1 : 0;
}

/* ---------------- headless modes ---------------- */

async function cmdSearch() {
  const q = args.slice(1).filter((a) => !a.startsWith('--') && a !== flagVal('--limit')).join(' ');
  const limit = Number(flagVal('--limit') || 15);
  const ytdlp = findBin('yt-dlp');
  if (!ytdlp) { printSetupHelp(); return 1; }
  const cache = new Cache();
  const results = await searchFn(ytdlp, q, limit, cache);
  if (flag('--json')) console.log(JSON.stringify(results, null, 1));
  else results.forEach((r, i) => console.log(`${String(i + 1).padStart(2)}. ${r.title} — ${r.artist}  [${r.duration}s]  ${r.id}`));
  cache.flush();
  return 0;
}

async function cmdPlayHeadless(query) {
  const ytdlp = findBin('yt-dlp'), mpvBin = findBin('mpv');
  if (!ytdlp || !mpvBin) { printSetupHelp(); return 1; }
  const cache = new Cache();
  const results = await searchFn(ytdlp, query, 5, cache);
  const first = results[0];
  if (!first) { console.error('no results'); return 1; }
  let source = null;
  if (cache.has(first.id)) source = cache.getEntry(first.id).path;
  else {
    const r = await resolveFn(ytdlp, first.id, cache);
    source = r.url;
    console.log(`▶ ${r.title} — ${r.artist} (${r.formatLabel})`);
  }
  const child = spawn(mpvBin, ['--no-video', '--quiet', ...(process.env.WAVY_TUI_AO ? [`--ao=${process.env.WAVY_TUI_AO}`] : []), source], { stdio: 'inherit', windowsHide: true });
  const code = await new Promise((res) => child.on('close', res));
  cache.flush();
  return code === 0 ? 0 : 1;
}

async function cmdCache() {
  const cache = new Cache();
  if (args[1] === 'clear') {
    cache.clear();
    console.log('cache cleared');
    return 0;
  }
  const st = cache.stats();
  console.log(`Cache home:   ${st.home}`);
  console.log(`Audio:        ${fmtBytes(st.audioBytes)} / ${fmtBytes(st.capBytes)} (${(st.frac * 100).toFixed(1)}%)`);
  console.log(`Songs:        ${st.count} (${st.fileCount} files total on disk)`);
  console.log(`Other files:  ${fmtBytes(st.otherBytes)} (artwork, lyrics, indexes)`);
  console.log(`Total:        ${fmtBytes(st.totalBytes)}`);
  const mem = process.memoryUsage();
  console.log(`This process: ${Math.round(mem.rss / 1048576)} MB RSS`);
  cache.flush();
  return 0;
}

async function cmdUpdate() {
  const cache = new Cache();
  const ytdlp = findBin('yt-dlp');
  console.log(`Wavy Terminal ${localVersion()} — checking for updates…`);
  const r = await maybeAutoUpdate({
    home: cache.home,
    force: true,
    dryCheck: flag('--check'),
    log: (m) => console.log(`  ${m}`)
  });
  if (r.app?.state === 'current') console.log('  ✓ app is up to date');
  if (r.app?.state === 'check-failed') console.log(`  ! app check failed: ${r.app.reason}`);
  if (r.ytdlp?.ok && r.ytdlp.before !== r.ytdlp.after) console.log(`  yt-dlp ${r.ytdlp.before} → ${r.ytdlp.after}`);
  else if (r.ytdlp && !r.ytdlp.ok) console.log(`  yt-dlp: ${r.ytdlp.reason}`);
  else if (ytdlp) console.log(`  yt-dlp ${r.ytdlp?.after || binVersion(ytdlp)} (current)`);
  if (r.app?.needsRestart) console.log('  restart Wavy Terminal to use the new version');
  return 0;
}

/* ---------------- TUI boot ---------------- */

async function bootTui(autoplayQuery) {
  const ytdlp = findBin('yt-dlp'), mpvBin = findBin('mpv'), ffmpeg = findBin('ffmpeg');
  if (!ytdlp || !mpvBin) { printSetupHelp(); return 1; }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log('Wavy Terminal needs a real terminal window for the TUI.');
    console.log('Run it in Windows Terminal / VS Code terminal / tmux — or use headless:');
    console.log('  node terminal/wavy-tui.mjs play "daft punk"');
    return autoplayQuery ? cmdPlayHeadless(autoplayQuery) : 2;
  }

  // bootTui stays pending until shutdown/restart — main() exits when this resolves.
  // (app.run() only *starts* the loop; without this the process would exit instantly.)
  let bootResolve;
  const bootDone = new Promise((r) => { bootResolve = r; });
  const cache = new Cache();
  const mpv = new Mpv(mpvBin);
  const viz = new VizTap(ffmpeg);
  const mem = new MemPoller(() => mpv.pid);
  const deps = {
    cache, mpv, viz,
    reduce: flag('--reduce-motion') || process.env.WAVY_TUI_REDUCE === '1' || process.env.NO_COLOR === '1',
    ytdlpVersion: (binVersion(ytdlp) || '').replace(/^(\d{4}\.\d{2}\.\d{2}).*/, '$1') || null,
    mpvVersion: (binVersion(mpvBin) || '').match(/mpv v?(\d+\.\d+\.\d+)/)?.[1] || null,
    getMem: () => mem.getMem(),
    searchFn: (q, n) => searchFn(ytdlp, q, n, cache),
    resolveFn: async (id, force) => {
      try { return await resolveFn(ytdlp, id, cache, { force }); }
      catch (e) {
        if (!force) { cache.invalidateUrl(id); return resolveFn(ytdlp, id, cache, { force: true }); }
        throw e;
      }
    },
    downloadFn: (id, dest, opts) => downloadFn(ytdlp, id, dest, opts),
    loadArtFn: ({ id, thumb, w, rows, seedTitle }) => loadArt({ ffmpeg, id, thumb, cache, w, rows, seedTitle }),
    fetchLyricsFn: (track) => fetchLyrics(cache, track),
    onQuit: () => shutdown(0),
    onRestart: () => restart()
  };
  const app = new App(deps);

  let cleaned = false;
  function restoreTerm() {
    const off = `${RESET}\x1b[?1006l\x1b[?1002l\x1b[?1000l\x1b[?25h\x1b[?1049l`;
    try { fs.writeSync(1, off); } catch { try { process.stdout.write(off); } catch {} }
    try { if (process.stdin.isTTY) process.stdin.setRawMode(false); } catch {}
    try { process.stdin.pause(); } catch {}
  }
  function shutdown(code) {
    if (cleaned) return; cleaned = true;
    try { app.destroy(); } catch {}
    try { mpv.quit(); } catch {}
    try { viz.stop(); } catch {}
    mem.stop();
    restoreTerm();
    bootResolve(code);
  }
  function restart() {
    if (cleaned) return; cleaned = true;
    try { app.destroy(); } catch {}
    try { mpv.quit(); } catch {}
    mem.stop();
    restoreTerm();
    spawn(process.execPath, [fileURLToPath(import.meta.url), ...args], { stdio: 'inherit', detached: false });
    bootResolve(0);
  }
  deps.onQuit = () => shutdown(0);
  deps.onRestart = () => restart();

  await app.init(); // session restore BEFORE input attaches (no keystroke race)
  process.stdout.write(`${'\x1b[?1049h'}\x1b[?25l\x1b[2J\x1b[H`);
  // Ask the terminal to send mouse clicks/wheel (SGR 1006). Terminals that
  // don't support it simply never send events — keyboard still works.
  if (process.env.WAVY_TUI_NO_MOUSE !== '1') process.stdout.write('\x1b[?1000h\x1b[?1002h\x1b[?1006h');
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');
  let keyChain = Promise.resolve();
  process.stdin.on('data', (data) => {
    for (const k of parseKeys(data)) {
      keyChain = keyChain.then(() => (k.name === 'mouse' ? app.handleMouse(k) : app.handleKey(k))).catch(() => {});
    }
  });
  process.on('SIGINT', () => shutdown(130));
  process.on('SIGTERM', () => shutdown(143));
  process.on('exit', () => { try { if (app.s) cache.flush(); } catch {} });

  app.setStatus('starting mpv…');
  await mpv.start().catch((e) => app.setStatus(`mpv failed: ${e.message} — run setup`));
  mem.start();
  await app.run();

  if (autoplayQuery) {
    app.setStatus(`searching “${autoplayQuery}”…`);
    app.handleKey({ name: 'char', char: '/' }).catch(() => {});
    app.s.query = autoplayQuery;
    app.s._searchedFor = autoplayQuery;
    await app.doSearch(autoplayQuery);
    if (app.s.results[0]) {
      app.s.queue = [...app.s.results];
      app.s.qIdx = 0;
      app.s.typing = false;
      await app.playTrack(app.s.results[0]);
    }
  }

  if (!flag('--no-update')) {
    maybeAutoUpdate({
      home: cache.home,
      log: (m) => app.setStatus(m)
    }).then((r) => {
      if (r.app) app.s.update = r.app;
      if (r.app?.state === 'updated') app.setStatus(`✓ updated to ${localVersion()} — press u to restart`);
      else if (r.app?.state === 'available') app.setStatus(`⬆ Wavy Terminal ${r.app.version} available — run: wavy-tui update`);
      app.refreshStats(true);
    }).catch(() => {});
  }
  return await bootDone;
}

/* ---------------- main ---------------- */

async function main() {
  if (flag('--demo-frame')) {
    const t = Number(flagVal('--t') || 12.4);
    const W = Number(flagVal('--w') || process.stdout.columns || 120);
    const H = Number(flagVal('--h') || process.stdout.rows || 36);
    const leftW = Math.min(44, Math.max(24, Math.round(W * 0.36)));
    const artRowsN = Math.min(20, Math.max(6, (H - 5) - 14));
    const s = makeDemoState(t, leftW - 2, artRowsN);
    console.log(renderFrame(s, W, H));
    return 0;
  }
  if (flag('--help') || args[0] === 'help') { console.log(HELP); return 0; }
  if (flag('--version') || args[0] === '--version') { console.log(localVersion()); return 0; }
  if (args[0] === 'setup') return cmdSetup();
  if (args[0] === 'search') return cmdSearch();
  if (args[0] === 'cache') return cmdCache();
  if (args[0] === 'update') return cmdUpdate();
  if (args[0] === 'play') {
    const q = args.slice(1).filter((a) => !a.startsWith('--')).join(' ');
    return bootTui(q || null);
  }
  if (args.length === 0) return bootTui(null);
  console.log(`unknown command: ${args[0]}\n${HELP}`);
  return 2;
}

main().then((code) => process.exit(code ?? 0)).catch((e) => {
  console.error(e);
  process.exit(1);
});
