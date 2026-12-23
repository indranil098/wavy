import { app, BrowserWindow } from 'electron';
import { createRequire } from 'node:module';
import { appendFileSync, existsSync, mkdirSync, statSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { safeNetFetch } from './safeNet';
import { readJsonCapped } from './http';

/**
 * Auto-update over GitHub Releases.
 *
 * The flow the sidebar shows (see store.updater + Sidebar.tsx):
 *   idle → checking → downloading → ready ("Restart to update") | error
 *
 * Two ways an update lands, both armed at once:
 *  - the user clicks the sidebar's "Restart to update" button → quitAndInstall
 *  - the user just closes the app → autoInstallOnAppQuit applies it on exit
 *
 * Everything here is a no-op until electron-builder packages the app: dev
 * sessions never touch the network, and a build without resources/app-update.yml
 * (electron-builder --dir, portable copies) stays idle instead of reporting a
 * permanent failure the user cannot act on.
 */

/**
 * Human-facing release details for the pre-install popup. `notes` is the
 * GitHub release body (falling back to the feed's generated releaseNotes);
 * the asset fields name the actual installer file on the release.
 */
export type ReleaseInfo = {
  notes?: string;
  releaseUrl?: string;
  releaseDate?: string;
  assetName?: string;
  assetSize?: number;
  assetUrl?: string;
};

export type UpdaterEvent =
  | { type: 'idle'; version: string }
  | { type: 'checking'; version: string }
  | { type: 'available'; version: string; next: string; release?: ReleaseInfo }
  | { type: 'downloading'; version: string; percent: number; mbps: number; transferred: number; total: number }
  | { type: 'ready'; version: string; next: string; release?: ReleaseInfo }
  | { type: 'error'; version: string; message: string };

type AutoUpdater = typeof import('electron-updater')['autoUpdater'];

// the updater's own trail — a packaged app has no visible console, and without
// this a failed check is indistinguishable from an idle one (which is exactly
// how a broken feed used to hide). %APPDATA%/Wavy/updater.log
const LOG_MAX_BYTES = 256 * 1024;
let logPath: string | null = null;

function trail(): string | null {
  if (logPath) return logPath;
  try {
    const dir = app.getPath('userData');
    mkdirSync(dir, { recursive: true });
    const p = join(dir, 'updater.log');
    // start over rather than grow forever across a release's worth of retries
    try {
      if (statSync(p).size > LOG_MAX_BYTES) truncateSync(p, 0);
    } catch {
      /* first run */
    }
    logPath = p;
    return logPath;
  } catch {
    return null;
  }
}

function fileLog(msg: string) {
  const p = trail();
  if (!p) return;
  try {
    appendFileSync(p, `${new Date().toISOString()} ${msg}\n`);
  } catch {
    /* logging must never be the thing that breaks the updater */
  }
}

function reason(err: unknown): string {
  if (err instanceof Error) return err.message;
  const text = typeof err === 'string' ? err : JSON.stringify(err);
  return text || 'unknown error';
}

function current() {
  return app.getVersion();
}

/** electron-updater notes: a plain string, or per-version entries from the feed. */
function feedNotes(notes: unknown): string | undefined {
  if (typeof notes === 'string' && notes.trim()) return notes.trim();
  if (Array.isArray(notes)) {
    const parts = notes
      .map((n) => {
        const entry = n as { version?: string; note?: string } | null;
        const note = entry?.note?.trim();
        if (!note) return '';
        return entry?.version ? `## ${entry.version}\n\n${note}` : note;
      })
      .filter(Boolean);
    if (parts.length) return parts.join('\n\n');
  }
  return undefined;
}

const GH_REPO = 'indranil098/wavy';
const releaseCache = new Map<string, Promise<ReleaseInfo>>();

/**
 * The real GitHub release for `version`: body as the notes, the Windows
 * installer asset (name/size/URL), and the release page. One cached fetch
 * per version, shared by the available + ready broadcasts. Any failure
 * resolves to the feed-notes fallback — the popup must never depend on
 * this succeeding.
 */
function enrichRelease(version: string, fallbackNotes?: string): Promise<ReleaseInfo> {
  const cached = releaseCache.get(version);
  if (cached) return cached;
  const promise = (async (): Promise<ReleaseInfo> => {
    const fallback: ReleaseInfo = { notes: fallbackNotes };
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      let res: Response;
      try {
        res = await safeNetFetch(`https://api.github.com/repos/${GH_REPO}/releases/tags/v${encodeURIComponent(version)}`, {
          signal: ctrl.signal,
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Wavy' }
        });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) {
        fileLog(`release fetch v${version}: HTTP ${res.status}`);
        return fallback;
      }
      const data = await readJsonCapped<{
        body?: string;
        html_url?: string;
        published_at?: string;
        assets?: Array<{ name: string; size: number; browser_download_url: string }>;
      }>(res, 2 * 1024 * 1024);
      const assets = data.assets ?? [];
      const asset =
        assets.find((a) => a.name.toLowerCase().endsWith('.exe')) ?? assets[0];
      return {
        notes: data.body?.trim() || fallbackNotes,
        releaseUrl: data.html_url,
        releaseDate: data.published_at,
        assetName: asset?.name,
        assetSize: asset?.size,
        assetUrl: asset?.browser_download_url
      };
    } catch (err) {
      fileLog(`release fetch v${version} failed: ${reason(err)}`);
      return fallback;
    }
  })();
  releaseCache.set(version, promise);
  return promise;
}

type UpdaterListener = (info: UpdaterEvent) => void;
const listeners = new Set<UpdaterListener>();

/**
 * Watch update events from the main process (the splash uses this to show the
 * first check without waiting for the renderer to boot). Returns an unsubscribe.
 */
export function observeUpdater(fn: UpdaterListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Whether this build can actually take an update (packaged + feed present). */
export function updaterAvailable(): boolean {
  return app.isPackaged && existsSync(feedPath()) && !!load();
}

function broadcast(info: UpdaterEvent) {
  console.log('[wavy] updater:', info.type, info.type === 'error' ? info.message : '');
  // a download writes ~1 line/second; log it in coarse steps instead of
  // flooding the trail with a hundred near-identical rows
  if (info.type !== 'downloading') fileLog(`${info.type} ${JSON.stringify(info)}`);
  for (const fn of listeners) {
    try {
      fn(info);
    } catch {
      /* a listener must never break the updater */
    }
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('wavy:updater', info);
  }
}

// electron-updater ships CommonJS only. createRequire keeps Vite/Rollup from
// rewriting the interop into a named ESM import, which fails at runtime with
// "Named export 'autoUpdater' not found".
let autoUpdater: AutoUpdater | null = null;
let loadFailed = false;

function load(): AutoUpdater | null {
  if (autoUpdater) return autoUpdater;
  if (loadFailed) return null;
  try {
    const req = createRequire(import.meta.url);
    const mod = req('electron-updater') as { autoUpdater?: AutoUpdater };
    if (!mod?.autoUpdater) throw new Error('autoUpdater export missing');
    autoUpdater = mod.autoUpdater;
    return autoUpdater;
  } catch (err) {
    // a broken dependency must never take the whole app down at import time
    loadFailed = true;
    fileLog(`electron-updater unavailable: ${reason(err)}`);
    console.error('[wavy] updater unavailable:', reason(err));
    return null;
  }
}

/** electron-builder writes the GitHub feed descriptor next to the asar. */
function feedPath(): string {
  return join(process.resourcesPath ?? '', 'app-update.yml');
}

let wired = false;
let lastBucket = -1;

function wire(au: AutoUpdater) {
  if (wired) return;
  wired = true;

  // electron-updater wants an electron-log-like logger; route it to the trail
  // so a failed request is diagnosable after the fact
  au.logger = {
    info: (m: unknown) => fileLog(`updater: ${String(m)}`),
    warn: (m: unknown) => fileLog(`warn: ${String(m)}`),
    error: (m: unknown) => fileLog(`error: ${String(m)}`),
    debug: (m: unknown) => fileLog(`debug: ${String(m)}`)
  } as typeof au.logger;

  au.autoDownload = true;
  au.autoInstallOnAppQuit = true;
  au.allowDowngrade = false;

  au.on('checking-for-update', () => broadcast({ type: 'checking', version: current() }));
  au.on('update-available', (info) => {
    const fallback = feedNotes(info.releaseNotes);
    broadcast({ type: 'available', version: current(), next: info.version, release: { notes: fallback } });
    // second broadcast once the GitHub release body + asset land (cached,
    // so the ready broadcast below reuses it instead of refetching)
    void enrichRelease(info.version, fallback).then((release) =>
      broadcast({ type: 'available', version: current(), next: info.version, release })
    );
  });
  // without this the sidebar's state machine has no way back to idle, so a
  // "no new version" check left every future visit stuck on a stale status
  au.on('update-not-available', () => {
    lastBucket = -1;
    broadcast({ type: 'idle', version: current() });
  });
  au.on('download-progress', (p) => {
    broadcast({
      type: 'downloading',
      version: current(),
      percent: p.percent,
      mbps: p.bytesPerSecond / 1_000_000,
      transferred: p.transferred,
      total: p.total
    });
    const bucket = Math.floor(p.percent / 10);
    if (bucket !== lastBucket) {
      lastBucket = bucket;
      fileLog(`downloading ${p.percent.toFixed(1)}% ${(p.bytesPerSecond / 1_000_000).toFixed(1)}MB/s`);
    }
  });
  au.on('update-downloaded', (info) => {
    lastBucket = -1;
    // 'ready' is the gate for the pre-install popup: hold it until the
    // release details resolve (already cached from update-available), so
    // the popup always opens with notes + the real installer file attached.
    void enrichRelease(info.version, feedNotes(info.releaseNotes)).then((release) =>
      broadcast({ type: 'ready', version: current(), next: info.version, release })
    );
  });
  au.on('error', (err) => broadcast({ type: 'error', version: current(), message: reason(err) }));
}

export function initUpdater() {
  // Unpackaged (npm run dev) has no feed descriptor and no reason to poll
  if (!app.isPackaged) return;

  const au = load();
  if (!au) return;
  wire(au);

  if (!existsSync(feedPath())) {
    // portable / --dir builds: nothing to poll, and a red "update failed" row
    // on every launch is a lie the user cannot act on
    fileLog(`v${current()} — no app-update.yml, updater idle`);
    return;
  }

  fileLog(`v${current()} — checking ${feedPath()}`);
  // non-fatal: a flaky network must never block or crash app start
  au.checkForUpdates().catch((err) => {
    fileLog(`check failed: ${reason(err)}`);
  });
}

export function checkForUpdate() {
  const au = app.isPackaged ? load() : null;
  if (!au || !existsSync(feedPath())) return Promise.resolve({ skipped: true as const });
  wire(au);
  lastBucket = -1;
  return au.checkForUpdates().then(
    () => ({ skipped: false as const }),
    (err) => {
      fileLog(`check failed: ${reason(err)}`);
      // the 'error' event already tells the renderer; a rejection here is a
      // duplicate and would only throw inside the IPC handler
      return { skipped: false as const };
    }
  );
}

export function installUpdate() {
  const au = load();
  if (!au) return;
  // small delay so the renderer can flush library/session state over IPC
  // before the window tears down
  setTimeout(() => {
    try {
      // isSilent=true keeps NSIS quiet; forceRunAfter=true reopens Wavy once
      // the one-click installer finishes. Previously this was false, which is
      // what made every update show the assisted installation wizard.
      au.quitAndInstall(true, true);
    } catch (err) {
      fileLog(`quitAndInstall failed: ${reason(err)}`);
    }
  }, 300);
}
