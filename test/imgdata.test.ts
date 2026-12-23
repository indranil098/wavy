import { describe, expect, it } from 'vitest';
import {
  allowedImageUrl,
  cacheImage,
  IMG_CACHE_MAX_CHARS,
  IMG_CACHE_MAX_ENTRIES,
  sniffImageMime
} from '../src/main/imgdata';

describe('allowedImageUrl', () => {
  it('allows https artwork hosts from the allowlist', () => {
    expect(allowedImageUrl('https://i.ytimg.com/vi/abc/hqdefault.jpg')?.hostname).toBe('i.ytimg.com');
    expect(allowedImageUrl('https://i.scdn.co/image/abc')?.hostname).toBe('i.scdn.co');
    expect(allowedImageUrl('https://yt3.googleusercontent.com/abc')?.hostname).toBe(
      'yt3.googleusercontent.com'
    );
    expect(allowedImageUrl('https://i.ytimg.com:443/vi/abc/hqdefault.jpg')?.hostname).toBe(
      'i.ytimg.com'
    );
  });

  it('refuses plain http, unknown hosts, local/private and non-http schemes', () => {
    expect(allowedImageUrl('http://i.ytimg.com/vi/abc/hqdefault.jpg')).toBeNull();
    expect(allowedImageUrl('https://images.example.test/cover.png')).toBeNull();
    expect(allowedImageUrl('https://127.0.0.1/cover.png')).toBeNull();
    expect(allowedImageUrl('https://localhost/secret.png')).toBeNull();
    expect(allowedImageUrl('https://[::ffff:127.0.0.1]/x.jpg')).toBeNull();
    expect(allowedImageUrl('file:///C:/Windows/win.ini')).toBeNull();
    expect(allowedImageUrl('data:image/png;base64,AAAA')).toBeNull();
    expect(allowedImageUrl('https://user:pass@i.ytimg.com/c.jpg')).toBeNull();
    expect(allowedImageUrl('https://i.ytimg.com:8443/c.jpg')).toBeNull();
    expect(allowedImageUrl('not a url')).toBeNull();
    expect(allowedImageUrl(undefined)).toBeNull();
  });
});

describe('cacheImage', () => {
  it('evicts the oldest entries past the entry cap', () => {
    const cache = new Map<string, string>();
    for (let i = 0; i < IMG_CACHE_MAX_ENTRIES + 5; i++) cacheImage(cache, `u${i}`, `v${i}`);
    expect(cache.size).toBe(IMG_CACHE_MAX_ENTRIES);
    expect(cache.has('u0')).toBe(false);
    expect(cache.has(`u${IMG_CACHE_MAX_ENTRIES + 4}`)).toBe(true);
  });

  it('evicts the oldest entries past the byte cap', () => {
    const cache = new Map<string, string>();
    const half = 'x'.repeat(IMG_CACHE_MAX_CHARS / 2);
    cacheImage(cache, 'a', half);
    cacheImage(cache, 'b', half);
    cacheImage(cache, 'c', 'small');
    expect(cache.has('a')).toBe(false);
    expect(cache.has('b')).toBe(true);
    expect(cache.has('c')).toBe(true);
  });

  it('never stores a single entry larger than the whole budget', () => {
    const cache = new Map<string, string>();
    cacheImage(cache, 'huge', 'y'.repeat(IMG_CACHE_MAX_CHARS + 1));
    expect(cache.size).toBe(0);
  });
});

describe('sniffImageMime', () => {
  it('recognises the common artwork formats by magic bytes', () => {
    expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(
      sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ).toBe('image/png');
    expect(sniffImageMime(new TextEncoder().encode('GIF89a....'))).toBe('image/gif');
    const webp = new Uint8Array(12);
    webp.set(new TextEncoder().encode('RIFF'), 0);
    webp.set(new TextEncoder().encode('WEBP'), 8);
    expect(sniffImageMime(webp)).toBe('image/webp');
  });

  it('rejects non-image bytes regardless of any claimed type', () => {
    expect(sniffImageMime(new TextEncoder().encode('[extensions]\nfoo=bar'))).toBeNull();
    expect(sniffImageMime(new Uint8Array([]))).toBeNull();
  });
});
