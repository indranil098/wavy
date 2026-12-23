import CryptoJS from 'crypto-js';
import { artistOverlap, levenshtein, matchKey } from './lyricsUtil';

/* ------------------------------------------------------------------ types */

import type { QualityInfo } from '../../shared/types';
import type { AddonRef } from '../../shared/addons';
import { DEFAULT_ADDONS } from '../../shared/addons';
import { isAllowedReplyUrl, normaliseEgressBase } from '../egress';
import { fetchChecked, readJsonCapped, readPrefix } from '../http';

export interface ResolvedStream {
  url: string;
  quality: QualityInfo;
  source: 'monochrome' | 'jiosaavn' | 'addon' | 'youtube';
  /** 0–1 confidence that this is the requested recording */
  confidence: number;
  /** |Δ| between the candidate and the requested duration, in seconds */
  durationDelta?: number;
}

export interface StreamSource {
  id: 'monochrome' | 'jiosaavn' | 'addon' | 'youtube';
  name: string;
  note: string;
  resolve(track: { videoId: string; title: string; author: string; album?: string; duration?: number; isrc?: string }): Promise<ResolvedStream | null>;
}

type MatchInput = { title: string; author: string; album?: string; duration?: number; isrc?: string };

/** Below this the track is too uncertain to trust — fall through to the next source. */
export const MIN_CONFIDENCE = 0.75;
/** Duration gaps beyond this are treated as a different recording. */
const MAX_DURATION_DELTA = 10;

/** Remote JSON for one add-on or the registry is small — cap what a host can make main buffer. */
const ADDON_JSON_MAX_BYTES = 1024 * 1024;
const REGISTRY_JSON_MAX_BYTES = 4 * 1024 * 1024;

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
 * A host that never sends a byte burns the whole timeout on every lookup, so a
 * hang gets a shorter cooldown. It still needs two strikes: one slow response
 * (a cold upstream cache) must not switch a configured instance off for minutes.
 */
export function noteHostFailure(url: string, hang = false): void {
  const host = hostOf(url);
  const b = breakerFor(host);
  b.failures++;
  if (b.failures >= BREAKER_THRESHOLD && b.openUntil < Date.now()) {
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

/**
 * The lossless pool is one logical source but two API dialects:
 *
 *  - `monochrome` — tracks.monochrome.st, the shape this file spoke first:
 *      GET /search/tracks?q=…   → { tracks: [{ id, duration: ms }] }
 *      GET /track/:id
 *  - `hifi` — every community instance (hifi-api):
 *      GET /search/?s=…         → { data: { tracks: { items: [{ id, duration: s }] } } }
 *      GET /track/?id=…&quality=LOSSLESS
 *
 * The UI shows them as a single "Lossless" source; the dialect only decides how
 * a request is shaped and how a hit is read.
 */
export type MonoDialect = 'monochrome' | 'hifi';

export interface MonoEndpoint {
  base: string;
  dialect: MonoDialect;
  /** a user-supplied host — we cannot know which dialect it speaks, so try both */
  auto?: boolean;
}

/** Probe-verified live hosts (spotube-plugin-lossless-sources maintains this list hourly). */
const MONO_SOURCES_URL =
  'https://raw.githubusercontent.com/kipavy/spotube-plugin-lossless-sources/main/sources.json';

/**
 * Last resort when the registry answers with nothing usable. Only the original
 * host is baked in — the community pool rotates far too fast to hardcode.
 */
export const MONO_FALLBACK_ENDPOINTS: MonoEndpoint[] = [
  { base: 'https://tracks.monochrome.st', dialect: 'monochrome' }
];

/** Monochrome's own client filters these out (storage.js `isBlockedInstance`), so a registry entry is not an endorsement. */
const MONO_BLOCKED = /\.squid\.wtf$/i;

/** Read one registry entry: `{ type: 'monochrome' | 'hifi-api', base }`. */
export function endpointFromEntry(entry: unknown): MonoEndpoint | null {
  if (!entry || typeof entry !== 'object') return null;
  const e = entry as { type?: unknown; base?: unknown };
  if (typeof e.base !== 'string') return null;
  // One egress policy for every base main will fetch: public https hosts
  // only (http loopback needs the explicit dev opt-in in ../egress).
  const base = normaliseEgressBase(e.base);
  if (!base) return null;
  if (MONO_BLOCKED.test(new URL(base).hostname)) return null;
  return { base, dialect: e.type === 'monochrome' ? 'monochrome' : 'hifi' };
}

/**
 * Merge the registry's `sources` (probe-verified, preference order) ahead of its
 * `candidates`, both dialects included, deduped by base. The old filter kept only
 * `type === 'monochrome'` — currently an empty list upstream, which left every
 * resolve pinned to one host that answers 522.
 */
/**
 * The registry's own probe verdicts: `status: { "hifi-api https://host": { playable } }`.
 * Hosts it has already failed are pushed to the back rather than each costing a
 * 6s timeout on the way to one that works.
 */
export function registryHealth(data: unknown): Map<string, boolean> {
  const health = new Map<string, boolean>();
  const status = (data as { status?: Record<string, unknown> } | null)?.status;
  if (!status || typeof status !== 'object') return health;
  for (const [key, value] of Object.entries(status)) {
    const space = key.indexOf(' ');
    if (space < 0) continue;
    const base = key.slice(space + 1).trim().replace(/\/+$/, '');
    if (!base) continue;
    health.set(base, (value as { playable?: unknown } | null)?.playable === true);
  }
  return health;
}

export function monoPoolFromRegistry(data: unknown): MonoEndpoint[] {
  const d = data as { sources?: unknown; candidates?: unknown } | null;
  const health = registryHealth(data);
  const pool: MonoEndpoint[] = [];
  const seen = new Set<string>();
  for (const list of [d?.sources, d?.candidates]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const ep = endpointFromEntry(entry);
      if (!ep || seen.has(ep.base)) continue;
      seen.add(ep.base);
      pool.push(ep);
    }
  }
  // stable partition: hosts the upstream probe verified come first, hosts it has
  // already written off go last. Order within each group is the registry's own.
  const rank = (ep: MonoEndpoint): number => (health.get(ep.base) === false ? 1 : 0);
  return pool.sort((a, b) => rank(a) - rank(b));
}

let monoPoolCache: { endpoints: MonoEndpoint[]; ts: number } | null = null;

/**
 * The registry pool with the user's own instance — when configured — pinned to
 * the front: that is the one host they can actually keep alive, so it should not
 * queue behind twenty community hosts.
 */
async function monoEndpoints(customBase?: string): Promise<MonoEndpoint[]> {
  const pool = await basePool();
  const custom = customBase ? endpointFromEntry({ type: 'hifi', base: customBase }) : null;
  if (!custom) return pool;
  return [{ ...custom, auto: true }, ...pool.filter((ep) => ep.base !== custom.base)];
}

async function basePool(): Promise<MonoEndpoint[]> {
  if (monoPoolCache && Date.now() - monoPoolCache.ts < 60 * 60 * 1000) {
    return monoPoolCache.endpoints;
  }
  try {
    const res = await fetchChecked(MONO_SOURCES_URL, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const pool = monoPoolFromRegistry(await readJsonCapped(res, REGISTRY_JSON_MAX_BYTES));
      if (pool.length) {
        monoPoolCache = { endpoints: pool, ts: Date.now() };
        return pool;
      }
    }
  } catch {
    /* offline — fall through to the static host */
  }
  // A failed probe is NOT cached: negative-caching the single fallback host for
  // an hour used to pin every resolve to one dead endpoint.
  return MONO_FALLBACK_ENDPOINTS.filter((ep) => !hostDown(ep.base));
}

const HIRES_PCM_BITRATE = 2_116_800;
/**
 * A pool this size is mostly dead at any moment, and every dead host costs a
 * full timeout. The walk is capped, but the searches run concurrently: four
 * sequential timeouts used to burn the whole upgrade window on hosts that
 * were never going to answer, while a live host sat tenth in the list.
 * The breaker opens the failures, so the next track starts further down.
 */
const MAX_HOSTS_PER_RESOLVE = 10;

/** A search hit, normalised across dialects. */
export interface MonoHit {
  id: string;
  title: string;
  artists: string;
  /** seconds — ms and s both land here */
  duration?: number;
  isrc?: string;
  /** hifi-api passes TIDAL's label through: LOSSLESS / HI_RES_LOSSLESS / HIGH / LOW */
  audioQuality?: string;
  bitDepth?: number;
  sampleRate?: number;
  playable?: boolean;
}

export function monoSearchUrl(ep: MonoEndpoint, query: string): string {
  const q = encodeURIComponent(query);
  return ep.dialect === 'hifi'
    ? `${ep.base}/search/?s=${q}`
    : `${ep.base}/search/tracks?q=${q}&limit=20`;
}

export function monoStreamUrl(ep: MonoEndpoint, id: string): string {
  return ep.dialect === 'hifi'
    ? `${ep.base}/track/?id=${encodeURIComponent(id)}&quality=LOSSLESS`
    : `${ep.base}/track/${encodeURIComponent(id)}`;
}

type RawHit = Record<string, unknown>;

/** Find the track array wherever the dialect buried it. */
export function monoHitsFromResponse(body: unknown): RawHit[] {
  const b = (body ?? {}) as RawHit;
  const data = (b.data ?? {}) as RawHit;
  const lists = [
    (data.tracks as RawHit | undefined)?.items,
    (b.tracks as RawHit | undefined)?.items,
    data.items,
    b.items,
    b.tracks,
    data.tracks
  ];
  for (const list of lists) if (Array.isArray(list)) return list as RawHit[];
  return [];
}

/**
 * Milliseconds on the monochrome dialect, seconds on hifi. No single track runs
 * an hour, so the magnitude says which unit arrived.
 */
export function normaliseDuration(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return n > 3600 ? n / 1000 : n;
}

function artistLine(raw: RawHit): string {
  const artists = raw.artists;
  if (Array.isArray(artists)) {
    return artists
      .map((a) => (typeof a === 'string' ? a : String((a as RawHit | null)?.name ?? '')))
      .filter(Boolean)
      .join(', ');
  }
  if (Array.isArray(raw.artistNames)) return raw.artistNames.map(String).join(', ');
  const single = raw.artist as RawHit | undefined;
  return typeof single?.name === 'string' ? single.name : '';
}

export function hitFromRaw(raw: RawHit): MonoHit | null {
  const id = raw.id === undefined || raw.id === null ? '' : String(raw.id);
  if (!id) return null;
  return {
    id,
    title: String(raw.title ?? ''),
    artists: artistLine(raw),
    duration: normaliseDuration(raw.duration),
    isrc: typeof raw.isrc === 'string' ? raw.isrc : undefined,
    audioQuality: typeof raw.audioQuality === 'string' ? raw.audioQuality : undefined,
    bitDepth: typeof raw.bitDepth === 'number' ? raw.bitDepth : undefined,
    sampleRate: typeof raw.sampleRate === 'number' ? raw.sampleRate : undefined,
    playable: raw.playable !== false
  };
}

/** FLAC's honest average ceiling: 2 channels × depth × rate. */
function flacBitrate(depth: number, rate: number): number {
  return Math.round((depth * rate * 2) / 1000);
}

/**
 * CD (16/44.1) and hi-res (24/96) both map to `lossless`: this is one source, so
 * the best master available wins instead of a second tier appearing in the UI.
 */
export function qualityFromHit(hit: MonoHit): QualityInfo | null {
  const label = (hit.audioQuality ?? '').toUpperCase();
  const hiRes = label.includes('HI_RES') || label.includes('HIRES') || (hit.bitDepth ?? 0) >= 24;
  const depth = hit.bitDepth ?? (hiRes ? 24 : 16);
  const rate = hit.sampleRate ?? (hiRes ? 96000 : 44100);
  if (label.includes('LOSSLESS') || hit.bitDepth) {
    return { codec: 'FLAC', sampleRate: rate, bitrate: flacBitrate(depth, rate), kind: 'lossless' };
  }
  if (label.includes('HIGH')) return { codec: 'AAC', sampleRate: 44100, bitrate: 320, kind: 'high' };
  if (label.includes('LOW')) return { codec: 'AAC', sampleRate: 44100, bitrate: 96, kind: 'standard' };
  return null; // not reported — the byte probe decides
}

/** Tie-break between equally confident hits: prefer the better master. */
function qualityRank(hit: MonoHit): number {
  const label = (hit.audioQuality ?? '').toUpperCase();
  if (label.includes('HI_RES') || (hit.bitDepth ?? 0) >= 24) return 3;
  if (label.includes('LOSSLESS') || hit.bitDepth) return 2;
  if (label.includes('HIGH')) return 1;
  return 0;
}

/**
 * Byte probe for hosts that do not report the master's depth. HEAD gives the
 * real file size, which over a known duration is an honest average bit-rate.
 * A 405/501 only means HEAD is unimplemented — not that the file is missing.
 *
 * The container is sniffed from the opening bytes, not inferred from the
 * bitrate: an AAC file can average over 600 kbps and a quiet FLAC can sit
 * under it, so a size guess alone used to tag lossy masters "FLAC · lossless".
 */
async function probeQuality(
  url: string,
  durationSec: number
): Promise<{
  quality: QualityInfo;
  dead: boolean;
  container: 'flac' | 'wav' | 'aac' | 'opus' | 'mp3' | 'ogg' | null;
  /** average file bitrate measured from the real size — the honest kbps */
  measuredBitrateKbps?: number;
}> {
  let bitrateBps: number | undefined;
  let dead = false;
  let magic: Uint8Array | null = null;

  // The opening bytes are the only trustworthy statement of the format.
  try {
    const head = await fetchChecked(url, {
      headers: { Range: 'bytes=0-15' },
      signal: AbortSignal.timeout(6000)
    });
    noteHostResult(url, head.status);
    if (!head.ok && head.status !== 405 && head.status !== 501 && head.status !== 416) dead = true;
    if (head.ok) {
      // A host may ignore Range — read the magic prefix, never the whole file.
      magic = await readPrefix(head, 64);
      // A ranged answer states the whole file only in Content-Range; without it
      // the length is just this slice and would read as a nonsense bitrate.
      const range = head.headers.get('content-range') ?? '';
      const total = Number(range.split('/')[1] ?? 0);
      if (durationSec > 0 && total > 0) bitrateBps = (total * 8) / durationSec;
    }
  } catch (err) {
    // the search answered but the file host did not — remember it, but still
    // hand the stream over: a sniff failure says nothing about the ranged GET
    noteHostFailure(url, isHang(err));
  }

  const container = containerFromMagic(magic);
  // FLAC of 16/44.1 never averages below ~600 kbps
  const sizeHintsLossless = (bitrateBps ?? 0) >= 600_000;
  const lossless =
    container === 'flac' || container === 'wav'
      ? true
      : // Ogg here is Vorbis/Opus — this app never serves Ogg FLAC, so it is lossy
        container !== null
        ? false
        : sizeHintsLossless;

  return {
    dead,
    container,
    measuredBitrateKbps: bitrateBps ? Math.round(bitrateBps / 1000) : undefined,
    quality: {
      codec: lossless ? 'FLAC' : container === 'mp3' ? 'MP3' : container === 'ogg' ? 'OPUS' : 'AAC',
      sampleRate: (bitrateBps ?? 0) > HIRES_PCM_BITRATE ? 96000 : 44100,
      bitrate: bitrateBps ? Math.round(bitrateBps / 1000) : lossless ? 1000 : 320,
      kind: lossless ? 'lossless' : 'high'
    }
  };
}

/** Container from magic bytes — the same signatures the stream proxy sniffs. */
export function containerFromMagic(b: Uint8Array | null): 'flac' | 'wav' | 'aac' | 'opus' | 'mp3' | 'ogg' | null {
  if (!b || b.length < 12) return null;
  if (b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return 'flac';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'wav';
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'ogg';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'aac';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'opus';
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'mp3';
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3';
  return null;
}

/**
 * Ask one host for matches in its own dialect. A user-supplied instance is
 * retried in the other dialect when the first cannot answer in that shape —
 * nothing tells us in advance which API a private host runs.
 */
async function searchHost(
  ep: MonoEndpoint,
  query: string
): Promise<{ hits: MonoHit[]; dialect: MonoDialect } | null> {
  const attempt = async (
    dialect: MonoDialect
  ): Promise<{ hits: MonoHit[]; dialect: MonoDialect } | null> => {
    const url = monoSearchUrl({ base: ep.base, dialect }, query);
    try {
      const res = await fetchChecked(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6000)
      });
      noteHostResult(url, res.status);
      if (!res.ok) {
        console.log(`[wavy] lossless ${hostOf(ep.base)} [${dialect}] search=${res.status}`);
        return null;
      }
      const body: unknown = await readJsonCapped(res, REGISTRY_JSON_MAX_BYTES).catch(() => null);
      if (body === null) {
        // an HTML page instead of JSON: this host speaks the other dialect
        console.log(`[wavy] lossless ${hostOf(ep.base)} [${dialect}] not-json`);
        return null;
      }
      const hits = monoHitsFromResponse(body)
        .map(hitFromRaw)
        .filter((h): h is MonoHit => h !== null && h.playable !== false);
      return { hits, dialect };
    } catch (err) {
      // hung or unreachable: open the breaker so the next track goes straight
      // to JioSaavn instead of waiting out this timeout again
      noteHostFailure(url, isHang(err));
      return null;
    }
  };

  const first = await attempt(ep.dialect);
  if (first || !ep.auto) return first;
  return attempt(ep.dialect === 'hifi' ? 'monochrome' : 'hifi');
}

/**
 * One source, many hosts: walk the pool in preference order and take the first
 * confident match. An instance holding only a lossy copy is remembered as a
 * fallback while the rest of the pool is asked for the lossless one.
 */
async function monochromeResolve(
  track: {
    videoId: string;
    title: string;
    author: string;
    album?: string;
    duration?: number;
    isrc?: string;
  },
  customBase?: string
): Promise<ResolvedStream | null> {
  const pool = await monoEndpoints(customBase);
  const endpoints = pool.filter((ep) => !hostDown(ep.base));
  if (!endpoints.length) {
    console.log(
      `[wavy] lossless skipped — ${pool.length ? 'every host in cooldown' : 'empty pool'}`
    );
    return null;
  }
  const query = searchQuery(track);
  let lossy: ResolvedStream | null = null;

  // Searches run concurrently: most of the pool is dead at any moment, and
  // walking it one 6s timeout at a time meant the upgrade search expired
  // before it ever reached a host that answers. Results are still consumed
  // in pool order, so registry preference decides between live hosts.
  const hosts = endpoints.slice(0, MAX_HOSTS_PER_RESOLVE);
  const foundList = await Promise.all(hosts.map((ep) => searchHost(ep, query)));

  for (let i = 0; i < hosts.length; i++) {
    const ep = hosts[i];
    const host = hostOf(ep.base);
    const found = foundList[i];
    if (!found) continue;
    const { hits, dialect } = found;

    const scored = hits
      .map((hit) => {
        const match = scoreCandidate(
          { title: hit.title, artists: hit.artists, duration: hit.duration, isrc: hit.isrc },
          track
        );
        return match ? { hit, ...match } : null;
      })
      .filter((c): c is { hit: MonoHit; confidence: number; durationDelta?: number } => c !== null)
      // equally confident hits differ only by which master the host holds
      .sort((a, b) => b.confidence - a.confidence || qualityRank(b.hit) - qualityRank(a.hit));

    const best = scored[0];
    if (!best || best.confidence < MIN_CONFIDENCE) {
      console.log(
        `[wavy] lossless ${host} [${dialect}] reject best=${best ? best.confidence.toFixed(2) : 'none'}`
      );
      continue;
    }

    const url = monoStreamUrl({ base: ep.base, dialect }, best.hit.id);
    let quality = qualityFromHit(best.hit);
    if (!quality) {
      const probe = await probeQuality(url, best.hit.duration ?? track.duration ?? 0);
      if (probe.dead) {
        console.log(`[wavy] lossless ${host} [${dialect}] stream dead — next host`);
        continue;
      }
      quality = probe.quality;
    } else if (quality.kind === 'lossless') {
      // A lossless claim is the one worth paying a byte read for: the served
      // file is what plays, and a host that mislabels its copy must not put
      // "FLAC · lossless" over a lossy stream. A probe that cannot answer
      // leaves the claim standing — it is not evidence the stream is dead.
      const probe = await probeQuality(url, best.hit.duration ?? track.duration ?? 0);
      quality = reconcile(quality, probe.container, probe.measuredBitrateKbps) ?? quality;
    }

    const resolved: ResolvedStream = {
      url,
      confidence: best.confidence,
      durationDelta: best.durationDelta,
      quality,
      source: 'monochrome'
    };
    if (quality.kind !== 'lossless') {
      lossy ??= resolved;
      console.log(
        `[wavy] lossless ${host} [${dialect}] only ${quality.codec} ${quality.bitrate}k — asking the rest of the pool`
      );
      continue;
    }
    console.log(
      `[wavy] lossless ${host} [${dialect}] conf=${best.confidence.toFixed(2)} → ${quality.codec} ${quality.sampleRate / 1000}kHz ${quality.bitrate}k`
    );
    return resolved;
  }
  if (!lossy) {
    console.log(
      `[wavy] lossless missed across ${Math.min(endpoints.length, MAX_HOSTS_PER_RESOLVE)} host(s)`
    );
  }
  return lossy;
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
    const res = await fetchChecked(
      `https://www.jiosaavn.com/api.php?__call=search.getResults&q=${encodeURIComponent(query)}&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=8`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) }
    );
    noteHostResult('https://www.jiosaavn.com', res.status);
    if (!res.ok) return null;
    const j = await readJsonCapped<{ results?: SaavnHit[] }>(res, REGISTRY_JSON_MAX_BYTES);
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
      // Third-party reply: hold it to the same egress policy as every other
      // remote-supplied stream URL.
      if (!url || !isAllowedReplyUrl(url)) continue;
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

/* ----------------------------------------------------------------- add-ons */

/** A search hit in the shape community add-ons answer with. */
interface AddonHit {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  isrc?: string;
}

type AddonMatch = { hit: AddonHit; confidence: number; durationDelta?: number };

function addonRequestUrl(base: string, path: string, params: Record<string, string>): string {
  const url = new URL(base.replace(/\/+$/, '') + path);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') url.searchParams.set(key, value);
  }
  return url.toString();
}

async function addonJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetchChecked(url, {
      headers: { Accept: 'application/json' },
      // add-on search usually answers in ~1s, but cold upstream lookups spike past 6s
      signal: AbortSignal.timeout(10000)
    });
    noteHostResult(url, res.status);
    // a rejected key/path (403) is a failing instance, not a passing lookup —
    // count it, or every play re-asks a dead add-on first
    if (res.status === 401 || res.status === 403) noteHostFailure(url);
    if (!res.ok) {
      console.log(`[wavy] addon ${hostOf(url)} ${res.status}`);
      return null;
    }
    const body: unknown = await readJsonCapped(res, ADDON_JSON_MAX_BYTES).catch(() => null);
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch (err) {
    noteHostFailure(url, isHang(err));
    return null;
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Read whichever list shape the add-on answered search with. */
function addonHits(body: Record<string, unknown>): AddonHit[] {
  const list = Array.isArray(body.tracks)
    ? body.tracks
    : Array.isArray(body.results)
      ? body.results
      : Array.isArray(body.data)
        ? body.data
        : [];
  return list.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const r = raw as Record<string, unknown>;
    const id = text(r.id) || text(r.trackId);
    if (!id) return [];
    const artists = Array.isArray(r.artists)
      ? r.artists.map((a) => text((a as { name?: unknown })?.name) || text(a)).filter(Boolean)
      : [];
    const duration =
      typeof r.duration === 'number'
        ? r.duration
        : typeof r.durationMs === 'number'
          ? Math.round(r.durationMs / 1000)
          : typeof r.duration_ms === 'number'
            ? Math.round(r.duration_ms / 1000)
            : undefined;
    return [
      {
        id,
        title: text(r.title) || text(r.name),
        artist: text(r.artist) || text(r.artists) || artists.join(', ') || text(r.artistName),
        album: text(r.album) || undefined,
        duration,
        isrc: text(r.isrc) || undefined
      }
    ];
  });
}

function addonBitrate(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return n > 10_000 ? Math.round(n / 1000) : Math.round(n);
}

/** The `/stream` reply describes the master; trust it before probing bytes. */
function addonQuality(reply: Record<string, unknown>): QualityInfo | null {
  const codec = `${text(reply.codec)} ${text(reply.format)}`.toLowerCase();
  const rate = typeof reply.sampleRate === 'number' ? reply.sampleRate : undefined;
  const depth = typeof reply.bitDepth === 'number' ? reply.bitDepth : undefined;
  const bitrate = addonBitrate(reply.bitrate);
  // A reported bit depth does NOT make a stream lossless — lossy providers ship
  // a 16/24-bit field with their AAC/Opus tiers too. Only the codec name or an
  // explicit lossless format can say that.
  if (/flac|alac|wav|pcm/.test(codec)) {
    const sr = rate ?? 44100;
    // A provider's kbps claim can exceed what its own depth/rate could ever
    // carry (a 6,451k label on a 24/44.1 master) — the PCM ceiling is the
    // most a FLAC file can honestly average, so never report past it. The
    // byte probe's measured average replaces even this when it can answer.
    const ceiling = depth ? flacBitrate(depth, sr) : undefined;
    const honest = ceiling && bitrate && bitrate > ceiling ? ceiling : bitrate;
    return {
      codec: /alac/.test(codec) ? 'ALAC' : 'FLAC',
      sampleRate: sr,
      bitrate: honest ?? flacBitrate(depth ?? 16, sr),
      kind: 'lossless'
    };
  }
  if (/aac|mp4|m4a|opus|vorbis|ogg|mp3/.test(codec)) {
    const opus = /opus|vorbis|ogg/.test(codec);
    return {
      codec: opus ? 'OPUS' : /mp3/.test(codec) ? 'MP3' : 'AAC',
      sampleRate: rate ?? (opus ? 48000 : 44100),
      bitrate: bitrate ?? (opus ? 160 : 320),
      kind: 'high'
    };
  }
  // codec unstated: the byte probe is the only honest answer
  return null;
}

/**
 * Object-audio streams (Dolby Atmos lives in EC-3 and AC-4). Chromium ships no
 * decoder for either, so a stream of this kind can only ever play silence.
 */
const OBJECT_AUDIO = /^(ec-?3|e-?ac-?3|ac-?4|atmos|dolby[ -]?atmos)$/i;

function isObjectAudio(reply: Record<string, unknown>): boolean {
  return [reply.codec, reply.format, reply.container].some(
    (value) => typeof value === 'string' && OBJECT_AUDIO.test(value.trim())
  );
}

/**
 * Content a media element cannot play, whatever the add-on claimed: DASH and
 * HLS manifests, XML/JSON error pages, and plain HTML from a captive portal.
 * A 200 carrying one of these is a dead stream, not a lossless file.
 */
const UNPLAYABLE_BODY = /^(text\/|application\/(json|xml|dash\+xml|xhtml\+xml))/i;

/**
 * Reconcile a source's quality claim with what the opening bytes actually are.
 *
 * The bytes win. A reply is only a hint: providers routinely report
 * `codec: "flac"` (or a 24-bit depth) while serving an AAC/Opus file, which is
 * exactly how the chip ended up saying "FLAC · lossless" over a lossy stream.
 * When the container is unreadable the claim stands as the best evidence there is.
 */
function reconcile(
  claimed: QualityInfo | null,
  container: 'flac' | 'wav' | 'aac' | 'opus' | 'mp3' | 'ogg' | null,
  measuredBitrateKbps?: number
): QualityInfo | null {
  if (!claimed) return null;
  if (!container) return claimed;
  const losslessBytes = container === 'flac' || container === 'wav';
  if (losslessBytes) {
    // The label's depth×rate×2 is the PCM ceiling, not the file's bitrate:
    // a 24/44.1 FLAC averages ~900–2,000 kbps, and showing 2,117k (or a
    // provider's inflated claim) misstates the master that is playing.
    // When the probe measured the real size, that average is the number.
    const measured =
      measuredBitrateKbps && measuredBitrateKbps > 0 ? measuredBitrateKbps : undefined;
    // claimed lossy but the file is FLAC — the file is the better truth
    if (claimed.kind === 'lossless')
      return measured ? { ...claimed, bitrate: measured } : claimed;
    return {
      codec: container === 'wav' ? 'WAV' : 'FLAC',
      sampleRate: claimed.sampleRate || 44100,
      bitrate: measured || claimed.bitrate || flacBitrate(16, claimed.sampleRate || 44100),
      kind: 'lossless'
    };
  }
  // lossy container: never let a lossless claim survive
  if (claimed.kind !== 'lossless') return claimed;
  return {
    codec: container === 'opus' || container === 'ogg' ? 'OPUS' : container === 'mp3' ? 'MP3' : 'AAC',
    sampleRate: claimed.sampleRate || (container === 'opus' || container === 'ogg' ? 48000 : 44100),
    bitrate: claimed.bitrate || (container === 'opus' || container === 'ogg' ? 160 : 320),
    kind: 'high'
  };
}

/**
 * Ask the URL for a couple of kilobytes before handing it to the player.
 *
 * Add-ons answer with URLs minted seconds earlier, and those still expire, get
 * geo-blocked, or come back as a TIDAL DASH manifest. All of that reaches the
 * player as silence. A ranged read is cheap enough to spend on every candidate,
 * and it is what makes two add-ons real fallbacks for each other: the one that
 * answers with something playable wins, not the first to reply.
 *
 * The opening bytes also state the real container, which is what stops an
 * add-on's optimistic `codec: "flac"` from tagging a lossy file lossless.
 */
async function addonStreamProbe(
  url: string,
  durationSec = 0
): Promise<{
  alive: boolean;
  container: 'flac' | 'wav' | 'aac' | 'opus' | 'mp3' | 'ogg' | null;
  /** average file bitrate from the real size, when the host reports it */
  measuredBitrateKbps?: number;
}> {
  try {
    const res = await fetchChecked(url, {
      headers: { Range: 'bytes=0-2047', Accept: 'audio/*,*/*' },
      signal: AbortSignal.timeout(5000)
    });
    // 405/501/416 say the server dislikes the ranged read, not that the file is gone.
    if (res.status === 405 || res.status === 501 || res.status === 416) {
      await res.body?.cancel().catch(() => undefined);
      return { alive: true, container: null };
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { alive: false, container: null };
    }
    const type = (res.headers.get('content-type') ?? '').trim();
    // Only the magic prefix matters — never buffer a whole file from a host
    // that ignores the Range header.
    const magic = await readPrefix(res, 4096);
    if (UNPLAYABLE_BODY.test(type)) return { alive: false, container: null };
    // A ranged answer's total size over the track's duration is the file's
    // true average bitrate — more honest than the add-on's label claim.
    const range = res.headers.get('content-range') ?? '';
    const total = Number(range.split('/')[1] ?? 0);
    const measuredBitrateKbps =
      durationSec > 0 && total > 0 ? Math.round((total * 8) / durationSec / 1000) : undefined;
    return { alive: true, container: containerFromMagic(magic), measuredBitrateKbps };
  } catch {
    return { alive: false, container: null };
  }
}

function replyUrl(reply: Record<string, unknown> | null): string | null {
  const url = reply ? text(reply.url) : '';
  // An add-on's answer is remote data: only hand main a URL the egress
  // policy allows (public https, or opted-in local http) to fetch.
  return isAllowedReplyUrl(url) ? url : null;
}

/**
 * Ask the user's add-ons in their order. Each is a search plus a stream call,
 * so a dead one costs two timeouts at most — after which the host breaker keeps
 * it out of the way for ten minutes.
 *
 * The order is a preference, not a lock: an add-on that answers with a URL the
 * player cannot open falls through to the next one, so installed add-ons cover
 * for each other.
 */

export async function addonResolve(
  track: MatchInput,
  addons: AddonRef[] = DEFAULT_ADDONS
): Promise<ResolvedStream | null> {
  const query = searchQuery(track);
  for (const addon of addons) {
    if (!addon?.enabled) continue;
    const base = normaliseEgressBase(addon.base);
    if (!base || hostDown(base)) continue;
    const settings = addon.settings ?? {};
    const body = await addonJson(addonRequestUrl(base, '/search', { q: query, limit: '20', ...settings }));
    if (!body) continue;
    const scored: AddonMatch[] = addonHits(body)
      .map((hit) => {
        const match = scoreCandidate(
          { title: hit.title, artists: hit.artist, album: hit.album, duration: hit.duration, isrc: hit.isrc },
          track
        );
        return match ? { hit, ...match } : null;
      })
      .filter((c): c is AddonMatch => c !== null)
      .sort((a, b) => b.confidence - a.confidence);
    for (const { hit, confidence, durationDelta } of scored.slice(0, 3)) {
      if (confidence < MIN_CONFIDENCE) break;
      const streamPath = `/stream/${encodeURIComponent(hit.id)}`;
      let reply = await addonJson(addonRequestUrl(base, streamPath, settings));
      let url = replyUrl(reply);
      // A quality the add-on cannot serve must not cost the song: ask once more
      // with the rest of the settings (and its own default quality) before moving on.
      if (!url && settings.quality) {
        const relaxed: Record<string, string> = {};
        for (const [key, value] of Object.entries(settings)) if (key !== 'quality') relaxed[key] = value;
        reply = await addonJson(addonRequestUrl(base, streamPath, relaxed));
        url = replyUrl(reply);
      }
      if (!url) continue;
      if (reply && isObjectAudio(reply)) {
        // Handing an Atmos stream to the player would only produce silence, and
        // its 24-bit fields would otherwise be reported as FLAC.
        console.log(`[wavy] addon ${addon.name || hostOf(base)} sent object audio, which this build cannot decode`);
        continue;
      }
      // A URL the player cannot open must not be cached as this track's stream:
      // let the next add-on, and then the next source, take it.
      const probe = await addonStreamProbe(url, hit.duration ?? track.duration ?? 0);
      if (!probe.alive) {
        console.log(`[wavy] addon ${addon.name || hostOf(base)} answered with an unplayable url`);
        continue;
      }
      const claimed = reply ? addonQuality(reply) : null;
      const quality = reconcile(claimed, probe.container, probe.measuredBitrateKbps)
        ?? (await probeQuality(url, hit.duration ?? track.duration ?? 0)).quality;
      console.log(
        `[wavy] addon ${addon.name || hostOf(base)} conf=${confidence.toFixed(2)} → ${quality.codec} ${quality.bitrate}k${
          claimed && claimed.kind !== quality.kind ? ` (add-on claimed ${claimed.codec})` : ''
        }`
      );
      return { url, quality, source: 'addon', confidence, durationDelta };
    }
  }
  return null;
}

/* ---------------------------------------------------------------- registry */

export const STREAM_SOURCES: StreamSource[] = [
  // one source, the whole community pool: CD and hi-res FLAC, whichever host
  // answers first with a confident match
  { id: 'monochrome', name: 'Lossless', note: 'CD & hi-res FLAC', resolve: monochromeResolve },
  { id: 'jiosaavn', name: 'JioSaavn', note: '320 kbps AAC', resolve: jiosaavnResolve },
  // the user's own add-ons: Qobuz/TIDAL FLAC through a community host
  { id: 'addon', name: 'Add-ons', note: 'community lossless sources', resolve: (t) => addonResolve(t) }
];

export async function resolveFromSource(
  source: string,
  track: { videoId: string; title: string; author: string; album?: string; duration?: number },
  opts: { losslessBase?: string; addons?: AddonRef[] } = {}
): Promise<ResolvedStream | null> {
  if (source === 'jiosaavn') return jiosaavnResolve(track);
  if (source === 'addon') return addonResolve(track, opts.addons);
  if (source === 'monochrome') return monochromeResolve(track, opts.losslessBase);
  return null;
}
