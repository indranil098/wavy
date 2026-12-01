import type { LyricLine } from '../../shared/types';
import { cleanTitle, ensureWordSpacing, matchKey, type LyricsQuery } from './lyricsUtil';
import { AUTO_ORDER, sourceById } from './lyricsSources';

const TTL = 24 * 60 * 60 * 1000; // 1 day
const NEG_TTL = 15 * 60 * 1000; // "no lyrics" isn't retried for 15 minutes
const CAP = 300;

const cache = new Map<string, { lines: LyricLine[] | null; ts: number }>();

const cacheKey = (q: { videoId: string; title: string; author: string }, provider: string) =>
  // `auto` matching depends on title/author/duration, not just the videoId —
  // two uploads of the same song deserve separate answers
  `${provider}:${q.videoId}:${matchKey(q.title)}|${q.author.toLowerCase()}`;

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

/**
 * Auto = hunt for the finest timing first:
 *   1. syllable/letter-timed sources (Binimum, LRC.red)
 *   2. word-timed sources (Unison, KuGou, Paxsenix, BetterLyrics)
 *   3. line-timed sources (YouTube Music, SimpMusic, LRCLIB)
 * A "word" source that only returned line timing is kept as a fallback
 * candidate — the chain keeps hunting for real word timing before using it.
 * Untimed text is only used when nothing carried a timestamp, so a plain shelf
 * answer never beats a later source that does have timing.
 */
async function autoFetch(q: LyricsQuery): Promise<{ lines: LyricLine[] | null; from: string }> {
  let lineFallback: { lines: LyricLine[]; from: string } | null = null;
  let plainFallback: { lines: LyricLine[]; from: string } | null = null;

  const finer = AUTO_ORDER.filter((s) => s.tier !== 'line');
  for (const s of finer) {
    const lines = await s.fetch(q).catch(() => null);
    if (!lines?.length) continue;
    if (lines.some((l) => l.words?.length)) return { lines, from: s.id };
    if (lines.some((l) => l.time >= 0)) lineFallback ??= { lines, from: s.id };
    else plainFallback ??= { lines, from: s.id };
  }

  for (const s of AUTO_ORDER.filter((x) => x.tier === 'line')) {
    const lines = await s.fetch(q).catch(() => null);
    if (!lines?.length) continue;
    if (lines.some((l) => l.time < 0)) {
      plainFallback ??= { lines, from: s.id };
      continue;
    }
    return { lines, from: s.id };
  }

  return lineFallback ?? plainFallback ?? { lines: null, from: '' };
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
  const key = cacheKey(input, provider);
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
      for (const alt of AUTO_ORDER) {
        if (alt.id === s.id) continue;
        const altLines = await alt.fetch(q).catch(() => null);
        if (altLines?.some((l) => l.words?.length)) {
          const norm = ensureWordSpacing(altLines);
          cachePut(key, norm);
          return norm;
        }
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
