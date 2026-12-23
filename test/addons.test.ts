import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  defaultSettings,
  normaliseAddonBase,
  sanitiseSettingsSchema
} from '../src/shared/addons';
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

  it('installs the manifest settings with their defaults', async () => {
    stub({
      'tunable.test/manifest.json': {
        id: 'dev.tunable',
        name: 'Tunable',
        resources: ['search', 'stream'],
        settings: [
          {
            key: 'quality',
            type: 'select',
            default: 'lossless',
            options: [{ label: 'Lossless', value: 'lossless' }]
          }
        ]
      }
    });
    const probe = await probeAddon('https://tunable.test');
    expect(probe.ok).toBe(true);
    expect(probe.addon?.schema).toHaveLength(1);
    expect(probe.addon?.settings).toEqual({ quality: 'lossless' });
  });


  it('rejects a non-https address before any request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const probe = await probeAddon('http://remote.test');
    expect(probe.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects local, private and mapped-IPv6 addresses before any request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (const address of [
      'http://localhost:8080',
      'http://192.168.1.20:7000',
      'https://[::ffff:127.0.0.1]',
      'https://localhost.'
    ]) {
      const probe = await probeAddon(address);
      expect(probe.ok, address).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a manifest redirect to a private destination', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/manifest.json' } })
    );
    const probe = await probeAddon('https://redirect.test');
    expect(probe.ok).toBe(false);
    expect(probe.error).toMatch(/did not answer/i);
  });
});

describe('sanitiseSettingsSchema', () => {
  it('keeps a well-formed select and its options', () => {
    const schema = sanitiseSettingsSchema([
      {
        key: 'quality',
        type: 'select',
        label: 'Audio quality',
        default: 'lossless',
        options: [
          { label: 'Lossless', value: 'lossless' },
          { value: 'high' }
        ]
      }
    ]);
    expect(schema).toHaveLength(1);
    expect(schema[0].key).toBe('quality');
    expect(schema[0].options).toEqual([
      { label: 'Lossless', value: 'lossless' },
      { label: 'high', value: 'high' }
    ]);
    expect(defaultSettings(schema)).toEqual({ quality: 'lossless' });
  });

  it('drops a select with nothing to choose and unknown types', () => {
    const schema = sanitiseSettingsSchema([
      { key: 'empty', type: 'select', options: [] },
      { key: 'weird', type: 'color-picker' },
      { key: 'ok', type: 'text', default: 'x' }
    ]);
    expect(schema.map((s) => s.key)).toEqual(['ok']);
  });

  it('turns a boolean toggle default into a string', () => {
    const schema = sanitiseSettingsSchema([{ key: 'atmos', type: 'toggle', default: true }]);
    expect(defaultSettings(schema)).toEqual({ atmos: 'true' });
  });

  it('survives junk without throwing', () => {
    expect(sanitiseSettingsSchema(null)).toEqual([]);
    expect(sanitiseSettingsSchema('nope')).toEqual([]);
    expect(sanitiseSettingsSchema([null, 4, 'x', {}])).toEqual([]);
  });
});

