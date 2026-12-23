import { net } from 'electron';
import { isLocalOrPrivateHost } from './egress';

/**
 * `wavy:imgdata` fetches remote artwork in main so the renderer can read
 * canvas pixels without CORS. That makes the URL a fetch primitive, so it
 * gets the same discipline as every other egress path — stricter, because
 * artwork hosts have no business on non-standard ports:
 *
 *  - https to a known artwork host only (never loopback/private/link-local,
 *    never embedded credentials, standard port 443 only), re-checked on every
 *    redirect hop;
 *  - response capped (artwork is kilobytes; 8 MB is generous) and the
 *    bytes must sniff as a real image — the Content-Type header is ignored.
 */

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/** Artwork hosts the renderer may load (the app CSP's img-src plus Spotify art). */
const ARTWORK_HOSTS = new Set([
  'i.ytimg.com',
  'i9.ytimg.com',
  'yt3.googleusercontent.com',
  'yt3.ggpht.com',
  'lh3.googleusercontent.com',
  'ytc.ggpht.com',
  'www.gstatic.com',
  'music.youtube.com',
  'i.scdn.co',
  'mosaic.scdn.co',
  'image-cdn-ak.spotifycdn.com',
  'image-cdn-fa.spotifycdn.com'
]);

export function allowedImageUrl(input: unknown): URL | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;
  if (!ARTWORK_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (isLocalOrPrivateHost(url.hostname)) return null;
  return url;
}

/** Bounded cache for the data URLs `wavy:imgdata` hands to the renderer. */
export const IMG_CACHE_MAX_ENTRIES = 200;
export const IMG_CACHE_MAX_CHARS = 16 * 1024 * 1024;

/** Insert into the image cache, evicting oldest entries to stay under both caps. */
export function cacheImage(cache: Map<string, string>, url: string, value: string): void {
  if (value.length > IMG_CACHE_MAX_CHARS) return; // never hold one oversized entry
  if (cache.has(url)) cache.delete(url);
  cache.set(url, value);
  let total = 0;
  for (const v of cache.values()) total += v.length;
  while ((cache.size > IMG_CACHE_MAX_ENTRIES || total > IMG_CACHE_MAX_CHARS) && cache.size > 1) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    const removed = cache.get(oldest) ?? '';
    cache.delete(oldest);
    total -= removed.length;
  }
}

/** Magic-byte sniff: the declared Content-Type of remote bytes means nothing. */
export function sniffImageMime(buf: Uint8Array): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.length >= 6) {
    const gif = String.fromCharCode(buf[0], buf[1], buf[2], buf[3], buf[4], buf[5]);
    if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif';
  }
  if (
    buf.length >= 12 &&
    String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) === 'RIFF' &&
    String.fromCharCode(buf[8], buf[9], buf[10], buf[11]) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (
    buf.length >= 12 &&
    String.fromCharCode(buf[4], buf[5], buf[6], buf[7]) === 'ftyp' &&
    ['avif', 'avis'].includes(String.fromCharCode(buf[8], buf[9], buf[10], buf[11]))
  ) {
    return 'image/avif';
  }
  return null;
}

/** Fetch artwork under the policy above; resolves to a `data:` URL. */
export async function fetchImageDataUrl(input: unknown): Promise<string> {
  let url = allowedImageUrl(input);
  if (!url) throw new Error('imgdata: url not allowed');

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const res = await net.fetch(url.href, { redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) throw new Error(`imgdata ${res.status}`);
      const next = allowedImageUrl(new URL(location, url).href);
      if (!next) throw new Error('imgdata: redirect not allowed');
      url = next;
      continue;
    }
    if (!res.ok) throw new Error(`imgdata ${res.status}`);
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
      throw new Error('imgdata: image too large');
    }
    const parts: Buffer[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    if (!reader) throw new Error('imgdata: empty response');
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      total += value.length;
      if (total > MAX_IMAGE_BYTES) throw new Error('imgdata: image too large');
      parts.push(Buffer.from(value));
    }
    const buf = Buffer.concat(parts, total);
    const mime = sniffImageMime(buf);
    if (!mime) throw new Error('imgdata: not an image');
    return `data:${mime};base64,${buf.toString('base64')}`;
  }
  throw new Error('imgdata: too many redirects');
}
