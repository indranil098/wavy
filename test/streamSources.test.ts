import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  endpointFromEntry,
  hitFromRaw,
  monoHitsFromResponse,
  monoPoolFromRegistry,
  monoSearchUrl,
  monoStreamUrl,
  normaliseDuration,
  qualityFromHit
} from '../src/main/providers/streamSources';

const REGISTRY = {
  sources: [{ type: 'hifi-api', base: 'https://live.test/' }],
  candidates: [
    { type: 'hifi-api', base: 'https://live.test' },
    { type: 'monochrome', base: 'https://tracks.test' },
    { type: 'hifi-api', base: 'https://triton.squid.wtf' },
    { type: 'nonsense' },
    { type: 'hifi-api', base: 'ftp://not-http.test' }
  ]
};

describe('monoPoolFromRegistry', () => {
  it('merges sources ahead of candidates, both dialects, deduped', () => {
    expect(monoPoolFromRegistry(REGISTRY)).toEqual([
      { base: 'https://live.test', dialect: 'hifi' },
      { base: 'https://tracks.test', dialect: 'monochrome' }
    ]);
  });

  it('drops the blocklisted host, malformed entries and non-http bases', () => {
    const bases = monoPoolFromRegistry(REGISTRY).map((e) => e.base);
    expect(bases.some((b) => b.includes('squid.wtf'))).toBe(false);
    expect(bases.some((b) => b.startsWith('ftp:'))).toBe(false);
  });

  it('sinks hosts the registry already wrote off', () => {
    const pool = monoPoolFromRegistry({
      sources: [],
      candidates: [
        { type: 'hifi-api', base: 'https://dead.test' },
        { type: 'hifi-api', base: 'https://live.test' },
        { type: 'hifi-api', base: 'https://unknown.test' }
      ],
      status: {
        'hifi-api https://dead.test': { playable: false },
        'hifi-api https://live.test': { playable: true }
      }
    });
    expect(pool.map((p) => p.base)).toEqual([
      'https://live.test',
      'https://unknown.test',
      'https://dead.test'
    ]);
  });

  it('survives a malformed registry instead of throwing', () => {
    expect(monoPoolFromRegistry(null)).toEqual([]);
    expect(monoPoolFromRegistry({ sources: 'nope' })).toEqual([]);
    expect(endpointFromEntry(undefined)).toBeNull();
  });
});

describe('dialect request shapes', () => {
  it('maps each dialect to its own search and stream endpoints', () => {
    const hifi = { base: 'https://a.test', dialect: 'hifi' as const };
    const mono = { base: 'https://b.test', dialect: 'monochrome' as const };
    expect(monoSearchUrl(hifi, 'daft punk')).toBe('https://a.test/search/?s=daft%20punk');
    expect(monoStreamUrl(hifi, '123')).toBe('https://a.test/track/?id=123&quality=LOSSLESS');
    expect(monoSearchUrl(mono, 'daft punk')).toBe(
      'https://b.test/search/tracks?q=daft%20punk&limit=20'
    );
    expect(monoStreamUrl(mono, '123')).toBe('https://b.test/track/123');
  });
});

describe('response normalisation', () => {
  it('finds the track array in every dialect wrapper', () => {
    const one = [{ id: '1' }];
    expect(monoHitsFromResponse({ tracks: one })).toEqual(one);
    expect(monoHitsFromResponse({ data: { tracks: { items: one } } })).toEqual(one);
    expect(monoHitsFromResponse({ data: { items: one } })).toEqual(one);
    expect(monoHitsFromResponse({ items: one })).toEqual(one);
    expect(monoHitsFromResponse({ nothing: true })).toEqual([]);
    expect(monoHitsFromResponse(null)).toEqual([]);
  });

  it('treats large durations as milliseconds and small ones as seconds', () => {
    expect(normaliseDuration(320_000)).toBe(320);
    expect(normaliseDuration(320)).toBe(320);
    expect(normaliseDuration('320000')).toBe(320);
    expect(normaliseDuration(0)).toBeUndefined();
    expect(normaliseDuration(undefined)).toBeUndefined();
  });

  it('reads artists from array, string list and single object', () => {
    expect(hitFromRaw({ id: 1, title: 't', artists: [{ name: 'A' }, { name: 'B' }] })?.artists).toBe('A, B');
    expect(hitFromRaw({ id: 1, title: 't', artistNames: ['A', 'B'] })?.artists).toBe('A, B');
    expect(hitFromRaw({ id: 1, title: 't', artist: { name: 'A' } })?.artists).toBe('A');
    expect(hitFromRaw({ title: 'no id' })).toBeNull();
  });
});

describe('qualityFromHit', () => {
  it('maps CD lossless to 16/44.1 FLAC', () => {
    expect(qualityFromHit({ id: '1', title: 't', artists: '', audioQuality: 'LOSSLESS' })).toEqual({
      codec: 'FLAC',
      sampleRate: 44100,
      bitrate: 1411,
      kind: 'lossless'
    });
  });

  it('maps hi-res to 24/96 FLAC — still lossless, same single source', () => {
    const q = qualityFromHit({ id: '1', title: 't', artists: '', audioQuality: 'HI_RES_LOSSLESS' });
    expect(q).toEqual({ codec: 'FLAC', sampleRate: 96000, bitrate: 4608, kind: 'lossless' });
  });

  it('trusts reported bit depth over the label', () => {
    const q = qualityFromHit({ id: '1', title: 't', artists: '', bitDepth: 24, sampleRate: 48000 });
    expect(q?.kind).toBe('lossless');
    expect(q?.sampleRate).toBe(48000);
    expect(q?.bitrate).toBe(2304);
  });

  it('keeps lossy labels honest', () => {
    expect(qualityFromHit({ id: '1', title: 't', artists: '', audioQuality: 'HIGH' })?.kind).toBe('high');
    expect(qualityFromHit({ id: '1', title: 't', artists: '', audioQuality: 'LOW' })?.kind).toBe('standard');
    expect(qualityFromHit({ id: '1', title: 't', artists: '' })).toBeNull();
  });
});

describe('the pool as one source', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function loadWith(routes: Record<string, unknown>) {
    vi.resetModules();
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      for (const key of Object.keys(routes)) {
        if (!url.includes(key)) continue;
        const route = routes[key];
        if (route instanceof Response) return route;
        return new Response(JSON.stringify(route), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return { mod: await import('../src/main/providers/streamSources'), fetchMock };
  }

  const HIT = {
    id: '42',
    title: 'One More Time',
    artists: [{ name: 'Daft Punk' }],
    duration: 320,
    audioQuality: 'LOSSLESS'
  };

  it('resolves a track through a hifi-api host', async () => {
    const { mod } = await loadWith({
      'sources.json': { sources: [{ type: 'hifi-api', base: 'https://a.test' }], candidates: [] },
      'a.test/search': { data: { tracks: { items: [HIT] } } }
    });
    const r = await mod.resolveFromSource('monochrome', {
      videoId: 'v1',
      title: 'One More Time',
      author: 'Daft Punk',
      duration: 320
    });
    expect(r?.source).toBe('monochrome');
    expect(r?.url).toBe('https://a.test/track/?id=42&quality=LOSSLESS');
    expect(r?.quality).toEqual({ codec: 'FLAC', sampleRate: 44100, bitrate: 1411, kind: 'lossless' });
    expect(r?.confidence).toBeGreaterThanOrEqual(mod.MIN_CONFIDENCE);
  });

  it('keeps looking for lossless when the first host only has a lossy copy', async () => {
    const { mod, fetchMock } = await loadWith({
      'sources.json': {
        sources: [
          { type: 'hifi-api', base: 'https://lossy.test' },
          { type: 'monochrome', base: 'https://cd.test' }
        ],
        candidates: []
      },
      'lossy.test/search': { data: { tracks: { items: [{ ...HIT, audioQuality: 'HIGH' }] } } },
      'cd.test/search': { tracks: [{ ...HIT, duration: 320_000 }] }
    });
    const r = await mod.resolveFromSource('monochrome', {
      videoId: 'v1',
      title: 'One More Time',
      author: 'Daft Punk',
      duration: 320
    });
    expect(r?.url).toContain('cd.test');
    expect(r?.quality.kind).toBe('lossless');
    // both dialects were actually asked
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('lossy.test/search/?s='))).toBe(true);
    expect(urls.some((u) => u.includes('cd.test/search/tracks?q='))).toBe(true);
  });

  it('falls back to the lossy copy when no host has lossless', async () => {
    const { mod } = await loadWith({
      'sources.json': { sources: [{ type: 'hifi-api', base: 'https://only.test' }], candidates: [] },
      'only.test/search': { data: { tracks: { items: [{ ...HIT, audioQuality: 'HIGH' }] } } }
    });
    const r = await mod.resolveFromSource('monochrome', {
      videoId: 'v1',
      title: 'One More Time',
      author: 'Daft Punk',
      duration: 320
    });
    expect(r?.url).toContain('only.test');
    expect(r?.quality.kind).toBe('high');
  });

  it('asks your own instance first, in whichever dialect it speaks', async () => {
    const { mod, fetchMock } = await loadWith({
      'sources.json': {
        sources: [{ type: 'hifi-api', base: 'https://pool.test' }],
        candidates: []
      },
      'mine.test/search/tracks': {
        tracks: [
          {
            id: 'm1',
            title: 'One More Time',
            artists: [{ name: 'Daft Punk' }],
            duration: 320000,
            audioQuality: 'LOSSLESS'
          }
        ]
      }
    });
    const r = await mod.resolveFromSource(
      'monochrome',
      { videoId: 'v1', title: 'One More Time', author: 'Daft Punk', duration: 320 },
      { losslessBase: 'https://mine.test/' }
    );
    // tried first, guessed hifi, fell through to the monochrome shape it answered
    const searched = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes('/search'));
    expect(searched[0]).toContain('mine.test');
    expect(r?.url).toBe('https://mine.test/track/m1');
    expect(r?.quality?.sampleRate).toBe(44100);
    expect(r?.source).toBe('monochrome');
  });

  it('never walks the whole dead pool in one resolve', async () => {
    const many = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((n) => ({
      type: 'hifi-api',
      base: 'https://' + n + '.test'
    }));
    const { mod, fetchMock } = await loadWith({ 'sources.json': { sources: many, candidates: [] } });
    const r = await mod.resolveFromSource('monochrome', {
      videoId: 'v1',
      title: 'One More Time',
      author: 'Daft Punk',
      duration: 320
    });
    expect(r).toBeNull();
    const searched = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes('/search/?s='));
    expect(searched.length).toBe(4);
  });

  it('returns null when every host is unreachable', async () => {
    const { mod } = await loadWith({
      'sources.json': { sources: [{ type: 'hifi-api', base: 'https://dead.test' }], candidates: [] },
      'dead.test': new Response('boom', { status: 503 })
    });
    const r = await mod.resolveFromSource('monochrome', {
      videoId: 'v1',
      title: 'One More Time',
      author: 'Daft Punk',
      duration: 320
    });
    expect(r).toBeNull();
  });
});