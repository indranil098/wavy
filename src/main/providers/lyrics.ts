import type { LyricLine } from '../../shared/types';
import { cleanTitle, ensureWordSpacing, type LyricsQuery, type LyricsSource } from './lyricsUtil';
import { AUTO_ORDER, sourceById } from './lyricsSources';

const TTL = 24 * 60 * 60 * 1000; // 1 day
const cache = new Map<string, { lines: LyricLine[]; ts: number }>();

const cacheKey = (videoId: string, provider: string) => `${provider}:${videoId}`;

/**
 * Auto = hunt for the finest timing first:
 *   1. syllable/letter-timed sources (Binimum, LRC.red)
 *   2. word-timed sources (Unison, KuGou, Paxsenix, BetterLyrics)
 *   3. line-timed sources (SimpMusic, LRCLIB)
 * A "word" source that only returned line timing is kept as a fallback
 * candidate — the chain keeps hunting for real word timing before using it.
 */
async function autoFetch(q: LyricsQuery): Promise<{ lines: LyricLine[] | null; from: string }> {
  let lineFallback: { lines: LyricLine[]; from: string } | null = null;

  const finer = AUTO_ORDER.filter((s) => s.tier !== 'line');
  for (const s of finer) {
    const lines = await s.fetch(q).catch(() => null);
    if (!lines?.length) continue;
    if (lines.some((l) => l.words?.length)) return { lines, from: s.id };
    lineFallback ??= { lines, from: s.id };
  }

  for (const s of AUTO_ORDER.filter((x) => x.tier === 'line')) {
    const lines = await s.fetch(q).catch(() => null);
    if (lines?.length) return { lines, from: s.id };
  }

  return lineFallback ?? { lines: null, from: '' };
}

/**
 * Fetch lyrics for a track.
 * provider: 'auto' (chain every source in order, word-level first) or a source id
 * like 'kugou' | 'unison' | 'binimum' | 'lrcred' | 'simpmusic' | 'paxsenix' | 'betterlyrics' | 'lrclib'.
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
  const key = cacheKey(input.videoId, provider);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < TTL) return cached.lines;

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
        cache.set(key, { lines: norm, ts: Date.now() });
        return norm;
      }
      const best = lines?.length ? { lines: ensureWordSpacing(lines), from: s.id } : null;
      for (const alt of AUTO_ORDER) {
        if (alt.id === s.id) continue;
        const altLines = await alt.fetch(q).catch(() => null);
        if (altLines?.some((l) => l.words?.length)) {
          const norm = ensureWordSpacing(altLines);
          cache.set(key, { lines: norm, ts: Date.now() });
          return norm;
        }
      }
      if (best) {
        cache.set(key, { lines: best.lines, ts: Date.now() });
        return best.lines;
      }
    }
    return null;
  }

  const best = await autoFetch(q);
  if (best.lines?.length) {
    const norm = ensureWordSpacing(best.lines);
    cache.set(key, { lines: norm, ts: Date.now() });
    return norm;
  }
  return null;
}
