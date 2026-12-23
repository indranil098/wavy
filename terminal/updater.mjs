// updater.mjs — auto-updates with delivery channels, in order:
//   1. npm global (when installed via `npm i -g wavy-terminal`)
//   2. GitHub Release asset `wavy-terminal-*.zip` (installed copies)
//   3. git fast-forward of this repo when the tree is clean (dev installs)
//   4. notify-only (newer version exists, no safe channel applies here)
// Plus yt-dlp self-update (daily) — an outdated yt-dlp is the #1 breakage
// cause for every terminal player, so it never waits for the user to notice.
// Opt out: WAVY_TUI_NO_UPDATE=1 · Mode: WAVY_TUI_UPDATE_MODE=auto|notify (default auto)
// The audio cache lives outside terminal/ (~/.wavy-terminal) and is NEVER touched.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import https from 'node:https';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findBin, binVersion } from './resolver.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = process.env.WAVY_TUI_REPO || 'indranil098/wavy';
const APP_CHECK_MS = 6 * 60 * 60 * 1000;
const YTDLP_CHECK_MS = 24 * 60 * 60 * 1000;

export function localVersion() {
  try { return fs.readFileSync(path.join(here, 'VERSION'), 'utf8').trim().replace(/^v/, ''); }
  catch { return '0.0.0'; }
}
export function cmpVer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
}

/** True when running from a global npm install (`npm i -g wavy-terminal`). */
export function isNpmInstall() {
  return here.includes(`${path.sep}node_modules${path.sep}wavy-terminal`);
}

/** npm channel: refresh the global package in place. Safe mid-run — the new code takes effect next launch. */
export function tryNpmUpdate(log = () => {}) {
  if (!isNpmInstall()) return { applied: false, reason: 'not an npm install' };
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const r = spawnSync(npm, ['install', '-g', 'wavy-terminal@latest'], { encoding: 'utf8', timeout: 300000, windowsHide: true });
  if (r.status !== 0) {
    const tail = ((r.stderr || '').trim().split('\n').pop() || 'npm error').slice(0, 160);
    return { applied: false, reason: `${tail} — run manually: npm install -g wavy-terminal@latest` };
  }
  log('updated via npm (wavy-terminal@latest)');
  return { applied: true, reason: 'updated via npm', version: localVersion() };
}

function stateFile(home) { return path.join(home, 'update-state.json'); }
function loadState(home) {
  try { return JSON.parse(fs.readFileSync(stateFile(home), 'utf8')); }
  catch { return { lastCheckAt: 0, lastYtDlpCheckAt: 0, ytDlpVersion: null, notifiedVersion: null }; }
}
function saveState(home, s) {
  try {
    const f = stateFile(home); const tmp = `${f}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 1));
    fs.renameSync(tmp, f);
  } catch {}
}

function get(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'user-agent': 'WavyTerminal-Updater', accept: 'application/vnd.github+json' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 6) {
        res.resume(); return get(res.headers.location, redirects + 1);
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}
/** Fail-closed integrity: a download is used only when its SHA-256 matches
 * the checksum published beside it (<asset>.sha256 / SHA2-256SUMS). */
function assertSha256(file, expected, label) {
  if (!/^[0-9a-f]{64}$/i.test(expected || '')) {
    throw new Error(`no published checksum for ${label} — refusing unverified download`);
  }
  const actual = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(`checksum mismatch for ${label} (expected ${expected}, got ${actual})`);
  }
}
async function fetchChecksumText(url) {
  const res = await get(url);
  if (res.status !== 200) throw new Error(`checksum HTTP ${res.status}`);
  return res.body.toString('utf8');
}
async function fetchYtDlpExpected(asset) {
  const text = await fetchChecksumText('https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS');
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^([0-9a-f]{64})\s+(.+)$/i);
    if (m && m[2] === asset) return m[1];
  }
  return null;
}
async function getJson(url) {
  const r = await get(url);
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  return JSON.parse(r.body.toString('utf8'));
}
async function downloadTo(url, dest, onProgress) {
  // follow redirects manually while streaming to disk
  const res = await new Promise((resolve, reject) => {
    const go = (u, n = 0) => {
      https.get(u, { headers: { 'user-agent': 'WavyTerminal-Updater' } }, (r) => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && n < 6) { r.resume(); go(r.headers.location, n + 1); }
        else resolve(r);
      }).on('error', reject);
    };
    go(url);
  });
  if (res.statusCode !== 200) throw new Error(`download HTTP ${res.statusCode}`);
  const total = Number(res.headers['content-length'] || 0);
  let got = 0;
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(dest);
    res.on('data', (c) => { got += c.length; if (total && onProgress) onProgress(got / total); });
    res.pipe(ws);
    ws.on('finish', resolve); ws.on('error', reject); res.on('error', reject);
  });
  return dest;
}

function gitRoot() {
  let dir = here;
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    dir = path.dirname(dir);
  }
  return null;
}
function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 120000 });
  return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') };
}

/** Terminal package version from its release asset name: wavy-terminal-0.1.1-win-x64.zip -> 0.1.1 */
export function assetVersion(name) {
  const m = String(name || '').match(/^wavy-terminal-(\d+\.\d+\.\d+)-/i);
  return m ? m[1] : '';
}

/**
 * Check GitHub for a newer Wavy Terminal release. Returns
 * { version, tag, assetUrl, assetName, checksumUrl } | null.
 *
 * The release tag follows the desktop app (v0.6.x); the terminal package has
 * its own version in its asset name (wavy-terminal-0.1.1-…). Compare the
 * package version with terminal/VERSION — comparing the tag made every
 * desktop release look like a permanent terminal update.
 */
export async function checkAppRelease() {
  const rel = await getJson(`https://api.github.com/repos/${REPO}/releases/latest`);
  const want = process.platform === 'win32' ? /win/i : process.platform === 'darwin' ? /(macos|darwin|mac)/i : /linux/i;
  const assets = (rel.assets || []).filter((a) => /^wavy-terminal-.*\.zip$/i.test(a.name));
  const asset = assets.find((a) => want.test(a.name)) || assets[0] || null;
  const version = assetVersion(asset?.name);
  if (!asset || !version || cmpVer(version, localVersion()) <= 0) return null;
  return {
    version,
    tag: rel.tag_name,
    assetUrl: asset.browser_download_url || null,
    assetName: asset.name || null,
    checksumUrl: asset.browser_download_url ? `${asset.browser_download_url}.sha256` : null
  };
}

/** Apply a downloaded terminal zip: backup current code, copy new *.mjs/VERSION/README over. bin/ + cache untouched. */
export async function applyZipUpdate(zipPath, log = () => {}) {
  const staging = path.join(path.dirname(zipPath), `extract-${Date.now()}`);
  fs.mkdirSync(staging, { recursive: true });
  if (process.platform === 'win32') {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${staging.replace(/'/g, "''")}' -Force`], { timeout: 180000, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`unzip failed: ${(r.stderr || '').slice(0, 200)}`);
  } else {
    const r = spawnSync('unzip', ['-o', zipPath, '-d', staging], { timeout: 180000, encoding: 'utf8' });
    if (r.status !== 0) throw new Error('unzip failed');
  }
  // zip may contain terminal/ at root or files at root
  const srcDir = fs.existsSync(path.join(staging, 'terminal')) ? path.join(staging, 'terminal') : staging;
  const backupDir = path.join(here, `.backup-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(backupDir, { recursive: true });
  const copyables = fs.readdirSync(srcDir).filter((n) => /\.(mjs|md)$/.test(n) || n === 'VERSION');
  for (const name of copyables) {
    const from = path.join(srcDir, name);
    if (!fs.statSync(from).isFile()) continue;
    try { fs.copyFileSync(path.join(here, name), path.join(backupDir, name)); } catch {}
    fs.copyFileSync(from, path.join(here, name));
    log(`updated ${name}`);
  }
  // prune old backups (keep last 2)
  try {
    const backups = fs.readdirSync(here).filter((n) => n.startsWith('.backup-')).sort();
    for (const old of backups.slice(0, -2)) fs.rmSync(path.join(here, old), { recursive: true, force: true });
  } catch {}
  fs.rmSync(staging, { recursive: true, force: true });
  return localVersion();
}

/** Dev-install channel: fast-forward pull, only when the whole tree is clean. */
export function tryGitUpdate(log = () => {}) {
  const root = gitRoot();
  if (!root) return { applied: false, reason: 'not a git checkout' };
  const status = git(['status', '--porcelain'], root);
  if (!status.ok) return { applied: false, reason: 'git unavailable' };
  if (status.out.trim()) return { applied: false, reason: 'working tree has uncommitted changes — update skipped (run `wavy update` after committing/stashing)' };
  const branchR = git(['rev-parse', '--abbrev-ref', 'HEAD'], root);
  const branch = branchR.out.trim() || 'main';
  const fetch = git(['fetch', 'origin', branch], root);
  if (!fetch.ok) return { applied: false, reason: 'git fetch failed (offline?)' };
  const behind = git(['rev-list', '--count', `HEAD..origin/${branch}`], root);
  if (!behind.ok || Number(behind.out.trim()) === 0) return { applied: false, reason: 'already up to date on ' + branch };
  const parts = git(['diff', '--stat', `HEAD..origin/${branch}`, '--', 'terminal'], root);
  const touchesTerminal = parts.out.trim().length > 0;
  const pull = git(['pull', '--ff-only', 'origin', branch], root);
  if (!pull.ok) return { applied: false, reason: 'fast-forward pull failed' };
  log(`git pull: ${behind.out.trim()} commit(s)${touchesTerminal ? ' (terminal/ changed)' : ''}`);
  return { applied: touchesTerminal, reason: touchesTerminal ? 'terminal updated via git' : 'repo updated; terminal unchanged', version: localVersion() };
}

/** Daily yt-dlp freshness. Bundled exe -> download latest; system install -> `yt-dlp -U`. */
export async function updateYtDlp({ home, log = () => {} }) {
  const bin = findBin('yt-dlp');
  if (!bin) return { ok: false, reason: 'yt-dlp not found — run `wavy setup`' };
  const before = binVersion(bin);
  const bundled = path.resolve(bin).startsWith(path.resolve(path.join(here, 'bin')));
  try {
    if (bundled && process.platform === 'win32') {
      const tmp = `${bin}.tmp-${Date.now()}`;
      await downloadTo('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe', tmp);
      assertSha256(tmp, await fetchYtDlpExpected('yt-dlp.exe'), 'yt-dlp.exe');
      fs.renameSync(tmp, bin);
      log(`yt-dlp (bundled) ${before} -> ${binVersion(bin)}`);
    } else {
      const r = spawnSync(bin, ['-U'], { encoding: 'utf8', timeout: 180000, windowsHide: true });
      const after = binVersion(bin);
      if (r.status !== 0 && after === before) {
        return { ok: false, reason: `yt-dlp -U failed — update it via winget/scoop/pip`.trim(), before, after };
      }
      log(`yt-dlp ${before} -> ${after}`);
    }
    const s = loadState(home); s.ytDlpVersion = binVersion(bin); saveState(home, s);
    return { ok: true, before, after: binVersion(bin), bundled };
  } catch (e) {
    return { ok: false, reason: String(e.message || e), before };
  }
}

/**
 * Startup auto-update (background, throttled, never throws).
 * messages[] receive human status lines for the TUI status bar / CLI.
 */
export async function maybeAutoUpdate({ home, force = false, dryCheck = false, log = () => {} }) {
  const result = { app: null, ytdlp: null, messages: [] };
  if (process.env.WAVY_TUI_NO_UPDATE === '1' && !force) return result;
  const mode = process.env.WAVY_TUI_UPDATE_MODE || 'auto';
  const s = loadState(home);
  const now = Date.now();
  const say = (m) => { result.messages.push(m); log(m); };

  // yt-dlp daily (independent of app channel)
  if (force || now - (s.lastYtDlpCheckAt || 0) > YTDLP_CHECK_MS) {
    s.lastYtDlpCheckAt = now; saveState(home, s);
    if (!dryCheck) {
      result.ytdlp = await updateYtDlp({ home, log: say });
      if (result.ytdlp && !result.ytdlp.ok) say(`yt-dlp update: ${result.ytdlp.reason}`);
      else if (result.ytdlp?.before !== result.ytdlp?.after) say(`yt-dlp updated ${result.ytdlp.before} → ${result.ytdlp.after}`);
    }
  }

  // app check 6h
  if (force || now - (s.lastCheckAt || 0) > APP_CHECK_MS) {
    try {
      const rel = await checkAppRelease();
      s.lastCheckAt = now; saveState(home, s);
      if (!rel) { result.app = { state: 'current', version: localVersion() }; return result; }
      result.app = { state: 'available', version: rel.version, assetUrl: rel.assetUrl };
      if (dryCheck || mode === 'notify') {
        say(`Wavy Terminal ${rel.version} available (you have ${localVersion()}) — run \`wavy update\``);
        s.notifiedVersion = rel.version; saveState(home, s);
        return result;
      }
      if (isNpmInstall()) {
        const n = tryNpmUpdate(say);
        if (n.applied) {
          say('✓ Updated via npm — restart Wavy Terminal to use it');
          result.app = { state: 'updated', version: n.version, needsRestart: true };
          return result;
        }
        say(`npm update: ${n.reason}`);
      }
      if (rel.assetUrl) {
        const zip = path.join(home, `wavy-terminal-${rel.version}.zip`);
        say(`Downloading Wavy Terminal ${rel.version}…`);
        await downloadTo(rel.assetUrl, zip);
        const sumText = await fetchChecksumText(rel.checksumUrl);
        assertSha256(zip, (sumText.trim().split(/\s+/)[0] || ''), rel.assetName || 'release zip');
        await applyZipUpdate(zip, say);
        try { fs.unlinkSync(zip); } catch {}
        say(`✓ Updated to ${localVersion()} — restart Wavy Terminal to use it`);
        result.app = { state: 'updated', version: localVersion(), needsRestart: true };
        return result;
      }
      const g = tryGitUpdate(say);
      if (g.applied) {
        say(`✓ ${g.reason} — restart to use ${g.version}`);
        result.app = { state: 'updated', version: g.version, needsRestart: true };
      } else {
        say(`Wavy Terminal ${rel.version} available — ${g.reason}`);
        result.app = { state: 'available', version: rel.version, reason: g.reason };
      }
    } catch (e) {
      result.app = { state: 'check-failed', reason: String(e.message || e) };
    }
  }
  return result;
}
