/**
 * The launch splash: a small frameless card that sits in the middle of the
 * screen while the main window boots and the updater does its first check.
 *
 * It is deliberately its own window (not a route in the app): the app window
 * is already loading underneath, so the splash can report download progress
 * without waiting for React, and then hand over the moment the app can paint.
 *
 * The page is a data URL with no preload — nothing here is user content, so
 * the only channel into it is the tiny `wavySplash` bridge injected below.
 */
import { BrowserWindow, screen } from 'electron';
import logo from '../../resources/logo-mark.png?inline';
import haldenFont from '../../resources/halden.woff2?inline';

export type SplashState = 'checking' | 'downloading' | 'installing' | 'error' | 'done';

export interface SplashUpdate {
  state: SplashState;
  /** 0–100 while a download is running */
  percent?: number;
  /** version label shown next to "Downloading update …" */
  detail?: string;
}

export interface Splash {
  set(update: SplashUpdate): void;
  /** fade the card out, then tear the window down */
  close(): void;
  destroy(): void;
}

const CARD_W = 400;
const CARD_H = 156;
// generous transparent margins so the CSS shadow can fall off instead of
// being cut by the window edge (the card itself stays small)
const WINDOW_W = CARD_W + 80;
const WINDOW_H = CARD_H + 80;

function html(version: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"/><style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: transparent; }
  @font-face { font-family: "Halden"; src: url("${haldenFont}") format("woff2"); font-weight: 100 900; font-style: normal; font-display: swap; }
  body { display: grid; place-items: center; overflow: hidden; font-family: 'Halden', 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif; }
  .card {
    position: relative; width: ${CARD_W}px; height: ${CARD_H}px; display: flex; align-items: center; gap: 18px;
    padding: 24px 26px; border-radius: 22px;
    background: #17171e;
    border: 1px solid rgba(255, 255, 255, 0.075);
    box-shadow: 0 22px 48px rgba(0, 0, 0, 0.58), 0 3px 10px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.045);
    animation: card-in 0.55s cubic-bezier(0.22, 1, 0.36, 1);
    transition: opacity 0.24s ease, transform 0.24s cubic-bezier(0.4, 0, 1, 1);
  }
  .card.leaving { opacity: 0; transform: translateY(6px) scale(0.985); }
  @keyframes card-in { from { opacity: 0; transform: translateY(10px) scale(0.982); } }
  .mark {
    position: relative; width: 78px; height: 78px; flex: 0 0 auto; display: grid; place-items: center;
    border-radius: 20px; overflow: hidden;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.07);
    animation: bob 4.6s ease-in-out infinite;
  }
  .mark::after {
    content: ''; position: absolute; inset: -40% -70%;
    background: linear-gradient(115deg, transparent 42%, rgba(255, 255, 255, 0.09) 50%, transparent 58%);
    animation: sheen 3.8s ease-in-out infinite;
  }
  .mark img { position: relative; z-index: 1; width: 62px; height: 62px; object-fit: contain; filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.5)); }
  @keyframes bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
  @keyframes sheen { 0%, 52% { transform: translateX(-45%); } 88%, 100% { transform: translateX(45%); } }
  .copy { flex: 1 1 auto; min-width: 0; }
  .brand { display: flex; align-items: baseline; gap: 8px; }
  .brand strong { font-size: 15.5px; font-weight: 650; letter-spacing: 0.01em; color: #eceaf2; }
  .brand span { font-size: 10px; letter-spacing: 0.14em; color: #6b6b7a; }
  .status { margin-top: 5px; font-size: 12.5px; color: #a2a2b0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .track { margin-top: 15px; height: 3px; border-radius: 2px; background: rgba(255, 255, 255, 0.08); overflow: hidden; opacity: 0; transition: opacity 0.2s ease; }
  .track.on { opacity: 1; }
  .fill { height: 100%; width: 0%; border-radius: 2px; background: linear-gradient(90deg, #d6d6dd, #ffffff); transition: width 0.35s ease; }
  .track.indeterminate .fill { width: 38%; animation: sweep 1.3s cubic-bezier(0.4, 0, 0.6, 1) infinite; }
  @keyframes sweep { from { transform: translateX(-110%); } to { transform: translateX(300%); } }
  .version { position: absolute; right: 26px; bottom: 11px; font-size: 10px; letter-spacing: 0.06em; color: #55555f; }
</style></head>
<body>
  <div class="card" id="card">
    <div class="mark"><img src="${logo}" alt=""/></div>
    <div class="copy">
      <div class="brand"><strong>Wavy</strong><span>MUSIC</span></div>
      <div class="status" id="status">Starting Wavy…</div>
      <div class="track" id="track"><div class="fill" id="fill"></div></div>
    </div>
    <span class="version">v${version}</span>
  </div>
  <script>
    const card = document.getElementById('card');
    const status = document.getElementById('status');
    const track = document.getElementById('track');
    const fill = document.getElementById('fill');
    window.wavySplash = (p) => {
      if (p.state === 'checking') {
        status.textContent = 'Checking for updates…';
        track.classList.add('on', 'indeterminate');
      } else if (p.state === 'downloading') {
        status.textContent = p.detail ? 'Downloading update ' + p.detail + '…' : 'Downloading update…';
        track.classList.add('on');
        track.classList.remove('indeterminate');
        fill.style.width = Math.max(2, Math.min(100, p.percent || 0)) + '%';
      } else if (p.state === 'installing') {
        status.textContent = 'Restarting to update…';
        track.classList.add('on');
        track.classList.remove('indeterminate');
        fill.style.width = '100%';
      } else if (p.state === 'error') {
        status.textContent = 'Update check failed — starting Wavy';
        track.classList.remove('on', 'indeterminate');
      } else if (p.state === 'done') {
        card.classList.add('leaving');
      }
    };
  </script>
</body></html>`;
}

export function createSplash(version: string): Splash {
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    width: WINDOW_W,
    height: WINDOW_H,
    x: Math.round(workArea.x + (workArea.width - WINDOW_W) / 2),
    y: Math.round(workArea.y + (workArea.height - WINDOW_H) / 2),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    title: 'Wavy',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false
    }
  });
  win.setMenuBarVisibility(false);
  win.loadURL('data:text/html;charset=UTF-8,' + encodeURIComponent(html(version)));
  win.once('ready-to-show', () => win.showInactive());

  let loaded = false;
  let closed = false;
  let pending: SplashUpdate | null = null;

  const paint = (update: SplashUpdate) => {
    if (!win.isDestroyed()) {
      win.webContents
        .executeJavaScript(`window.wavySplash && window.wavySplash(${JSON.stringify(update)})`, true)
        .catch(() => {});
    }
  };

  win.webContents.once('did-finish-load', () => {
    loaded = true;
    if (pending) paint(pending);
  });

  const destroy = () => {
    if (closed) return;
    closed = true;
    if (!win.isDestroyed()) win.destroy();
  };

  return {
    set(update) {
      pending = update;
      if (loaded) paint(update);
    },
    close() {
      if (closed) return;
      pending = { state: 'done' };
      if (loaded) paint(pending);
      setTimeout(destroy, 280);
    },
    destroy
  };
}
