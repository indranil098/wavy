import type { LyricLine, LyricWord } from '../../shared/types';

/** identifying User-Agent — required by lrc.red and appreciated by lrclib/unison */
export const UA = 'Wavy/0.1.0 (open-source desktop YouTube Music player)';

export interface LyricsQuery {
  videoId: string;
  title: string;
  author: string;
  album?: string;
  duration?: number;
  /** optional key for keyed providers (BetterLyrics) */
  apiKey?: string;
}

export interface LyricsSource {
  id: string;
  name: string;
  /** serves word-level timing */
  wordLevel: boolean;
  /** finest timing this source usually provides — Auto prefers syllable > word > line */
  tier: 'syllable' | 'word' | 'line';
  note?: string;
  fetch(q: LyricsQuery): Promise<LyricLine[] | null>;
}

/** Strip parenthesized noise so provider lookups match better. */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*[-–]\s*(Official|Lyric|Audio|Video|HD|4K).*$/i, '')
    .replace(/【[^】]*】/g, '')
    .replace(/（[^）]*）/g, '')
    .replace(/「[^」]*」/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\([^)]*\)/g, '')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1].toLowerCase() === b[j - 1].toLowerCase() ? 0 : 1)
      );
    }
    prev = curr;
  }
  return prev[n];
}

export function similarity(s1: string, s2: string): number {
  const a = s1.toLowerCase();
  const b = s2.toLowerCase();
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.8;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

/** Case/space/punctuation-insensitive title key for cross-provider matching. */
export function matchKey(title: string): string {
  return cleanTitle(title)
    .toLowerCase()
    .replace(/\b(feat|ft|featuring|with)\b.*$/i, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** YouTube Music feeds one composite "Song • Artist • Album" subtitle. */
export function splitSubtitle(subtitle: string): { kind: string; artists: string[]; album: string } {
  const parts = subtitle
    .split('•')
    .map((p) => p.trim())
    .filter(Boolean);
  return { kind: parts[0] ?? '', artists: parts.slice(1, -1), album: parts.length > 1 ? parts[parts.length - 1] : '' };
}

/** Collapse an artist blob ("A, B • Album", "A & B", "A feat. C") into names. */
export function artistSet(value: string): string[] {
  return value
    .split(/[,/&、]|\bfeat\.?\b|\bft\.?\b|\bwith\b/i)
    .map((a) => a.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * Overlap of two artist lists, 0–1. Unknown input is neutral (null) rather than
 * a penalty, so a missing artist never silently outranks a real mismatch.
 */
export function artistOverlap(a: string, b: string): number | null {
  const left = artistSet(a);
  const right = artistSet(b);
  if (!left.length || !right.length) return null;
  let hits = 0;
  for (const x of left) {
    if (right.some((y) => y === x || y.includes(x) || x.includes(y))) hits++;
  }
  return hits / Math.max(left.length, right.length);
}

/** "1:23.456" | "01:02:03.4" | "83.5" → ms */
export function ttmlTimeMs(s: string): number {
  const parts = s.split(':');
  if (parts.some((p) => p.trim() === '' || Number.isNaN(Number(p)))) return NaN;
  let total = 0;
  for (const p of parts) total = total * 60 + Number(p);
  return Math.round(total * 1000);
}

export function parseLrc(lrc: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const raw of lrc.split('\n')) {
    const m = raw.match(/\[(\d+):(\d+(?:\.\d+)?)\](.*)/);
    if (!m) continue;
    const time = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
    const text = m[3].trim();
    if (text) out.push({ time, text });
  }
  return out;
}

/**
 * Word-timed sources (KuGou, Binimum TTML) often emit bare tokens without spaces.
 * For Latin-script lyrics, insert timed space-words between tokens so text reads
 * naturally and the karaoke sweep includes the gaps. CJK lyrics are left alone.
 *
 * But bare tokens come in two kinds. Word tokens ("I'm", "a", "power",
 * "load") need a space at every boundary. Syllable tokens ("pow", "er")
 * are fragments of one word — spacing every boundary shredded words into
 * "pow er", which is exactly the cut-off look users reported. Syllable
 * streams are recognised by their short tokens; inside them, only a real
 * timing gap (a breath between words) or sentence punctuation marks a
 * boundary, and the bare concatenation rebuilds the words themselves.
 */
export function ensureWordSpacing(lines: LyricLine[]): LyricLine[] {
  // scripts that don't separate words with spaces
  const NO_SPACE = /[\u4e00-\u9fff\u3040-\u30ff\u3400-\u4dbf\u0e00-\u0e7f\u0e80-\u0eff\u1780-\u17ff\u1000-\u109f]/;
  return lines.map((line) => {
    if (!line.words?.length) return line;
    const joined = line.words.map((w) => w.text).join('');
    if (/\s/.test(joined) || NO_SPACE.test(joined) || !/\p{L}/u.test(joined)) return line;
    const toks = line.words;
    const lens = toks.map((w) => w.text.trim().length);
    const shortShare = lens.filter((n) => n <= 3).length / Math.max(1, lens.length);
    const syllableStream = shortShare >= 0.6;
    const words: LyricWord[] = [];
    for (let i = 0; i < toks.length; i++) {
      const w = toks[i];
      words.push(w);
      const next = toks[i + 1];
      if (!next || /\s$/.test(w.text) || /^\s/.test(next.text)) continue;
      if (w.text.endsWith('-')) continue; // hyphenated continuation stays glued
      const gap = next.start - w.end;
      const boundary =
        !syllableStream || gap >= 60 || /[.!?,;:]\s*$/.test(w.text);
      if (boundary) words.push({ text: ' ', start: w.end, end: next.start });
    }
    return { ...line, text: words.map((w) => w.text).join('').trim(), words };
  });
}

/** Parse Apple-style TTML (word-level <span begin= end=> inside <p>) into lines. */
export function parseTtml(xml: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const pRe = /<p([^>]*)>([\s\S]*?)<\/p>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(xml))) {
    const attrs = pm[1];
    const inner = pm[2];
    const beginAttr = attrs.match(/begin="([^"]+)"/)?.[1];
    const spans: LyricWord[] = [];
    const spanRe = /<span([^>]*)>([\s\S]*?)<\/span>/g;
    let sm: RegExpExecArray | null;
    let sawWords = false;
    let lastEnd = 0;
    let prevSpan: LyricWord | null = null;
    while ((sm = spanRe.exec(inner))) {
      // TTML carries the word break as whitespace *between* spans — keep it on the
      // preceding word, otherwise every word fuses into one run-on string
      if (prevSpan && /\s/.test(inner.slice(lastEnd, sm.index)) && !/\s$/.test(prevSpan.text)) {
        prevSpan.text += ' ';
      }
      lastEnd = sm.index + sm[0].length;
      const text = sm[2]
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
      if (text.trim()) sawWords = true;
      const s = ttmlTimeMs(sm[1].match(/begin="([^"]+)"/)?.[1] ?? '');
      const e = ttmlTimeMs(sm[1].match(/end="([^"]+)"/)?.[1] ?? '');
      if (Number.isNaN(s) || Number.isNaN(e) || !text) continue;
      spans.push({ text, start: s, end: e });
      prevSpan = spans[spans.length - 1];
    }
    if (!spans.length) continue;
    const pBegin = ttmlTimeMs(beginAttr ?? '');
    const lineStart = Number.isNaN(pBegin) ? spans[0].start : pBegin;
    const text = spans.map((w) => w.text).join('');
    lines.push({
      time: lineStart / 1000,
      text: text.trim(),
      words: sawWords ? spans : undefined
    });
  }
  return lines;
}

export interface LyricCandidate {
  id: string;
  lines: LyricLine[] | null;
}

/** First candidate carrying real word-level timing, in the given order. */
export function pickWordResult(
  cands: LyricCandidate[]
): { lines: LyricLine[]; from: string } | null {
  for (const c of cands) {
    if (c.lines?.some((l) => l.words?.length)) return { lines: c.lines, from: c.id };
  }
  return null;
}

/**
 * Choose the Auto answer from one wave of results, preserving source order:
 * word timing wins immediately; timed lines and untimed text are fallbacks,
 * and a line-tier timed answer beats a fallback carried by a finer source.
 */
export function pickAutoLyrics(
  finer: LyricCandidate[],
  line: LyricCandidate[]
): { lines: LyricLine[] | null; from: string } {
  let lineFallback: { lines: LyricLine[]; from: string } | null = null;
  let plainFallback: { lines: LyricLine[]; from: string } | null = null;
  for (const c of finer) {
    if (!c.lines?.length) continue;
    if (c.lines.some((l) => l.words?.length)) return { lines: c.lines, from: c.id };
    if (c.lines.some((l) => l.time >= 0)) lineFallback ??= { lines: c.lines, from: c.id };
    else plainFallback ??= { lines: c.lines, from: c.id };
  }
  for (const c of line) {
    if (!c.lines?.length) continue;
    if (c.lines.some((l) => l.time < 0)) {
      plainFallback ??= { lines: c.lines, from: c.id };
      continue;
    }
    return { lines: c.lines, from: c.id };
  }
  return lineFallback ?? plainFallback ?? { lines: null, from: '' };
}
