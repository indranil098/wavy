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


/** What a working lossless CDN answers a ranged read with. */
function cdnAudio(url: string): Response {
 if (url.endsWith('.mpd')) {
 return new Response('<?xml version="1.0"?>', {
 status: 206,
 headers: { 'content-type': 'application/dash+xml' }
 });
 }
 // enough bytes for a magic sniff: fLaC + a STREAMINFO header
 return new Response(flacHead(), { status: 206, headers: { 'content-type': 'audio/flac' } });
}

/** The opening 16 bytes of a FLAC file. */
function flacHead(): Uint8Array {
 return new Uint8Array([
   0x66, 0x4c, 0x61, 0x43, 0x00, 0x00, 0x00, 0x22, 0x12, 0x00, 0x12, 0x00, 0x00, 0x00, 0x10, 0x00
 ]);
}

/** The opening 16 bytes of an MP4/M4A (AAC) file. */
function aacHead(): Uint8Array {
 return new Uint8Array([
   0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00
 ]);
}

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
 if (url.includes('cdn.test')) return cdnAudio(url);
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
    // 12 hosts, cap is 10 concurrent searches — the walk stays bounded even
    // though the searches themselves now race instead of queueing.
    const many = Array.from({ length: 12 }, (_, i) => ({
      type: 'hifi-api',
      base: 'https://p' + (i + 1) + '.test'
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
    expect(searched.length).toBe(10);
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

describe('community add-ons', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

 const ADDON = { id: 'dev.test.addon', name: 'Test', base: 'https://addon.test', enabled: true };

  async function loadWith(routes: Record<string, unknown>) {
    vi.resetModules();
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
 if (url.includes('cdn.test')) return cdnAudio(url);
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

  it('resolves a track through the add-on of a Qobuz host', async () => {
    const { mod } = await loadWith({
      'addon.test/search': {
        tracks: [
          { id: 'qo:1~INS172300194', title: 'Kesariya', artist: 'Pritam', duration: 257, isrc: 'INS172300194' }
        ]
      },
      'addon.test/stream': {
        url: 'https://cdn.test/a.flac',
        codec: 'flac',
        sampleRate: 44100,
        bitDepth: 24,
        bitrate: 1481760
      }
    });
    const r = await mod.addonResolve(
      { videoId: 'v1', title: 'Kesariya', author: 'Pritam', duration: 257, isrc: 'INS172300194' },
      [ADDON]
    );
    expect(r?.source).toBe('addon');
    expect(r?.url).toBe('https://cdn.test/a.flac');
    expect(r?.quality).toEqual({ codec: 'FLAC', sampleRate: 44100, bitrate: 1482, kind: 'lossless' });
    expect(r?.confidence).toBe(1);
  });

  it('skips an add-on whose best hit is a different recording', async () => {
    const { mod, fetchMock } = await loadWith({
      'addon.test/search': { tracks: [{ id: 'x', title: 'Some Other Song', artist: 'Nobody', duration: 120 }] }
    });
    const r = await mod.addonResolve(
      { videoId: 'v1', title: 'Kesariya', author: 'Pritam', duration: 257 },
      [ADDON]
    );
    expect(r).toBeNull();
    expect(fetchMock.mock.calls.every(([u]) => !String(u).includes('/stream/'))).toBe(true);
  });

  it('never asks a disabled add-on, and sends its settings on every request', async () => {
    const { mod, fetchMock } = await loadWith({
      'addon.test/search': {
        tracks: [{ id: 'qo:9', title: 'Kesariya', artist: 'Pritam', duration: 257 }]
      },
      'addon.test/stream': { url: 'https://cdn.test/b.flac', codec: 'flac', sampleRate: 96000, bitDepth: 24 }
    });
    const r = await mod.addonResolve(
      { videoId: 'v1', title: 'Kesariya', author: 'Pritam', duration: 257 },
      [
        { ...ADDON, base: 'https://off.test', enabled: false },
        { ...ADDON, settings: { quality: 'hires_only' } }
      ]
    );
    expect(r?.quality.sampleRate).toBe(96000);
    const urls = fetchMock.mock.calls.map(([u]) => String(u));
 const addonUrls = urls.filter((u) => u.startsWith('https://addon.test'));
    expect(urls.some((u) => u.startsWith('https://off.test'))).toBe(false);
    expect(addonUrls.every((u) => u.includes('quality=hires_only'))).toBe(true);
  });

  it('retries without a quality the add-on cannot serve', async () => {
    vi.resetModules();
    const calls: string[] = [];
    const asJson = (body: unknown): Response =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
 if (url.includes('cdn.test')) return cdnAudio(url);
        calls.push(url);
        if (url.includes('/search')) {
          return asJson({ tracks: [{ id: 'qo:1', title: 'Kesariya', artist: 'Pritam', duration: 257 }] });
        }
        if (url.includes('quality=dolby_atmos')) {
          return new Response(JSON.stringify({ error: 'quality_unavailable' }), { status: 404 });
        }
        return asJson({ url: 'https://cdn.test/c.flac', codec: 'flac', sampleRate: 44100, bitDepth: 16 });
      })
    );
    const mod = await import('../src/main/providers/streamSources');
    const r = await mod.addonResolve(
      { videoId: 'v1', title: 'Kesariya', author: 'Pritam', duration: 257 },
      [{ ...ADDON, settings: { quality: 'dolby_atmos' } }]
    );
    expect(r?.quality.codec).toBe('FLAC');
    const streamCalls = calls.filter((u) => u.includes('/stream/'));
    expect(streamCalls).toHaveLength(2);
    expect(streamCalls[0]).toContain('quality=dolby_atmos');
    expect(streamCalls[1]).not.toContain('quality=');
  });

  it('refuses an Atmos stream instead of sending silence to the player', async () => {
    const { mod } = await loadWith({
      'addon.test/search': {
        tracks: [{ id: 'qo:atmos', title: 'Kesariya', artist: 'Pritam', duration: 257 }]
      },
      'addon.test/stream': {
        url: 'https://cdn.test/atmos.mp4',
        codec: 'ec-3',
        sampleRate: 48000,
        bitDepth: 24,
        bitrate: 768000
      }
    });
    const r = await mod.addonResolve(
      { videoId: 'v1', title: 'Kesariya', author: 'Pritam', duration: 257 },
      [ADDON]
    );
    expect(r).toBeNull();
  });

});
describe('two add-ons covering for each other', () => {
 afterEach(() => {
 vi.unstubAllGlobals();
 vi.resetModules();
 });

 const TRACK = { videoId: 'v1', title: 'Kesariya', author: 'Pritam', duration: 257 };
 const A = { id: 'a', name: 'A', base: 'https://first.test', enabled: true };
 const B = { id: 'b', name: 'B', base: 'https://second.test', enabled: true };

 it('takes the second add-on when the first hands over a url that will not open', async () => {
 vi.resetModules();
 vi.stubGlobal(
 'fetch',
 vi.fn(async (input: unknown) => {
 const url = String(input);
 if (url.includes('cdn.test')) return cdnAudio(url);
 if (url.includes('first.test/search')) {
 return new Response(
 JSON.stringify({ tracks: [{ id: 'a1', title: 'Kesariya', artist: 'Pritam', duration: 257 }] }),
 { status: 200, headers: { 'content-type': 'application/json' } }
 );
 }
 if (url.includes('first.test/stream')) {
 return new Response(
 JSON.stringify({ url: 'https://dead.test/a.flac', codec: 'flac', sampleRate: 44100, bitDepth: 16 }),
 { status: 200, headers: { 'content-type': 'application/json' } }
 );
 }
 if (url.includes('second.test/search')) {
 return new Response(
 JSON.stringify({ tracks: [{ id: 'b1', title: 'Kesariya', artist: 'Pritam', duration: 257 }] }),
 { status: 200, headers: { 'content-type': 'application/json' } }
 );
 }
 if (url.includes('second.test/stream')) {
 return new Response(
 JSON.stringify({ url: 'https://cdn.test/b.flac', codec: 'flac', sampleRate: 96000, bitDepth: 24 }),
 { status: 200, headers: { 'content-type': 'application/json' } }
 );
 }
 return new Response('not found', { status: 404 });
 })
 );
 const mod = await import('../src/main/providers/streamSources');
 const r = await mod.addonResolve(TRACK, [A, B]);
 expect(r?.url).toBe('https://cdn.test/b.flac');
 expect(r?.quality.sampleRate).toBe(96000);
 });

 it('stops at a DASH manifest instead of handing the player an xml file', async () => {
 vi.resetModules();
 vi.stubGlobal(
 'fetch',
 vi.fn(async (input: unknown) => {
 const url = String(input);
 if (url.includes('cdn.test')) return cdnAudio(url);
 if (url.includes('/search')) {
 return new Response(
 JSON.stringify({ tracks: [{ id: 'x1', title: 'Kesariya', artist: 'Pritam', duration: 257 }] }),
 { status: 200, headers: { 'content-type': 'application/json' } }
 );
 }
 return new Response(
 JSON.stringify({ url: 'https://cdn.test/x.mpd', codec: 'aac', sampleRate: 44100 }),
 { status: 200, headers: { 'content-type': 'application/json' } }
 );
 })
 );
  const mod = await import('../src/main/providers/streamSources');
  const r = await mod.addonResolve(TRACK, [A]);
  expect(r).toBeNull();
  });
});

describe('the served bytes decide the tag', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('sniffs each container from its magic bytes', async () => {
    const mod = await import('../src/main/providers/streamSources');
    expect(mod.containerFromMagic(flacHead())).toBe('flac');
    expect(mod.containerFromMagic(aacHead())).toBe('aac');
    expect(mod.containerFromMagic(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('opus');
    expect(mod.containerFromMagic(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('mp3');
    expect(mod.containerFromMagic(null)).toBeNull();
  });

  it('refuses to call a lossy file a lossless master', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('/search')) {
          return new Response(
            JSON.stringify({ tracks: [{ id: 'x1', title: 'Kesariya', artist: 'Pritam', duration: 257 }] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url.includes('cdn.test/x.m4a')) {
          // the add-on claimed a 24-bit FLAC, but the file starts as MP4/AAC
          return new Response(aacHead(), { status: 206, headers: { 'content-type': 'audio/mp4' } });
        }
        // the /stream reply: a lossless claim the bytes contradict
        return new Response(
          JSON.stringify({ url: 'https://cdn.test/x.m4a', codec: 'flac', sampleRate: 44100, bitDepth: 24 }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      })
    );
    const mod = await import('../src/main/providers/streamSources');
    const r = await mod.addonResolve(
      { videoId: 'v1', title: 'Kesariya', author: 'Pritam', duration: 257 },
      [{ enabled: true, base: 'https://addon.test', name: 'Liar', kind: 'addon' } as never]
    );
    expect(r?.quality.kind).toBe('high');
    expect(r?.quality.codec).toBe('AAC');
  });

  it('promotes a FLAC file even when the add-on called it lossy', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('/search')) {
          return new Response(
            JSON.stringify({ tracks: [{ id: 'x1', title: 'Kesariya', artist: 'Pritam', duration: 257 }] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url.includes('cdn.test/x.flac')) {
          return new Response(flacHead(), { status: 206, headers: { 'content-type': 'audio/flac' } });
        }
        return new Response(
          JSON.stringify({ url: 'https://cdn.test/x.flac', codec: 'aac', sampleRate: 44100 }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      })
    );
    const mod = await import('../src/main/providers/streamSources');
    const r = await mod.addonResolve(
      { videoId: 'v1', title: 'Kesariya', author: 'Pritam', duration: 257 },
      [{ enabled: true, base: 'https://addon.test', name: 'Timid', kind: 'addon' } as never]
    );
    expect(r?.quality.kind).toBe('lossless');
    expect(r?.quality.codec).toBe('FLAC');
  });
});
