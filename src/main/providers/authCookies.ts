/**
 * Cookie rules for the Google sign-in window.
 *
 * These live apart from auth.ts (which needs Electron) so they can be tested.
 * The sign-in bug they fix was a rule about cookie names and domains, not
 * about windows: accounts.google.com writes SAPISID seconds before the
 * redirect to YouTube writes its own copy, and treating that first copy as a
 * finished sign-in is what produced a "connected" account with no session.
 */

export interface AuthCookieLike {
  name: string;
  value: string;
  domain?: string;
}

const ALLOWED_DOMAINS = [
  '.google.com',
  '.youtube.com',
  'music.youtube.com',
  'accounts.google.com',
  'www.youtube.com'
];

/** Domains YouTube itself sends the cookie to. */
export function isYouTubeDomain(domain?: string): boolean {
  return (
    !!domain &&
    (domain === 'youtube.com' || domain === '.youtube.com' || domain.endsWith('.youtube.com'))
  );
}

/**
 * Keep only the cookies that matter for the session, and prefer YouTube's
 * copies: the same names exist on .google.com with different values, and
 * SAPISID must be the one YouTube actually validates.
 */
export function filterAuthCookies<T extends AuthCookieLike>(all: T[]): T[] {
  const rank = (c: AuthCookieLike) => (c.domain === '.youtube.com' ? 0 : 1);
  const sorted = [...all].sort((a, b) => rank(a) - rank(b));
  const seen = new Set<string>();
  return sorted.filter((c) => {
    if (!ALLOWED_DOMAINS.some((d) => c.domain === d || c.domain?.endsWith(d))) return false;
    if (seen.has(c.name)) return false;
    seen.add(c.name);
    return true;
  });
}

/**
 * A YouTube session, not merely a Google login.
 *
 * Google sets SAPISID on .google.com as soon as the password/2FA step
 * completes; YouTube is only signed in once the redirect has written its own
 * set on .youtube.com. The earlier check only asked whether *any* SAPISID
 * existed, so it could close the window mid-redirect and store a bundle that
 * YouTube treated as anonymous.
 */
export function hasYouTubeSession(cookies: AuthCookieLike[]): boolean {
  return cookies.some(
    (c) => (c.name === 'SAPISID' || c.name === '__Secure-3PAPISID') && isYouTubeDomain(c.domain)
  );
}

export function cookieHeaderFor(cookies: AuthCookieLike[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}
