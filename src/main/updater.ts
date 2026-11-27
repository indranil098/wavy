import { app, BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';

/**
 * Auto-update over GitHub Releases.
 *
 * The flow the sidebar shows (see store.updater + Sidebar.tsx):
 *   checking → available → downloading → downloaded ("Restart to update")
 *
 * Two ways the update lands, both on at once:
 *  - the user clicks the sidebar's "Restart to update" button → quitAndInstall
 *  - the user just closes the app → autoInstallOnAppQuit applies it on exit
 *
 * Everything here is a no-op until the app is packaged by electron-builder:
 * dev sessions never touch the network, and electron-builder writes the
 * app-update.yml feed descriptor (from electron-builder.yml's publish block)
 * into the packaged resources.
 */

export type UpdaterEvent =
  | { type: 'checking'; version: string }
  | { type: 'available'; version: string; next: string }
  | { type: 'downloading'; version: string; percent: number; mbps: number; transferred: number; total: number }
  | { type: 'ready'; version: string; next: string }
  | { type: 'error'; version: string; message: string };

function current() {
  return app.getVersion();
}

function describe(info: UpdaterEvent): string {
  return info.type === 'error' ? info.message : info.type;
}

function broadcast(info: UpdaterEvent) {
  console.log('[wavy] updater:', describe(info));
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('wavy:updater', info);
  }
}

// electron-updater wants an electron-log-like logger; the main-process console
// is enough here and keeps stdout capture working for verification runs.
autoUpdater.logger = {
  info: (m: unknown) => console.log('[wavy] updater:', String(m)),
  warn: (m: unknown) => console.warn('[wavy] updater:', String(m)),
  error: (m: unknown) => console.error('[wavy] updater:', String(m)),
  debug: (m: unknown) => console.log('[wavy] updater:', String(m))
};
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;

autoUpdater.on('checking-for-update', () => broadcast({ type: 'checking', version: current() }));
autoUpdater.on('update-available', (info) => broadcast({ type: 'available', version: current(), next: info.version }));
autoUpdater.on('download-progress', (p) =>
  broadcast({
    type: 'downloading',
    version: current(),
    percent: p.percent,
    mbps: p.bytesPerSecond / 1_000_000,
    transferred: p.transferred,
    total: p.total
  })
);
autoUpdater.on('update-downloaded', (info) => broadcast({ type: 'ready', version: current(), next: info.version }));
autoUpdater.on('error', (err) => broadcast({ type: 'error', version: current(), message: err.message }));

export function initUpdater() {
  // Unpackaged (npm run dev) has no feed descriptor and no reason to poll
  if (!app.isPackaged) return;
  // non-fatal: a flaky network must never block or crash app start
  autoUpdater.checkForUpdates().catch((err) => {
    console.warn('[wavy] updater check failed:', err?.message ?? err);
  });
}

export function checkForUpdate() {
  if (!app.isPackaged) return Promise.resolve({ skipped: true as const });
  return autoUpdater.checkForUpdates().then(
    () => ({ skipped: false as const }),
    (err) => {
      console.warn('[wavy] updater check failed:', err?.message ?? err);
      return { skipped: false as const };
    }
  );
}

export function installUpdate() {
  if (!app.isPackaged) return;
  // small delay so the renderer can flush library/session state over IPC
  // before the window tears down
  setTimeout(() => autoUpdater.quitAndInstall(false, true), 300);
}
