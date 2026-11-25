import CryptoJS from 'crypto-js';
import type { Track } from '../../shared/types';
import { similarity } from './lyricsUtil';

/* ------------------------------------------------------------------ types */

import type { QualityInfo } from '../../shared/types';

export interface ResolvedStream {
  url: string;
  quality: QualityInfo;
  source: 'monochrome' | 'jiosaavn' | 'youtube';
}

export interface StreamSource {
  id: 'monochrome' | 'jiosaavn' | 'youtube';
  name: string;
  note: string;
  resolve(track: { videoId: string; title: string; author: string; album?: string; duration?: number }): Promise<ResolvedStream | null>;
}

/* -------------------------------------------------------------- monochrome */

interface MonoTrack {
  id: string;
  title: string;
  artistNames?: string[];
  duration: number;
  isrc?: string;
  playable?: boolean;
  artwork?: string;
}

/** Probe-verified live hosts (spotube-plugin-lossless-sources maintains this list hourly). */
const MONO_SOURCES_URL =
  'https://raw.githubusercontent.com/kipavy/spotube-plugin-lossless-sources/main/sources.json';
const MONO_FALLBACK_BASE = 'https://tracks.monochrome.st';

let monoBasesCache: { bases: string[]; ts: number } | null = null;

async function monoBases(): Promise<string[]> {
  if (monoBasesCache && Date.now() - monoBasesCache.ts < 60 * 60 * 1000) return monoBasesCache.bases;
  const bases: string[] = [];
  try {
    const res = await fetch(MONO_SOURCES_URL, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const j = (await res.json()) as { sources?: Array<{ type: string; base: string }> };
      for (const s of j.sources ?? []) {
        if (s.type === 'monochrome' && s.base) bases.push(s.base);
      }
    }
  } catch {
    /* offline — use fallback */
  }
  if (!bases.length) bases.push(MONO_FALLBACK_BASE);
  monoBasesCache = { bases, ts: Date.now() };
  return bases;
}

const HIRES_PCM_BITRATE = 2_116_800;

async function monochromeResolve(track: {
  videoId: string;
  title: string;
  author: string;
  album?: string;
  duration?: number;
}): Promise<ResolvedStream | null> {
  const bases = await monoBases();
  const query = `${track.title} ${track.author.split(/,| & |、/)[0]}`;
  for (const base of bases) {
    try {
      const res = await fetch(`${base}/search/tracks?q=${encodeURIComponent(query)}&limit=20`, {
        signal: AbortSignal.timeout(10000)
      });
      if (!res.ok) continue;
      const j = (await res.json()) as { tracks?: MonoTrack[] };
      const durMs = (track.duration ?? 0) * 1000;
      const scored = (j.tracks ?? [])
        .filter((t) => t.playable !== false)
        .map((t) => {
          const durScore = durMs ? Math.abs(t.duration - durMs) / 1000 : 0;
          const titleScore = 1 - similarity(t.title, track.title);
          const artist = (t.artistNames ?? []).join(', ');
          const artistScore = 1 - similarity(artist, track.author);
          return { t, score: durScore + titleScore * 2 + artistScore * 1.5 };
        })
        .sort((a, b) => a.score - b.score);
      const best = scored[0];
      if (!best || best.score > 5) continue;
      const url = `${base}/track/${best.t.id}`;
      // HEAD gives the real file size → honest sample-rate estimate
      let lossless = true;
      let bitrate: number | undefined;
      try {
        const head = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10000) });
        if (head.ok && durMs) {
          bitrate = (Number(head.headers.get('content-length') ?? 0) * 8 * 1000) / durMs;
          lossless = bitrate >= 600_000; // FLAC of 16/44.1 never averages below ~600kbps
        }
      } catch {
        /* still stream it */
      }
      return {
        url,
        quality: {
          codec: 'FLAC',
          sampleRate: bitrate && bitrate > HIRES_PCM_BITRATE ? 96000 : 44100,
          bitrate: bitrate ? Math.round(bitrate / 1000) : 1000,
          kind: lossless ? 'lossless' : 'high'
        },
        source: 'monochrome'
      };
    } catch {
      /* next base */
    }
  }
  return null;
}

/* ---------------------------------------------------------------- jiosaavn */

interface SaavnHit {
  id: string;
  title: string;
  subtitle?: string;
  more_info?: {
    duration?: string;
    encrypted_media_url?: string;
    '320kbps'?: boolean;
  };
}

/** JioSaavn DES key — documented in every open JioSaavn client. */
const SAAVN_KEY = CryptoJS.enc.Utf8.parse('38346591');

function decryptSaavnUrl(encB64: string): string | null {
  try {
    const decrypted = CryptoJS.DES.decrypt(
      { ciphertext: CryptoJS.enc.Base64.parse(encB64) } as never,
      SAAVN_KEY,
      { mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.Pkcs7 }
    );
    const url = decrypted.toString(CryptoJS.enc.Utf8);
    return url.startsWith('http') ? url.replace(/_96\.mp4/, '_320.mp4') : null;
  } catch {
    return null;
  }
}

async function jiosaavnResolve(track: {
  videoId: string;
  title: string;
  author: string;
  album?: string;
  duration?: number;
}): Promise<ResolvedStream | null> {
  try {
    const query = `${track.title} ${track.author.split(/,| & |、/)[0]}`;
    const res = await fetch(
      `https://www.jiosaavn.com/api.php?__call=search.getResults&q=${encodeURIComponent(query)}&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=8`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) return null;
    const j = (await res.json()) as { results?: SaavnHit[] };
    const durS = track.duration ?? 0;
    const scored = (j.results ?? [])
      .map((hit) => {
        const dur = Number(hit.more_info?.duration ?? 0);
        const durScore = durS ? Math.abs(dur - durS) : 0;
        const titleScore = 1 - similarity(hit.title, track.title);
        return { hit, score: durScore + titleScore * 2 };
      })
      .sort((a, b) => a.score - b.score);
    for (const { hit, score } of scored) {
      if (score > 6) break;
      const enc = hit.more_info?.encrypted_media_url;
      if (!enc) continue;
      const url = decryptSaavnUrl(enc);
      if (!url) continue;
      return {
        url,
        quality: { codec: 'AAC', sampleRate: 44100, bitrate: 320, kind: 'high' },
        source: 'jiosaavn'
      };
    }
  } catch {
    /* fall through */
  }
  return null;
}

/* ---------------------------------------------------------------- registry */

export const STREAM_SOURCES: StreamSource[] = [
  { id: 'monochrome', name: 'Monochrome', note: 'lossless FLAC', resolve: monochromeResolve },
  { id: 'jiosaavn', name: 'JioSaavn', note: '320 kbps AAC', resolve: jiosaavnResolve }
];

export async function resolveFromSource(
  source: string,
  track: { videoId: string; title: string; author: string; album?: string; duration?: number }
): Promise<ResolvedStream | null> {
  if (source === 'jiosaavn') return jiosaavnResolve(track);
  if (source === 'monochrome') return monochromeResolve(track);
  return null;
}
