import { pathToFileURL } from 'node:url';

/**
 * Pure navigation URL predicates shared by the main-process window guards.
 * Extracted from windowGuards.ts so they can be unit-tested without Electron.
 */

/** App windows may only load the app itself (plus media/blob subresources). */
export function isAllowedAppNavigationUrl(
  urlStr: string,
  opts: { devOrigin?: string; fileRoot?: string } = {}
): boolean {
  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    return false;
  }
  if (url.protocol === 'wavy-stream:' || url.protocol === 'blob:') return true;
  const { devOrigin, fileRoot } = opts;
  if (devOrigin && urlStr.startsWith(devOrigin)) return true;
  if (url.protocol === 'file:') {
    if (!fileRoot) return false;
    const rootUrl = pathToFileURL(fileRoot).href.replace(/\/?$/, '/');
    return url.href.startsWith(rootUrl);
  }
  return false;
}

const AUTH_HOST_DOMAINS = ['google.com', 'youtube.com', 'youtu.be'];

/** The sign-in window may roam Google/YouTube over https — nowhere else. */
export function isAllowedAuthNavigationUrl(urlStr: string): boolean {
  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return AUTH_HOST_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}
