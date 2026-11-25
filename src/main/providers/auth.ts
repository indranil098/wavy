import electron from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindowType } from '../types';

const { BrowserWindow, session, safeStorage, app } = electron;

const AUTH_PARTITION = 'wavy-auth';
const COOKIE_DOMAINS = ['.google.com', '.youtube.com', 'music.youtube.com', 'accounts.google.com', 'www.youtube.com'];

interface StoredAuth {
  /** safeStorage-encrypted cookie bundle */
  enc?: string;
  account?: { name: string; email: string; thumb: string };
}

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

/** Rebuild a Cookie header string from the captured cookies for a URL. */
function cookieHeaderFor(cookies: Electron.Cookie[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

function filterAuthCookies(all: Electron.Cookie[]): Electron.Cookie[] {
  const seen = new Set<string>();
  return all.filter((c) => {
    if (!COOKIE_DOMAINS.some((d) => c.domain === d || c.domain?.endsWith(d))) return false;
    if (seen.has(c.name)) return false;
    seen.add(c.name);
    return true;
  });
}

async function captureCookies(): Promise<string | null> {
  const ses = session.fromPartition(AUTH_PARTITION);
  const all = await ses.cookies.get({});
  const auth = filterAuthCookies(all);
  if (!auth.some((c) => c.name === 'SAPISID' || c.name === '__Secure-3PAPISID')) return null;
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

export function isAuthed(): boolean {
  return !!storedCookie();
}

/**
 * Open the real Google sign-in (music.youtube.com redirects to accounts.google.com
 * when signed out). We never touch credentials — we only watch for the SAPISID
 * cookie that appears once the user has signed in, then capture the session.
 */
export async function openAuthWindow(onDone: (ok: boolean) => void): Promise<void> {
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
  let settled = false;

  const finish = async (ok: boolean) => {
    if (settled) return;
    settled = true;
    if (ok) {
      const cookie = await captureCookies();
      if (cookie) {
        if (safeStorage.isEncryptionAvailable()) {
          data.enc = safeStorage.encryptString(cookie).toString('base64');
        }
        save();
      }
    }
    authWin?.close();
    onDone(!!ok && !!data.enc);
  };

  authWin.on('closed', () => {
    authWin = null;
    if (!settled) {
      settled = true;
      onDone(!!data.enc);
    }
  });

  // poll for the SAPISID cookie — Google sign-in SPA navigates internally
  const poll = setInterval(async () => {
    if (!authWin) {
      clearInterval(poll);
      return;
    }
    try {
      const cookie = await captureCookies();
      if (cookie) {
        clearInterval(poll);
        await finish(true);
      }
    } catch {
      /* keep polling */
    }
  }, 1200);

  await authWin.loadURL('https://music.youtube.com/');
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
