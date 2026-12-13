/**
 * The one egress policy for every remote base main fetches from on behalf
 * of the renderer or a user setting (lossless pool, custom source, add-on
 * bases, stream reply URLs).
 *
 * Rules, fail-closed:
 *  - https only, standard port only, no embedded credentials;
 *  - never loopback / private / link-local / CGNAT destinations — a base
 *    that points at the user's own machine or LAN turns every search into
 *    an SSRF against it (the local dev exception below is opt-in);
 *  - http loopback is allowed ONLY with WAVY_ALLOW_LOCAL_SOURCES=1, for
 *    running a local source server during development.
 *
 * This is a URL-shape policy, not DNS resolution: it stops the obvious
 * `http://127.0.0.1:9222/…` and `http://192.168.…` bases. A public name
 * that resolves to a private address (rebinding) is a deeper fight that
 * needs a resolving fetch wrapper; main's fetchers all funnel through the
 * bases and reply URLs checked here, which is where the audit found the
 * reachable surface.
 */

export function localSourcesAllowed(): boolean {
  return process.env.WAVY_ALLOW_LOCAL_SOURCES === '1';
}

function ipv4Bytes(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

/** True for loopback, private (RFC1918), link-local, CGNAT and unspecified hosts. */
export function isLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '::') return true;
  // IPv6 unique-local (fc00::/7) and link-local (fe80::/10)
  if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) return true;
  const v4 = ipv4Bytes(host);
  if (!v4) return false;
  const [a, b] = v4;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true; // link-local (cloud metadata lives here)
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function parseAllowed(input: unknown): URL | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const local = isLocalOrPrivateHost(url.hostname);
  if (url.protocol === 'https:') {
    if (local) return null;
    if (url.port && url.port !== '443') return null;
    return url;
  }
  if (url.protocol === 'http:' && local && localSourcesAllowed()) {
    // explicit developer opt-in: a local source server on this machine
    return url;
  }
  return null;
}

/**
 * Normalise a configured base URL ("https://pool.example/") or return null
 * when it violates the egress policy. Returned without a trailing slash.
 */
export function normaliseEgressBase(input: unknown): string | null {
  const url = parseAllowed(input);
  if (!url) return null;
  return url.href.replace(/\/+$/, '');
}

/** True when a URL a remote source handed back is safe for main to fetch. */
export function isAllowedReplyUrl(input: unknown): boolean {
  return parseAllowed(input) !== null;
}
