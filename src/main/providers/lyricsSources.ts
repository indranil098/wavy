import zlib from 'node:zlib';
import type { LyricLine, LyricWord } from '../../shared/types';
import {
  UA,
  cleanTitle,
  levenshtein,
  matchKey,
  parseLrc,
  parseTtml,
  similarity,
  type LyricsQuery,
  type LyricsSource
} from './lyricsUtil';
import { fetchYouTubeMusicLyrics } from './youtubeLyrics';
import { isAllowedReplyUrl } from '../egress';
import { fetchChecked } from '../http';

/**
 * A lyric source that stops answering must not hold the chain open: the card's
 * spinner has no escape hatch of its own. Four seconds is generous for a JSON
 * answer and short enough that a dead host costs one beat of the search.
 */
const SOURCE_TIMEOUT = 4500;
const fetchT = (url: string, init: RequestInit = {}): Promise<Response> =>
  fetchChecked(url, { ...init, signal: AbortSignal.timeout(SOURCE_TIMEOUT) });

/* ------------------------------------------------------------------ unison */

/** Community word-timed lyrics keyed by the exact YouTube videoId (better-lyrics/unison). */
const unison: LyricsSource = {
  id: 'unison',
  name: 'Unison',
  wordLevel: true,
  tier: 'word',
  note: 'crowdsourced, keyed by YouTube videoId',
  async fetch(q) {
    try {
      const res = await fetchT(`https://unison.betterlyrics.org/lyrics?v=${encodeURIComponent(q.videoId)}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' }
      });
      if (!res.ok) return null;
      const j = (await res.json()) as {
        success?: boolean;
        data?: { lyrics?: string; format?: 'ttml' | 'lrc' | 'plain' };
      };
      const raw = j.data?.lyrics;
      if (!j.success || !raw) return null;
      if (j.data?.format === 'ttml') return parseTtml(raw);
      if (j.data?.format === 'lrc' || raw.includes('[00:')) return parseLrc(raw);
    } catch {
      /* fall through */
    }
    return null;
  }
};

/* ------------------------------------------------------------------- kugou */

// Well-known KRC decryption key (32 bytes, repeating XOR)
const KRC_KEY = Buffer.from([
  0x40, 0x47, 0x61, 0x5f, 0x5e, 0x38, 0x31, 0x2d, 0x33, 0x35, 0x64, 0x65, 0x33, 0x39, 0x5c, 0x6e, 0x30, 0x35, 0x6f,
  0x70, 0x62, 0x33, 0x60, 0x57, 0x32, 0x5e, 0x51, 0x6b, 0x5c, 0x39, 0x2f, 0x63
]);

interface KugouSong {
  hash: string;
  duration: number;
  songname: string;
  singername: string;
}
interface KugouCandidate {
  id: string;
  accesskey: string;
  song?: string;
  singer?: string;
}

async function kugouJson(url: string): Promise<unknown> {
  const res = await fetchT(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`kugou ${res.status}`);
  return res.json();
}

/** True only when a KuGou title is the requested song — a keyword search otherwise returns neighbours. */
function sameSongTitle(found: string | undefined, wanted: string): boolean {
  if (!found) return false;
  const a = matchKey(found);
  const b = matchKey(wanted);
  if (!a || !b) return false;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length) >= 0.8;
}

/** KRC credit / header lines ("Lyrics by：…", "Composed by：…", "Title - Artist") are not lyrics. */
const KRC_CREDIT = /^(lyrics?|composed?|written|produced|arranged|music|lyricist|composer|arranger)\s*(by)?\s*[:：]/i;

/** KuGou files carry credit lines and often a leading "Title - Artist" banner; neither is a lyric. */
function dropKugouHeader(lines: LyricLine[], title: string): LyricLine[] {
  const body = lines.filter((l) => !KRC_CREDIT.test(l.text));
  const first = body[0];
  if (first && first.text.includes(' - ') && sameSongTitle(first.text.split(' - ')[0], title)) {
    return body.slice(1);
  }
  return body;
}

function parseKrc(text: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!m) continue;
    const words: LyricWord[] = [];
    const tagRe = /<(\d+),(\d+),\d+>([^<]*)/g;
    let t: RegExpExecArray | null;
    while ((t = tagRe.exec(m[3]))) {
      const start = parseInt(t[1], 10);
      const end = start + parseInt(t[2], 10);
      // keep whitespace-only tags — they carry the spacing between words
      if (t[3] && t[3].length) words.push({ text: t[3], start, end });
    }
    if (words.length < 1) continue;
    const text2 = words.map((w) => w.text).join('').trim();
    if (!text2 || KRC_CREDIT.test(text2)) continue;
    lines.push({ time: words[0].start / 1000, text: text2, words });
  }
  return lines;
}

function decryptKrc(b64: string): string {
  const enc = Buffer.from(b64, 'base64');
  // KRC files start with the literal magic "krc1" — skip it
  const body = enc.subarray(0, 4).toString('ascii') === 'krc1' ? enc.subarray(4) : enc;
  for (let i = 0; i < body.length; i++) body[i] ^= KRC_KEY[i % KRC_KEY.length];
  return zlib.inflateSync(body).toString('utf8');
}

const kugou: LyricsSource = {
  id: 'kugou',
  name: 'KuGou',
  wordLevel: true,
  tier: 'word',
  note: 'KRC word timing; huge international + CJK catalog',
  async fetch(q) {
    const title = cleanTitle(q.title);
    const artist = q.author.replace(/, /g, '、').replace(/ & /g, '、').replace(/\./g, '').trim();
    const keyword = `${title} - ${artist}`;
    const durS = q.duration ?? 0;

    let songs: KugouSong[] = [];
    try {
      const j = (await kugouJson(
        'https://mobileservice.kugou.com/api/v3/search/song?version=9108&plat=0&pagesize=8&showtype=0&keyword=' +
          encodeURIComponent(keyword)
      )) as { data?: { info?: KugouSong[] } };
      songs = j.data?.info ?? [];
    } catch {
      songs = [];
    }

    const sorted = songs
      .filter((s) => sameSongTitle(s.songname, title))
      .sort((a, b) => (durS ? Math.abs(a.duration - durS) : 0) - (durS ? Math.abs(b.duration - durS) : 0));
    let candidates: KugouCandidate[] = [];
    for (const song of sorted.slice(0, 4)) {
      if (durS && Math.abs(song.duration - durS) > 8) continue;
      try {
        const j = (await kugouJson(
          'https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&hash=' + encodeURIComponent(song.hash)
        )) as { candidates?: KugouCandidate[] };
        candidates = j.candidates ?? [];
        if (candidates.length) break;
      } catch {
        /* next */
      }
    }
    if (!candidates.length) {
      try {
        let url =
          'https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=' + encodeURIComponent(keyword);
        if (durS) url += '&duration=' + durS * 1000;
        const j = (await kugouJson(url)) as { candidates?: KugouCandidate[] };
        // a candidate naming a different song is a wrong track — never show its lyrics.
        // KuGou sometimes swaps song/singer on third-party entries, so either field may hold the title.
        candidates = (j.candidates ?? []).filter(
          (c) => (!c.song && !c.singer) || sameSongTitle(c.song, title) || sameSongTitle(c.singer, title)
        );
      } catch {
        /* fall through */
      }
    }

    for (const c of candidates.slice(0, 2)) {
      try {
        const j = (await kugouJson(
          `https://lyrics.kugou.com/download?fmt=krc&charset=utf8&client=pc&ver=1&id=${c.id}&accesskey=${encodeURIComponent(c.accesskey)}`
        )) as { content?: string };
        if (j.content) {
          const parsed = dropKugouHeader(parseKrc(decryptKrc(j.content)), title);
          if (parsed.length) return parsed;
        }
      } catch {
        /* try lrc fallback */
      }
      try {
        const j = (await kugouJson(
          `https://lyrics.kugou.com/download?fmt=lrc&charset=utf8&client=pc&ver=1&id=${c.id}&accesskey=${encodeURIComponent(c.accesskey)}`
        )) as { content?: string };
        if (j.content) {
          const parsed = dropKugouHeader(parseLrc(Buffer.from(j.content, 'base64').toString('utf8')), title);
          if (parsed.length) return parsed;
        }
      } catch {
        /* next candidate */
      }
    }
    return null;
  }
};

/* ------------------------------------------------------- binimum / lrc.red */

interface BinimumHit {
  isrc?: string;
  id?: string;
  lyricsUrl?: string;
  timing_type?: 'word' | 'line';
  duration: number;
  track_name: string;
  artist_name: string;
}

async function binimumSearch(q: LyricsQuery): Promise<BinimumHit[]> {
  const params = new URLSearchParams({ track: q.title, artist: q.author });
  if (q.duration) params.set('duration', String(Math.round(q.duration)));
  const res = await fetchT(`https://lyrics-api.binimum.org/get?${params}`, { headers: { 'User-Agent': UA } });
  if (!res.ok) return [];
  const j = (await res.json()) as { results?: BinimumHit[] };
  return j.results ?? [];
}

function rankBinimum(hits: BinimumHit[], q: LyricsQuery): BinimumHit | null {
  if (!hits.length) return null;
  const durS = q.duration ?? 0;
  const scored = hits.map((h) => {
    const durScore = durS ? Math.abs(h.duration - durS) : 0;
    const titleScore = 1 - similarity(h.track_name, q.title);
    const wordBonus = h.timing_type === 'word' ? 0 : 1.5;
    return { h, score: durScore + wordBonus * 2 + titleScore * 1.5 };
  });
  scored.sort((a, b) => a.score - b.score);
  return scored[0].h;
}

/** Binimum — Apple Music style word-timed TTML index. */
const binimum: LyricsSource = {
  id: 'binimum',
  name: 'Binimum',
  wordLevel: true,
  tier: 'syllable',
  note: 'word/line TTML, prioritizes syllable timing',
  async fetch(q) {
    try {
      const hit = rankBinimum(await binimumSearch(q), q);
      if (!hit) return null;
      const url = hit.lyricsUrl ?? (hit.isrc ? `https://lrc.red/s/${hit.isrc}.ttml` : null);
      // lyricsUrl comes from a remote index — fetch only egress-allowed URLs
      if (!url || !isAllowedReplyUrl(url)) return null;
      const res = await fetchT(url, { headers: { 'User-Agent': UA } });
      if (!res.ok) return null;
      const raw = await res.text();
      const lines = raw.includes('<tt') || raw.includes('<span') ? parseTtml(raw) : parseLrc(raw);
      return lines.length ? lines : null;
    } catch {
      return null;
    }
  }
};

/** lrc.red — TTML by ISRC (hosted by the Monochrome team; ISRC resolved via the Binimum index). */
const lrcred: LyricsSource = {
  id: 'lrcred',
  name: 'LRC.red',
  wordLevel: true,
  tier: 'syllable',
  note: 'Monochrome team TTML; can auto-generate word timing',
  async fetch(q) {
    try {
      const hits = await binimumSearch(q);
      const hit = hits.find((h) => h.isrc && Math.abs((h.duration ?? 0) - (q.duration ?? h.duration)) <= 3) ?? hits[0];
      if (!hit?.isrc) return null;
      const res = await fetchT(`https://lrc.red/s/${hit.isrc}.ttml`, { headers: { 'User-Agent': UA } });
      if (!res.ok) return null;
      const raw = await res.text();
      const lines = parseTtml(raw);
      if (lines.length) return lines;
      const alt = await fetchT(`https://lrc.red/s/${hit.isrc}.lrc`, { headers: { 'User-Agent': UA } });
      if (!alt.ok) return null;
      const lrcLines = parseLrc(await alt.text());
      return lrcLines.length ? lrcLines : null;
    } catch {
      return null;
    }
  }
};

/* --------------------------------------------------------------- simpmusic */

interface SimpRecord {
  videoId?: string;
  songTitle?: string;
  artistName?: string;
  syncedLyrics?: string;
  plainLyric?: string;
}

const simpmusic: LyricsSource = {
  id: 'simpmusic',
  name: 'SimpMusic',
  wordLevel: false,
  tier: 'line',
  note: 'crowdsourced LRC indexed directly by YouTube videoId',
  async fetch(q) {
    try {
      const res = await fetchT(`https://api-lyrics.simpmusic.org/v1/${encodeURIComponent(q.videoId)}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' }
      });
      if (!res.ok) return null;
      const j = (await res.json()) as { success?: boolean; data?: SimpRecord[] };
      const rec = j.data?.[0];
      if (rec?.syncedLyrics) {
        const lines = parseLrc(rec.syncedLyrics);
        if (lines.length) return lines;
      }
      if (rec?.plainLyric) {
        const lines = rec.plainLyric
          .split('\n')
          .map((t) => t.trim())
          .filter(Boolean);
        if (lines.length) return lines.map((text) => ({ time: -1, text }));
      }
    } catch {
      /* fall through */
    }
    return null;
  }
};

/* ---------------------------------------------------------------- paxsenix */

const paxsenix: LyricsSource = {
  id: 'paxsenix',
  name: 'Paxsenix',
  wordLevel: true,
  tier: 'word',
  note: 'multi-backend (Apple → NetEase → Musixmatch) — service was down during integration, shape may need adjusting',
  async fetch(q) {
    try {
      const s = await fetchT(
        `https://lyrics.paxsenix.org/lyrics/searchSong?q=${encodeURIComponent(`${q.title} ${q.author}`)}`,
        { headers: { 'User-Agent': UA, Accept: 'application/json' } }
      );
      if (!s.ok) return null;
      const hits = (await s.json()) as Array<{ id?: number | string; appleMusicId?: number | string }>;
      const hit = hits?.[0];
      const id = hit?.appleMusicId ?? hit?.id;
      if (!id) return null;
      const r = await fetchT(`https://lyrics.paxsenix.org/lyrics/getTTMLLyrics?id=${id}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' }
      });
      if (!r.ok) return null;
      const j = (await r.json()) as { ttml?: string };
      if (!j.ttml) return null;
      const lines = parseTtml(j.ttml);
      return lines.length ? lines : null;
    } catch {
      return null;
    }
  }
};

/* ------------------------------------------------------------- betterlyrics */

const betterlyrics: LyricsSource = {
  id: 'betterlyrics',
  name: 'BetterLyrics',
  wordLevel: true,
  tier: 'word',
  note: 'word TTML + CJK transliteration; optional API key (uncached queries)',
  async fetch(q) {
    try {
      const params = new URLSearchParams({ title: q.title, artist: q.author });
      if (q.duration) params.set('duration', String(Math.round(q.duration)));
      const headers: Record<string, string> = { 'User-Agent': UA, Accept: 'application/json' };
      if (q.apiKey) headers['X-API-Key'] = q.apiKey;
      const res = await fetchT(`https://lyrics-api.boidu.dev/getLyrics?${params}`, { headers });
      if (!res.ok) return null;
      const j = (await res.json()) as { ttml?: string; lyrics?: string; error?: string };
      if (j.error || (!j.ttml && !j.lyrics)) return null;
      const raw = j.ttml ?? j.lyrics ?? '';
      const lines = raw.includes('<tt') || raw.includes('<span') ? parseTtml(raw) : parseLrc(raw);
      return lines.length ? lines : null;
    } catch {
      return null;
    }
  }
};

/* ------------------------------------------------------------------ lrclib */

interface LrcRecord {
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
  trackName?: string;
  artistName?: string;
}

function usableLrc(rec: LrcRecord): boolean {
  return !!(rec.syncedLyrics?.trim() || rec.plainLyrics?.trim());
}

function linesOfLrc(rec: LrcRecord): LyricLine[] | null {
  if (rec.syncedLyrics?.trim()) {
    const lines = parseLrc(rec.syncedLyrics);
    if (lines.length) return lines;
  }
  if (rec.plainLyrics?.trim()) {
    const lines = rec.plainLyrics
      .split('\n')
      .map((t) => t.trim())
      .filter(Boolean)
      .map((text) => ({ time: -1, text }));
    if (lines.length) return lines;
  }
  return null;
}

function rankLrc(recs: LrcRecord[], q: LyricsQuery): LrcRecord | null {
  if (!recs?.length) return null;
  const title = cleanTitle(q.title);
  const scored = recs
    .filter(usableLrc)
    .map((rec) => {
      const durScore = q.duration && rec.artistName ? 0 : 0;
      const titleScore = 1 - similarity(rec.trackName ?? title, title);
      const artistScore = 1 - similarity(rec.artistName ?? q.author, q.author);
      const syncedBonus = rec.syncedLyrics ? 0 : 1;
      return { rec, score: titleScore * 2 + artistScore * 1.5 + syncedBonus + durScore };
    })
    .sort((a, b) => a.score - b.score);
  const best = scored[0];
  return best && best.score < 2.5 ? best.rec : null;
}

const lrclib: LyricsSource = {
  id: 'lrclib',
  name: 'LRCLIB',
  wordLevel: false,
  tier: 'line',
  note: 'largest open LRC database, completely free',
  async fetch(q) {
    const title = cleanTitle(q.title);
    try {
      const params = new URLSearchParams({ artist_name: q.author, track_name: title });
      if (q.album) params.set('album_name', q.album);
      if (q.duration) params.set('duration', String(Math.round(q.duration)));
      let res = await fetchT(`https://lrclib.net/api/get?${params}`, { headers: { 'User-Agent': UA } });
      if (res.ok) {
        const rec = (await res.json()) as LrcRecord;
        const lines = linesOfLrc(rec);
        if (lines?.length) return lines;
      }

      res = await fetchT(
        `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(q.author)}`,
        { headers: { 'User-Agent': UA } }
      );
      if (res.ok) {
        const rec = rankLrc((await res.json()) as LrcRecord[], q);
        const lines = rec ? linesOfLrc(rec) : null;
        if (lines?.length) return lines;
      }

      res = await fetchT(`https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${q.author}`)}`, {
        headers: { 'User-Agent': UA }
      });
      if (res.ok) {
        const rec = rankLrc((await res.json()) as LrcRecord[], q);
        const lines = rec ? linesOfLrc(rec) : null;
        if (lines?.length) return lines;
      }
    } catch {
      /* fall through */
    }
    return null;
  }
};

/* ----------------------------------------------------------- youtube music */

/**
 * YouTube Music's own lyrics, keyed by the exact videoId — no artist/title
 * matching, so it can never serve an unrelated song. Timed cues where the
 * catalogue has them; plain shelf text otherwise (marked unsynced downstream).
 */
const youtubeMusic: LyricsSource = {
  id: 'youtube',
  name: 'YouTube Music',
  wordLevel: false,
  tier: 'line',
  note: 'official YouTube Music lyrics; line timing when the track has it',
  fetch: (q) => fetchYouTubeMusicLyrics(q.videoId)
};

/* ---------------------------------------------------------------- registry */

/** Registry order within a tier. */
export const LYRICS_SOURCES: LyricsSource[] = [
  binimum,
  lrcred,
  unison,
  kugou,
  paxsenix,
  betterlyrics,
  youtubeMusic,
  simpmusic,
  lrclib
];

/** Auto hunt order: finest timing tier first, registry order within a tier. */
export const AUTO_ORDER = [...LYRICS_SOURCES].sort(
  (a, b) => ({ syllable: 0, word: 1, line: 2 })[a.tier] - ({ syllable: 0, word: 1, line: 2 })[b.tier]
);

export function sourceById(id: string): LyricsSource | undefined {
  return LYRICS_SOURCES.find((s) => s.id === id);
}
