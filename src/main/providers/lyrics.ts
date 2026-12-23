import type { LyricLine } from '../../shared/types';
import {
  cleanTitle,
  ensureWordSpacing,
  matchKey,
  pickAutoLyrics,
  pickWordResult,
  type LyricCandidate,
  type LyricsQuery,
  type LyricsSource
} from './lyricsUtil';
import { AUTO_ORDER, sourceById } from './lyricsSources';

const TTL = 24 * 60 * 60 * 1000; // 1 day
const NEG_TTL = 15 * 60 * 1000; // "no lyrics" isn't retried for 15 minutes
const CAP = 300;

const cache = new Map<string, { lines: LyricLine[] | null; ts: number }>();

const cacheKey = (
  q: { videoId: string; title: string; author: string },
  provider: string,
  apiKey?: string
) =>
  // `auto` matching depends on title/author/duration, not just the videoId —
  // two uploads of the same song deserve separate answers. A keyed request is
  // cached separately so adding a key is not blocked by an older negative.
  `${provider}:${q.videoId}:${matchKey(q.title)}|${q.author.toLowerCase()}${apiKey ? ':key' : ''}`;

function cachePut(key: string, lines: LyricLine[] | null): void {
  cache.delete(key);
  cache.set(key, { lines, ts: Date.now() });
  while (cache.size > CAP) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function cacheGet(key: string): LyricLine[] | null | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  const ttl = hit.lines ? TTL : NEG_TTL;
  if (Date.now() - hit.ts > ttl) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, hit); // LRU touch
  return hit.lines;
}

/** A source that burns nearly its whole timeout is treated as stalled for a while. */
const SLOW_SOURCE_MS = 3500;
const SLOW_COOLDOWN_MS = 5 * 60 * 1000;
const slowUntil = new Map<string, number>();

/** Query one tier of sources concurrently; failures become null answers. */
async function collectSources(sources: LyricsSource[], q: LyricsQuery): Promise<LyricCandidate[]> {
  const now = Date.now();
  return Promise.all(
    sources.map(async (s) => {
      if ((slowUntil.get(s.id) ?? 0) > now) return { id: s.id, lines: null };
      const started = Date.now();
      const lines = await s.fetch(q).catch(() => null);
      // No answer after nearly the whole per-request budget means a stalled
      // host — not "no lyrics": a fast 404 still answers quickly and stays in
      // rotation.
      if (!lines?.length && Date.now() - started >= SLOW_SOURCE_MS) {
        slowUntil.set(s.id, Date.now() + SLOW_COOLDOWN_MS);
      }
      return { id: s.id, lines };
    })
  );
}

/**
 * Auto = hunt for the finest timing first:
 *   1. syllable/letter-timed sources (Binimum, LRC.red)
 *   2. word-timed sources (Unison, KuGou, Paxsenix, BetterLyrics)
 *   3. line-timed sources (YouTube Music, SimpMusic, LRCLIB)
 * A "word" source that only returned line timing is kept as a fallback
 * candidate — the chain keeps hunting for real word timing before using it.
 * Untimed text is only used when nothing carried a timestamp, so a plain shelf
 * answer never beats a later source that does have timing.
 *
 * Each tier is asked concurrently: a dead host used to cost its full timeout
 * before the next source was even tried, which could consume the whole 12 s
 * budget before YouTube Music / LRCLIB were reached. Selection keeps registry
 * order, so the answer is the same as the sequential hunt.
 */
async function autoFetch(q: LyricsQuery): Promise<{ lines: LyricLine[] | null; from: string }> {
  const finer = await collectSources(
    AUTO_ORDER.filter((s) => s.tier !== 'line'),
    q
  );
  const word = pickWordResult(finer);
  if (word) return word;

  const line = await collectSources(
    AUTO_ORDER.filter((x) => x.tier === 'line'),
    q
  );
  return pickAutoLyrics(finer, line);
}

/**
 * The card's spinner has nowhere else to go: if the chain is still hunting
 * after twelve seconds it answers "nothing timed", and the renderer settles on
 * a plain line instead of an animation that never stops.
 */
export async function getLyrics(
  input: {
    videoId: string;
    title: string;
    author: string;
    album?: string;
    duration?: number;
  },
  provider = 'auto',
  apiKey?: string
): Promise<LyricLine[] | null> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), 12000);
    timer.unref?.();
  });
  try {
    return await Promise.race([resolveLyrics(input, provider, apiKey), deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
/**
 * Fetch lyrics for a track.
 * provider: 'auto' (chain every source in order, word-level first) or a source id
 * like 'kugou' | 'unison' | 'binimum' | 'lrcred' | 'simpmusic' | 'paxsenix' | 'betterlyrics' | 'lrclib' | 'youtube'.
 */
async function resolveLyrics(
  input: {
    videoId: string;
    title: string;
    author: string;
    album?: string;
    duration?: number;
  },
  provider = 'auto',
  apiKey?: string
): Promise<LyricLine[] | null> {
  const key = cacheKey(input, provider, apiKey);
  const cached = cacheGet(key);
  if (cached !== undefined) return cached;

  const title = cleanTitle(input.title);
  const q: LyricsQuery = { ...input, title, apiKey };

  if (provider && provider !== 'auto') {
    const s = sourceById(provider);
    if (s) {
      const lines = await s.fetch(q).catch(() => null);
      // a word-tier provider that only returned line timing is not good enough —
      // keep hunting the rest of the chain for real word timing
      const hasWords = !!lines?.some((l) => l.words?.length);
      if (lines?.length && (hasWords || s.tier === 'line')) {
        const norm = ensureWordSpacing(lines);
        cachePut(key, norm);
        return norm;
      }
      const best = lines?.length ? { lines: ensureWordSpacing(lines), from: s.id } : null;
      const alts = await collectSources(
        AUTO_ORDER.filter((a) => a.id !== s.id),
        q
      );
      const word = pickWordResult(alts);
      if (word) {
        const norm = ensureWordSpacing(word.lines);
        cachePut(key, norm);
        return norm;
      }
      if (best) {
        cachePut(key, best.lines);
        return best.lines;
      }
    }
    cachePut(key, null);
    return null;
  }

  const best = await autoFetch(q);
  if (best.lines?.length) {
    const norm = ensureWordSpacing(best.lines);
    cachePut(key, norm);
    return norm;
  }
  // negative-cache so a no-lyrics track doesn't re-query 8 providers every play
  cachePut(key, null);
  return null;
}
