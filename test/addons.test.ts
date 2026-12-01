import { afterEach, describe, expect, it, vi } from 'vitest';
import { normaliseAddonBase } from '../src/shared/addons';
import { probeAddon } from '../src/main/addons';

describe('normaliseAddonBase', () => {
  it('accepts a manifest link and keeps the origin', () => {
    expect(normaliseAddonBase('https://resonance.web.id/manifest.json')).toBe('https://resonance.web.id');
  });

  it('keeps a path prefix and drops the trailing slash', () => {
    expect(normaliseAddonBase('https://host.test/addon/manifest.json')).toBe('https://host.test/addon');
    expect(normaliseAddonBase('https://host.test/')).toBe('https://host.test');
  });

  it('assumes https for a bare host', () => {
    expect(normaliseAddonBase('resonance.web.id')).toBe('https://resonance.web.id');
  });

  it('refuses plain http off the local network', () => {
    expect(normaliseAddonBase('http://addon.test')).toBeNull();
    expect(normaliseAddonBase('http://localhost:8080/manifest.json')).toBe('http://localhost:8080');
    expect(normaliseAddonBase('http://192.168.1.20:7000')).toBe('http://192.168.1.20:7000');
  });

  it('rejects nonsense instead of throwing', () => {
    expect(normaliseAddonBase('')).toBeNull();
    expect(normaliseAddonBase('not a url')).toBeNull();
    expect(normaliseAddonBase('ftp://host.test')).toBeNull();
  });
});

describe('probeAddon', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stub(routes: Record<string, unknown>): void {
    vi.stubGlobal('fetch', async (input: unknown) => {
      const url = String(input);
      for (const key of Object.keys(routes)) {
        if (!url.includes(key)) continue;
        const route = routes[key];
        if (route instanceof Response) return route;
        return new Response(JSON.stringify(route), { status: 200 });
      }
      return new Response('nope', { status: 404 });
    });
  }

  it('installs a manifest that declares search and stream', async () => {
    stub({
      'resonance.test/manifest.json': {
        id: 'dev.resonance.hifi',
        name: 'Resonance',
        version: '3.0.0',
        resources: ['search', 'stream', 'isrc']
      }
    });
    const probe = await probeAddon('https://resonance.test/manifest.json');
    expect(probe.ok).toBe(true);
    expect(probe.addon).toEqual({
      id: 'dev.resonance.hifi',
      name: 'Resonance',
      base: 'https://resonance.test',
      enabled: true
    });
    expect(probe.manifest?.resources).toEqual(['search', 'stream', 'isrc']);
  });

  it('explains a missing manifest instead of installing nothing', async () => {
    stub({});
    const probe = await probeAddon('https://empty.test');
    expect(probe.ok).toBe(false);
    expect(probe.error).toMatch(/manifest/i);
  });

  it('rejects a manifest that cannot search or stream', async () => {
    stub({ 'catalog.test/manifest.json': { id: 'x', resources: ['catalog'] } });
    const probe = await probeAddon('https://catalog.test');
    expect(probe.ok).toBe(false);
    expect(probe.error).toMatch(/neither search nor stream/i);
  });

  it('rejects a non-https address before any request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const probe = await probeAddon('http://remote.test');
    expect(probe.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
