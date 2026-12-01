/**
 * Community add-ons: small HTTP services that answer a fixed set of endpoints
 * (`/search`, `/stream/:id`, optionally `/resolve-isrc/:isrc`) and describe
 * themselves in a manifest the user pastes into Settings.
 *
 * The protocol is the Eclipse/BitChord family. Wavy never trusts an add-on with
 * playback: a resolved URL is fetched by the main-process stream proxy exactly
 * like any other source, so a hijacked reply still cannot run code.
 */

export interface AddonRef {
  id: string;
  name: string;
  /** origin plus optional path prefix; the manifest sits at `${base}/manifest.json` */
  base: string;
  enabled: boolean;
  /** values the add-on's manifest declared, sent on every request as query params */
  settings?: Record<string, string>;
}

export interface AddonManifest {
  id?: string;
  name?: string;
  version?: string;
  description?: string;
  resources?: string[];
  types?: string[];
}

/** What Settings shows after pasting an address, before anything is installed. */
export interface AddonProbe {
  ok: boolean;
  error?: string;
  addon?: AddonRef;
  manifest?: AddonManifest;
}

/**
 * Shipped preset. Resonance is the one community add-on that answers search and
 * stream with no account of its own, so a fresh install has lossless without
 * pasting anything. Settings can switch it off, and the list is the user's
 * after the first edit.
 */
export const DEFAULT_ADDONS: AddonRef[] = [
  { id: 'dev.resonance.hifi', name: 'Resonance', base: 'https://resonance.web.id', enabled: true }
];

/** Plain http is only acceptable on the user's own network, never over the wire. */
function isLocalHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

/**
 * Reduce what the user pasted — a manifest URL, a base URL, or a bare host — to
 * the base every request is built from. Returns null when it is not usable.
 */
export function normaliseAddonBase(input: string): string | null {
  let raw = (input ?? '').trim();
  if (!raw) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    const secure = url.protocol === 'https:';
    if (!secure && !(url.protocol === 'http:' && isLocalHost(url.hostname))) return null;
    const path = url.pathname.replace(/\/+$/, '').replace(/\/manifest\.json$/i, '');
    return `${url.protocol}//${url.host}${path}`;
  } catch {
    return null;
  }
}