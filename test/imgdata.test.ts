import { describe, expect, it } from 'vitest';
import { allowedImageUrl, sniffImageMime } from '../src/main/imgdata';

describe('allowedImageUrl', () => {
  it('allows public http/https artwork hosts', () => {
    expect(allowedImageUrl('https://i.ytimg.com/vi/abc/hqdefault.jpg')?.hostname).toBe('i.ytimg.com');
    expect(allowedImageUrl('http://images.example.test/cover.png')?.hostname).toBe('images.example.test');
  });

  it('refuses local and private destinations', () => {
    expect(allowedImageUrl('http://127.0.0.1:9222/json/version')).toBeNull();
    expect(allowedImageUrl('http://localhost:5173/secret.png')).toBeNull();
    expect(allowedImageUrl('http://192.168.1.20/cover.jpg')).toBeNull();
    expect(allowedImageUrl('http://169.254.169.254/latest/meta-data')).toBeNull();
    expect(allowedImageUrl('https://[::1]/cover.jpg')).toBeNull();
  });

  it('refuses non-http schemes, credentials and odd ports', () => {
    expect(allowedImageUrl('file:///C:/Windows/win.ini')).toBeNull();
    expect(allowedImageUrl('data:image/png;base64,AAAA')).toBeNull();
    expect(allowedImageUrl('https://user:pass@images.example.test/c.jpg')).toBeNull();
    expect(allowedImageUrl('https://images.example.test:8443/c.jpg')).toBeNull();
    expect(allowedImageUrl('not a url')).toBeNull();
    expect(allowedImageUrl(undefined)).toBeNull();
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
