import { BrowserWindow, session, safeStorage, app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindowType } from '../types';
import { mainLog } from '../log';
import { guardExternalWindow } from '../windowGuards';
import { cookieHeaderFor, filterAuthCookies, hasYouTubeSession } from './authCookies';

// Must be a persistent partition: Google rotates its session cookies
// (SAPISIDTS/PSIDTS), so an in-memory partition loses the live session on every
// restart and the stored cookie bundle goes stale within hours.
const AUTH_PARTITION = 'persist:wavy-auth';

interface StoredAuth {
  /** safeStorage-encrypted cookie bundle */
  enc?: string;
  account?: { name: string; email: string; thumb: string };
}

export type AuthVerdict = 'valid' | 'invalid' | 'unknown';
export type ProbeSession = (cookie: string) => Promise<AuthVerdict>;

let data: StoredAuth = {};
let authWin: BrowserWindowType | null = null;

function file(): string {
  return path.join(app.getPath('userData'), 'wavy-auth.json');
}

function load(): void {
  try {
    data = JSON.parse(fs.readFileSync(file(), 'utf8')) as StoredAuth;
  } catch {
    data = {};
  }
}

function save(): void {
  try {
    fs.writeFileSync(file(), JSON.stringify(data), 'utf8');
  } catch (err) {
    console.error('[wavy] auth save failed:', err);
  }
}

export function initAuth(): void {
  load();
}

/**
 * The live cookie bundle for the API client.
 *
 * Requires a YouTube-domain session cookie, not just any SAPISID: the Google
 * login POST writes its copy first, and only the redirect to YouTube writes
 * the set that youtube.com requests actually carry.
 */
async function captureCookies(): Promise<string | null> {
  const ses = session.fromPartition(AUTH_PARTITION);
  const all = await ses.cookies.get({});
  const auth = filterAuthCookies(all);
  if (!hasYouTubeSession(auth)) return null;
  return cookieHeaderFor(auth);
}

/** Full cookie string from the persisted encrypted store. */
export function storedCookie(): string | null {
  if (!data.enc || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(data.enc, 'base64'));
  } catch {
    return null;
  }
}

export function storedAccount(): StoredAuth['account'] | undefined {
  return data.account;
}

/** Persist the profile alongside the cookie bundle so it survives restarts. */
export function saveAccount(account: StoredAuth['account'] | null): void {
  if (!account) return;
  data.account = account;
  save();
}

export function isAuthed(): boolean {
  return !!storedCookie();
}

/** Drop the stored bundle without touching the live partition cookies. */
export function clearStoredAuth(): void {
  data = {};
  save();
}

/**
 * Re-capture the bundle from the persistent partition. Google rotates its
 * session cookies, so a bundle captured at sign-in time goes stale while the
 * browser partition itself is still signed in.
 */
export async function refreshStoredCookie(): Promise<string | null> {
  const cookie = await captureCookies();
  if (!cookie) return null;
  if (safeStorage.isEncryptionAvailable()) {
    data.enc = safeStorage.encryptString(cookie).toString('base64');
    save();
  }
  return cookie;
}

/**
 * Open the real Google sign-in (music.youtube.com redirects to
 * accounts.google.com when signed out). We never touch credentials — we watch
 * for YouTube's own session cookies and only report success once `probe`
 * confirms that youtube.com accepts the bundle.
 *
 * The old flow closed the window on the first SAPISID it saw. On a slower
 * connection that cookie exists on .google.com while the page is still on its
 * way to YouTube, so the app stored a bundle YouTube considered anonymous and
 * then showed a connected account that could not load anything.
 */
export async function openAuthWindow(onDone: (ok: boolean) => void, probe: ProbeSession): Promise<void> {
  if (authWin) {
    authWin.focus();
    return;
  }
  authWin = new BrowserWindow({
    width: 940,
    height: 720,
    title: 'Sign in with Google — Wavy',
    autoHideMenuBar: true,
    webPreferences: {
      partition: AUTH_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  // Sign-in must roam google.com/youtube.com, but never file:, data: or a
  // popup — and this window has no preload bridge to abuse (windowGuards.ts).
  guardExternalWindow(authWin);
  let settled = false;
  let checking = false;
  let announced = false;

  const finish = (cookie: string) => {
    if (settled) return;
    settled = true;
    if (!safeStorage.isEncryptionAvailable()) {
      mainLog('auth', 'safeStorage unavailable; refusing to store a session');
      const win = authWin;
      authWin = null;
      win?.close();
      onDone(false);
      return;
    }
    data.enc = safeStorage.encryptString(cookie).toString('base64');
    save();
    mainLog('auth', 'sign-in confirmed by YouTube');
    const win = authWin;
    authWin = null;
    win?.close();
    onDone(true);
  };

  // poll the partition (Google's sign-in SPA navigates internally, so there is
  // no single redirect event to hang this off). A bundle is only accepted
  // after youtube.com confirms it; otherwise the window stays open and the
  // next poll retries with the cookies YouTube has written by then.
  // Each probe builds a fresh Innertube session; while cookies exist but the
  // session is not accepted yet, probing every 1.5 s tick would hammer YouTube.
  let lastProbeAt = 0;
  const poll = setInterval(async () => {
    if (!authWin || settled || checking) return;
    checking = true;
    try {
      const cookie = await captureCookies();
      if (!cookie) return;
      if (Date.now() - lastProbeAt < 4000) return;
      lastProbeAt = Date.now();
      const verdict = await probe(cookie).catch(() => 'unknown' as const);
      if (settled || !authWin) return;
      if (verdict === 'valid') {
        finish(cookie);
      } else if (verdict === 'invalid' && !announced) {
        announced = true;
        mainLog('auth', 'YouTube cookies present, waiting for the session to be accepted');
      }
    } finally {
      checking = false;
    }
  }, 1500);

  authWin.on('closed', () => {
    authWin = null;
    clearInterval(poll);
    if (!settled) {
      settled = true;
      mainLog('auth', 'sign-in window closed before a session was confirmed');
      onDone(false);
    }
  });

  await authWin.loadURL('https://music.youtube.com/').catch(() => undefined);
}

/** The partition session holding the user's Google cookies. */
export function authSession(): Electron.Session {
  return session.fromPartition(AUTH_PARTITION);
}

export async function closeAuthWindow(): Promise<void> {
  authWin?.close();
}

/** Wipe the stored session. */
export async function signOut(): Promise<void> {
  const ses = session.fromPartition(AUTH_PARTITION);
  const all = await ses.cookies.get({});
  await Promise.all(
    all.map((c) =>
      ses.cookies
        .remove(
          `https://${c.domain?.replace(/^\./, '') ?? ''}${c.path}`,
          c.name
        )
        .catch(() => undefined)
    )
  );
  data = {};
  save();
}
