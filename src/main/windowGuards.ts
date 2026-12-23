import { shell, type BrowserWindow as BrowserWindowType } from 'electron';
import { isAllowedAppNavigationUrl, isAllowedAuthNavigationUrl } from './navPolicy';

/**
 * Navigation policy for app windows. The preload bridge survives
 * navigations, so a compromised or stray navigation must never take a
 * trusted window to attacker content: app windows may only load the app
 * itself (the dev-server origin, the packaged renderer folder, media/blob
 * subresources), and popups are denied — https links go to the system
 * browser instead.
 */

export function openExternalHttps(url: string): void {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') void shell.openExternal(parsed.href);
  } catch {
    /* not a URL — nothing to open */
  }
}

export function isAllowedAppNavigation(urlStr: string, fileRoot?: string): boolean {
  return isAllowedAppNavigationUrl(urlStr, {
    devOrigin: process.env.ELECTRON_RENDERER_URL,
    fileRoot
  });
}

/** For windows that render the app itself (main, PiP, attest, splash). */
export function guardAppWindow(win: BrowserWindowType, fileRoot?: string): void {
  const wc = win.webContents;
  wc.on('will-navigate', (event, url) => {
    if (!isAllowedAppNavigation(url, fileRoot)) event.preventDefault();
  });
  wc.on('will-redirect', (event, url) => {
    if (!isAllowedAppNavigation(url, fileRoot)) event.preventDefault();
  });
  wc.setWindowOpenHandler(({ url }) => {
    openExternalHttps(url);
    return { action: 'deny' };
  });
  wc.on('will-attach-webview', (event) => event.preventDefault());
}

/** For windows that must roam Google/YouTube (the sign-in window). */
export function guardExternalWindow(win: BrowserWindowType): void {
  const wc = win.webContents;
  wc.on('will-navigate', (event, url) => {
    if (!isAllowedAuthNavigationUrl(url)) event.preventDefault();
  });
  wc.on('will-redirect', (event, url) => {
    if (!isAllowedAuthNavigationUrl(url)) event.preventDefault();
  });
  wc.setWindowOpenHandler(({ url }) => {
    openExternalHttps(url);
    return { action: 'deny' };
  });
  wc.on('will-attach-webview', (event) => event.preventDefault());
}
