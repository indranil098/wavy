import CryptoJS from 'crypto-js';
import { artistOverlap, levenshtein, matchKey } from './lyricsUtil';

/* ------------------------------------------------------------------ types */

import type { QualityInfo } from '../../shared/types';

export interface ResolvedStream {
  url: string;
  quality: QualityInfo;
  source: 'monochrome' | 'jiosaavn' | 'youtube';
  /** 0–1 confidence that this is the requested recording */
  confidence: number;
  /** |Δ| between the candidate and the requested duration, in seconds */
  durationDelta?: number;
}

export interface StreamSource {
  id: 'monochrome' | 'jiosaavn' | 'youtube';
  name: string;
  note: string;
  resolve(track: { videoId: string; title: string; author: string; album?: string; duration?: number; isrc?: string }): Promise<ResolvedStream | null>;
}

type MatchInput = { title: string; author: string; album?: string; duration?: number; isrc?: string };

/** Below this the track is too uncertain to trust — fall through to the next source. */
export const MIN_CONFIDENCE = 0.75;
/** Duration gaps beyond this are treated as a different recording. */
const MAX_DURATION_DELTA = 10;

/* -------------------------------------------------------- circuit breaker */

/**
 * Per-host failure memory. A 429 (or 5xx) means "back off" — hammering the host
 * every 10s per track is how an IP ban happens. After two consecutive soft
 * failures the host is skipped entirely for the cooldown window instead.
 */
const BREAKER_THRESHOLD = 2;
const BREAKER_COOLDOWN_MS = 10 * 60 * 1000;
/** a hung host is retried sooner: the origin may simply be restarting */
const HANG_COOLDOWN_MS = 5 * 60 * 1000;

interface Breaker {
  failures: number;
  openUntil: number;
}

const breakers = new Map<string, Breaker>();

function breakerFor(host: string): Breaker {
  let b = breakers.get(host);
  if (!b) {
    b = { failures: 0, openUntil: 0 };
    breakers.set(host, b);
  }
  return b;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** True when the host is in cooldown and should not be touched. */
export function hostDown(url: string): boolean {
  const b = breakerFor(hostOf(url));
  if (b.openUntil > Date.now()) return true;
  // cooldown elapsed — give the host a fresh chance
  if (b.openUntil) {
    b.openUntil = 0;
    b.failures = 0;
  }
  return false;
}

/** Record an upstream status; 429/5xx trips the breaker, success resets it. */
export function noteHostResult(url: string, status: number): void {
  const host = hostOf(url);
  const b = breakerFor(host);
  if (status === 429 || status >= 500) {
    b.failures++;
    if (b.failures >= BREAKER_THRESHOLD && b.openUntil < Date.now()) {
      b.openUntil = Date.now() + BREAKER_COOLDOWN_MS;
      console.warn(`[wavy] breaker OPEN for ${host} for 10min (${status})`);
    }
  } else if (status < 400) {
    b.failures = 0;
    b.openUntil = 0;
  }
}

/**
 * Record a transport failure — timeout, reset, dead DNS.
 *
 * A host that completes the TLS handshake and then never sends a byte is worse
 * than one answering 500: every lookup burns the whole timeout while the next
 * source sits unused. A hang therefore opens the breaker on the first hit;
 * ordinary errors still need two.
 */
export function noteHostFailure(url: string, hang = false): void {
  const host = hostOf(url);
  const b = breakerFor(host);
  b.failures++;
  if ((hang || b.failures >= BREAKER_THRESHOLD) && b.openUntil < Date.now()) {
    // a hang is usually a dead origin behind a live edge, which comes back on
    // its own — retry sooner than a rate-limit ban would allow
    const cooldown = hang ? HANG_COOLDOWN_MS : BREAKER_COOLDOWN_MS;
    b.openUntil = Date.now() + cooldown;
    console.warn(`[wavy] breaker OPEN for ${host} for ${Math.round(cooldown / 60000)}min (transport)`);
  }
}

function isHang(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

/**
 * Score a candidate against the requested track on a 0–1 scale.
 * Duration is the strongest signal, then title, then artist overlap.
 * Returns null when the candidate is a different recording.
 */
export function scoreCandidate(
  cand: { title: string; artists: string; album?: string; duration?: number; isrc?: string },
  want: MatchInput
): { confidence: number; durationDelta?: number } | null {
  // ISRC identifies the exact recording — nothing else needs checking
  if (want.isrc && cand.isrc && want.isrc.toUpperCase() === cand.isrc.toUpperCase()) {
    return { confidence: 1 };
  }

  const durationDelta =
    want.duration && cand.duration ? Math.abs(want.duration - cand.duration) : undefined;
  if (durationDelta !== undefined && durationDelta > MAX_DURATION_DELTA) return null;

  const wantTitle = matchKey(want.title);
  const candTitle = matchKey(cand.title);
  const titleScore = wantTitle && candTitle
    ? wantTitle === candTitle
      ? 1
      : 1 - levenshteinRatio(wantTitle, candTitle)
    : 0.5; // missing title data is neutral, not a failure

  const overlap = artistOverlap(cand.artists, want.author);
  const artistScore = overlap === null ? 0.5 : overlap;

  // weights renormalise when duration is unknown, so the threshold still means something
  const parts: Array<{ v: number; w: number }> = [
    { v: titleScore, w: 0.45 },
    { v: artistScore, w: 0.3 }
  ];
  if (durationDelta !== undefined) {
    // within 2s is effectively identical; decays to 0 at MAX_DURATION_DELTA
    const durScore = durationDelta <= 2 ? 1 : 1 - (durationDelta - 2) / (MAX_DURATION_DELTA - 2);
    parts.push({ v: Math.max(0, durScore), w: 0.35 });
  }
  const totalWeight = parts.reduce((s, p) => s + p.w, 0);
  const confidence = parts.reduce((s, p) => s + p.v * p.w, 0) / totalWeight;

  return { confidence, durationDelta };
}

function levenshteinRatio(a: string, b: string): number {
  return levenshtein(a, b) / Math.max(a.length, b.length);
}

/** Search query: cleaned title plus the primary artist only. */
function searchQuery(track: MatchInput): string {
  const artist = track.author.split(/[,/&、]|•|\bfeat\.?\b/i)[0]?.trim() ?? '';
  const title = matchKey(track.title) || track.title;
  return artist ? `${title} ${artist}` : title;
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
    /* offline — use fallback for this call only */
  }
  // A failed probe is NOT cached: negative-caching the single fallback host for
  // an hour used to pin every resolve to one dead endpoint.
  if (bases.length) {
    monoBasesCache = { bases, ts: Date.now() };
    return bases;
  }
  // respect the breaker for the fallback host too, when it's the only option
  return [MONO_FALLBACK_BASE].filter((b) => !hostDown(b));
}

const HIRES_PCM_BITRATE = 2_116_800;

async function monochromeResolve(track: {
  videoId: string;
  title: string;
  author: string;
  album?: string;
  duration?: number;
  isrc?: string;
}): Promise<ResolvedStream | null> {
  const known = await monoBases();
  const bases = known.filter((b) => !hostDown(b));
  if (!bases.length) {
    console.log(`[wavy] mono skipped — ${known.length ? 'host in cooldown' : 'no base'}`);
    return null;
  }
  const query = searchQuery(track);
  for (const base of bases) {
    const searchUrl = `${base}/search/tracks?q=${encodeURIComponent(query)}&limit=20`;
    try {
      const res = await fetch(searchUrl, { signal: AbortSignal.timeout(10000) });
      noteHostResult(searchUrl, res.status);
      if (!res.ok) continue;
      const j = (await res.json()) as { tracks?: MonoTrack[] };
      // duration is in milliseconds here
      const scored = (j.tracks ?? [])
        .filter((t) => t.playable !== false)
        .map((t) => {
          const match = scoreCandidate(
            {
              title: t.title,
              artists: (t.artistNames ?? []).join(', '),
              duration: t.duration ? t.duration / 1000 : undefined,
              isrc: t.isrc
            },
            track
          );
          return match ? { t, ...match } : null;
        })
        .filter((c): c is { t: MonoTrack; confidence: number; durationDelta?: number } => c !== null)
        .sort((a, b) => b.confidence - a.confidence);
      const best = scored[0];
      if (!best || best.confidence < MIN_CONFIDENCE) {
        console.log(
          `[wavy] mono reject base=${base} best=${best ? best.confidence.toFixed(2) : 'none'}`
        );
        continue;
      }
      const url = `${base}/track/${best.t.id}`;
      // HEAD gives the real file size → honest sample-rate estimate
      let lossless = true;
      let bitrate: number | undefined;
      const durMs = (track.duration ?? 0) * 1000;
      try {
        const head = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10000) });
        noteHostResult(url, head.status);
        if (head.ok && durMs) {
          bitrate = (Number(head.headers.get('content-length') ?? 0) * 8 * 1000) / durMs;
          lossless = bitrate >= 600_000; // FLAC of 16/44.1 never averages below ~600kbps
        }
      } catch (err) {
        // the search answered but the file host did not — remember it
        noteHostFailure(url, isHang(err));
      }
      return {
        url,
        confidence: best.confidence,
        durationDelta: best.durationDelta,
        quality: {
          codec: 'FLAC',
          sampleRate: bitrate && bitrate > HIRES_PCM_BITRATE ? 96000 : 44100,
          bitrate: bitrate ? Math.round(bitrate / 1000) : 1000,
          kind: lossless ? 'lossless' : 'high'
        },
        source: 'monochrome'
      };
    } catch (err) {
      // hung or unreachable: open the breaker so the next track goes straight
      // to JioSaavn instead of waiting out this timeout again
      noteHostFailure(searchUrl, isHang(err));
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
  isrc?: string;
}): Promise<ResolvedStream | null> {
  try {
    if (hostDown('https://www.jiosaavn.com')) return null;
    const query = searchQuery(track);
    const res = await fetch(
      `https://www.jiosaavn.com/api.php?__call=search.getResults&q=${encodeURIComponent(query)}&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=8`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) }
    );
    noteHostResult('https://www.jiosaavn.com', res.status);
    if (!res.ok) return null;
    const j = (await res.json()) as { results?: SaavnHit[] };
    const scored = (j.results ?? [])
      .map((hit) => {
        const match = scoreCandidate(
          {
            title: hit.title,
            // `subtitle` is Saavn's artist line — previously never compared
            artists: hit.subtitle ?? '',
            duration: hit.more_info?.duration ? Number(hit.more_info.duration) : undefined
          },
          track
        );
        return match ? { hit, ...match } : null;
      })
      .filter((c): c is { hit: SaavnHit; confidence: number; durationDelta?: number } => c !== null)
      .sort((a, b) => b.confidence - a.confidence);
    for (const { hit, confidence, durationDelta } of scored) {
      if (confidence < MIN_CONFIDENCE) break;
      const enc = hit.more_info?.encrypted_media_url;
      if (!enc) continue;
      const url = decryptSaavnUrl(enc);
      if (!url) continue;
      return {
        url,
        confidence,
        durationDelta,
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
