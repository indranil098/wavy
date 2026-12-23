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

function ipv4IsLocal(v4: number[]): boolean {
  const [a, b] = v4;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true; // link-local (cloud metadata lives here)
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/** Eight 16-bit groups of an IPv6 literal, or null when it does not parse. */
function ipv6Groups(input: string): number[] | null {
  let host = input.split('%')[0]; // drop a zone id if one was hand-written
  let embedded: number[] | null = null;
  if (host.includes('.')) {
    // last group spelled as dotted IPv4 (e.g. ::ffff:127.0.0.1)
    const cut = host.lastIndexOf(':');
    if (cut === -1) return null;
    embedded = ipv4Bytes(host.slice(cut + 1));
    if (!embedded) return null;
    host = host.slice(0, cut);
  }
  const parts = host.split('::');
  if (parts.length > 2) return null;
  const parse = (text: string): number[] =>
    text ? text.split(':').map((p) => (/^[0-9a-f]{1,4}$/i.test(p) ? parseInt(p, 16) : -1)) : [];
  const left = parse(parts[0] ?? '');
  const right = parts.length === 2 ? parse(parts[1] ?? '') : [];
  if ([...left, ...right].some((n) => n < 0)) return null;
  const total = left.length + right.length + (embedded ? 2 : 0);
  if (total > 8) return null;
  if (parts.length === 1 && total !== 8) return null;
  const zeros = parts.length === 2 ? 8 - total : 0;
  const groups = [...left, ...Array<number>(zeros).fill(0), ...right];
  if (embedded) {
    groups.push((embedded[0] << 8) | embedded[1], (embedded[2] << 8) | embedded[3]);
  }
  return groups.length === 8 ? groups : null;
}

/** IPv4 carried inside IPv6: ::ffff:a.b.c.d, deprecated ::a.b.c.d, NAT64 64:ff9b::/96. */
function embeddedIpv4(g: number[]): number[] | null {
  const toV4 = (): number[] => [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff];
  const zeroHigh = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0;
  if (zeroHigh && g[4] === 0 && g[5] === 0xffff) return toV4();
  if (zeroHigh && g[4] === 0 && g[5] === 0) return toV4();
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return toV4();
  }
  return null;
}

/** True for loopback, private (RFC1918), link-local, CGNAT and unspecified hosts. */
export function isLocalOrPrivateHost(hostname: string): boolean {
  // Trailing dots ("localhost.", "app.localhost.") resolve like the bare name.
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.includes(':')) {
    const g = ipv6Groups(host);
    // Fail closed: a colon host that does not parse is not a safe destination.
    if (!g) return true;
    if (g.every((n) => n === 0)) return true; // ::
    if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true; // ::1
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    const mapped = embeddedIpv4(g);
    if (mapped) return ipv4IsLocal(mapped);
    return false;
  }
  const v4 = ipv4Bytes(host);
  return v4 ? ipv4IsLocal(v4) : false;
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
