import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isAllowedAppNavigationUrl, isAllowedAuthNavigationUrl } from '../src/main/navPolicy';

describe('app navigation policy', () => {
  const root = path.resolve('app-renderer');
  const rootUrl = pathToFileURL(root).href;

  it('allows the app folder, media scheme, blobs and the dev origin', () => {
    expect(isAllowedAppNavigationUrl(`${rootUrl}/index.html`, { fileRoot: root })).toBe(true);
    expect(isAllowedAppNavigationUrl(`${rootUrl}/pip.html`, { fileRoot: root })).toBe(true);
    expect(isAllowedAppNavigationUrl('wavy-stream://s/abc')).toBe(true);
    expect(isAllowedAppNavigationUrl('blob:null/xyz')).toBe(true);
    expect(
      isAllowedAppNavigationUrl('http://127.0.0.1:5173/index.html', {
        devOrigin: 'http://127.0.0.1:5173'
      })
    ).toBe(true);
  });

  it('blocks remote pages, sibling paths and file: outside the renderer root', () => {
    expect(isAllowedAppNavigationUrl('https://example.com')).toBe(false);
    expect(isAllowedAppNavigationUrl(`${rootUrl}/index.html`)).toBe(false); // no root given
    expect(
      isAllowedAppNavigationUrl(pathToFileURL(path.resolve('app-secret.txt')).href, {
        fileRoot: root
      })
    ).toBe(false);
    expect(isAllowedAppNavigationUrl('data:text/html,hi')).toBe(false);
    expect(isAllowedAppNavigationUrl('not a url')).toBe(false);
  });
});

describe('auth window navigation policy', () => {
  it('allows https Google and YouTube hosts', () => {
    for (const u of [
      'https://accounts.google.com/signin',
      'https://music.youtube.com/',
      'https://consent.youtube.com/x',
      'https://www.youtube.com/signin',
      'https://youtu.be/x',
      'https://google.com/'
    ]) {
      expect(isAllowedAuthNavigationUrl(u), u).toBe(true);
    }
  });

  it('refuses other hosts, lookalikes and non-https schemes', () => {
    for (const u of [
      'http://music.youtube.com/',
      'https://evilgoogle.com/',
      'https://google.com.evil.test/',
      'https://accounts.google.com.evil.test/',
      'https://example.com/',
      'javascript:alert(1)',
      'not a url'
    ]) {
      expect(isAllowedAuthNavigationUrl(u), u).toBe(false);
    }
  });
});
