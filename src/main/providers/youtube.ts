import { Innertube, Platform } from 'youtubei.js';
import type { Track, QualityInfo, StreamInfo } from '../../shared/types';
import { mintContentPot } from './poToken';
import { storedCookie } from './auth';

// youtube.js (v18) requires a JS evaluator for deciphering stream URLs.
(Platform.shim as { eval: unknown }).eval = async (data: { output: string }) =>
  new Function(data.output)();

let yt: Innertube | null = null;
let ytAuthed: Innertube | null = null;
let authedWith: string | null = null;

async function getClient(): Promise<Innertube> {
  // signed-in client (account home feed, history, playlists) — rebuilt if cookies change
  const cookie = storedCookie();
  if (cookie) {
    if (!ytAuthed || authedWith !== cookie.slice(0, 64)) {
      ytAuthed = await Innertube.create({ cookie });
      authedWith = cookie.slice(0, 64);
    }
    return ytAuthed;
  }
  ytAuthed = null;
  if (!yt) {
    yt = await Innertube.create();
  }
  return yt;
}

export function isSignedIn(): boolean {
  return !!storedCookie();
}

/** Best-effort account profile via YouTube Music itself (only when signed in). */
export async function getClientAccountInfo(): Promise<{ name: string; email: string; thumb: string } | null> {
  const cookie = storedCookie();
  if (!cookie) return null;
  try {
    const client = await Innertube.create({ cookie });
    const info = (await client.account.getInfo()) as unknown as {
      name?: string;
      email?: string;
      thumbnail?: { contents?: Array<{ url: string }> } | { url?: string };
    };
    const thumb =
      (info.thumbnail as { contents?: Array<{ url: string }> } | undefined)?.contents?.slice(-1)[0]?.url ?? '';
    return {
      name: info.name ?? 'YouTube Music account',
      email: info.email ?? '',
      thumb
    };
  } catch (err) {
    console.error('[wavy] account info failed:', String(err).slice(0, 120));
  }
  // youtube.js can fail to parse YTM's account page — scrape the profile from
  // the page itself using the auth session's cookies
  try {
    const { authSession } = await import('./auth');
    const ses = authSession();
    const res = await ses.fetch('https://music.youtube.com/', {
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    if (res.ok) {
      const html = await res.text();
      const name = html.match(/"accountName"\s*:\s*"([^"]+)"/)?.[1] ?? html.match(/"personName"\s*:\s*"([^"]+)"/)?.[1];
      const email = html.match(/"email"\s*:\s*"([^"]+@[^"]+)"/)?.[1] ?? '';
      if (name) return { name, email, thumb: '' };
    }
  } catch {
    /* fall through */
  }
  return null;
}

// ---------------------------------------------------------------- search

// Search returns MusicShelf nodes; the actual songs are one level deeper.
function flattenSongs(result: {
  contents?: Array<{ type?: string; contents?: unknown[] }>;
}): unknown[] {
  const out: unknown[] = [];
  for (const shelf of result.contents ?? []) {
    if (shelf.type === 'MusicShelf' && Array.isArray(shelf.contents)) {
      out.push(...shelf.contents);
    }
  }
  return out;
}

// Thumbnails come as small (w60-h60); upscale the URL pattern for real covers.
function upscaleThumb(url: string): string {
  return url.replace(/=w\d+-h\d+/, '=w544-h544');
}


// ------------------------------------------------------------ home feed

export interface FeedItem {
  id: string;
  kind: 'song' | 'playlist';
  title: string;
  subtitle: string;
  thumb?: string;
}

export interface FeedSection {
  title: string;
  items: FeedItem[];
}

/** Account-driven YouTube Music home feed: quick picks, listen again, mixes… */
export async function getHomeFeed(): Promise<FeedSection[]> {
  const client = await getClient();
  let feed = (await client.music.getHomeFeed()) as unknown as {
    sections?: Array<{
      header?: { asString?: string; title?: { toString(): string } };
      contents?: Array<Record<string, unknown>>;
    }>;
    has_continuation?: boolean;
    getContinuation?: () => Promise<unknown>;
  };
  const out: FeedSection[] = [];
  let guard = 0;
  while (feed && guard++ < 6) {
    collectFeedSections(feed.sections ?? [], out);
    if (!feed.has_continuation || typeof feed.getContinuation !== 'function') break;
    feed = (await feed.getContinuation()) as typeof feed;
  }
  return out;
}

function collectFeedSections(
  sections: Array<{ header?: { asString?: string; title?: { toString(): string } }; contents?: Array<Record<string, unknown>> }>,
  out: FeedSection[]
): void {
  for (const section of sections) {
    const header = section.header as { asString?: string; title?: { toString(): string } } | undefined;
    const title = header?.asString ?? header?.title?.toString?.() ?? '';
    if (!title) continue;
    const items: FeedItem[] = [];
    for (const raw of section.contents ?? []) {
      const item = raw as {
        type?: string;
        id?: string;
        title?: { toString(): string };
        subtitle?: { toString(): string };
        thumbnail?: { contents?: Array<{ url: string }> } | Array<{ url: string }>;
      };
      const id = item.id;
      const name = item.title?.toString?.() ?? '';
      if (!id || !name) continue;
      const isSong = item.type === 'MusicResponsiveListItem';
      // list items wrap thumbnails in .contents; two-row cards are flat arrays
      const thumbRaw = item.thumbnail;
      const thumb = Array.isArray(thumbRaw)
        ? thumbRaw.slice(-1)[0]?.url
        : thumbRaw?.contents?.slice(-1)[0]?.url;
      items.push({
        id: isSong ? id : id.replace(/^VL/, ''),
        kind: isSong ? 'song' : 'playlist',
        title: name,
        subtitle: item.subtitle?.toString?.() ?? '',
        thumb: thumb
      });
    }
    if (items.length) out.push({ title, items });
  }
}

/** Load a playlist / mix into playable tracks. */
export async function getPlaylistTracks(playlistId: string): Promise<Track[]> {
  if (!playlistId) return [];
  const client = await getClient();
  const playlist = (await client.music.getPlaylist(playlistId)) as unknown as {
    items?: Array<{
      asMutable?: () => unknown;
      videoId?: string;
      id?: string;
      title?: { toString(): string };
      authors?: Array<{ name?: string }>;
      album?: { name?: string };
      duration?: { seconds?: number };
      thumbnail?: { contents?: Array<{ url: string }> };
    }>;
  };
  const out: Track[] = [];
  for (const raw of playlist.items ?? []) {
    const t = raw as {
      id?: string;
      title?: { toString(): string };
      authors?: Array<{ name?: string }>;
      album?: { name?: string } | null;
      duration?: { seconds?: number };
      thumbnail?: { contents?: Array<{ url: string }> };
    };
    const videoId = t.id;
    const title = t.title?.toString?.() ?? '';
    if (!videoId || !title) continue;
    const thumb = t.thumbnail?.contents?.slice(-1)[0]?.url;
    out.push({
      videoId,
      title,
      author: t.authors?.[0]?.name ?? '',
      album: t.album?.name || undefined,
      duration: t.duration?.seconds,
      thumb: thumb ? upscaleThumb(thumb) : undefined
    });
  }
  return out;
}


/** Live search suggestions (YouTube Music's own). */
export async function getSearchSuggestions(query: string): Promise<string[]> {
  if (!query.trim()) return [];
  try {
    const client = await getClient();
    const raw = (await client.music.getSearchSuggestions(query)) as unknown as Array<{
      contents?: Array<{ suggestion?: { toString(): string } }>;
    }>;
    const out: string[] = [];
    for (const entry of raw ?? []) {
      for (const c of entry.contents ?? []) {
        const text = c.suggestion?.toString?.() ?? '';
        if (text && !out.includes(text)) out.push(text);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function search(query: string): Promise<Track[]> {
  if (!query) return [];
  const client = await getClient();
  const res = await client.music.search(query, { type: 'song' });

  const items: Track[] = [];
  for (const raw of flattenSongs(res as never)) {
    const t = raw as {
      id?: string;
      title?: string;
      artists?: Array<{ name?: string }>;
      author?: unknown;
      album?: { name?: string };
      duration?: { seconds?: number };
      thumbnails?: Array<{ url: string }>;
    };
    const videoId = t.id;
    const title = t.title;
    if (!videoId || !title) continue;
    const author = t.artists?.[0]?.name ?? (typeof t.author === 'string' ? t.author : '') ?? '';
    const thumb = t.thumbnails?.[t.thumbnails.length - 1]?.url;
    items.push({
      videoId,
      title,
      author,
      album: t.album?.name || undefined,
      duration: t.duration?.seconds,
      thumb: thumb ? upscaleThumb(thumb) : undefined
    });
  }
  return items;
}

// ---------------------------------------------------------------- stream

interface CachedStream {
  url: string;
  quality: QualityInfo;
  ts: number;
  /** set when resolved from an alternate source (monochrome / jiosaavn) */
  source?: 'monochrome' | 'jiosaavn' | 'youtube';
  /** track metadata kept for re-routing when this source dies */
  track?: { videoId: string; title: string; author: string; album?: string; duration?: number };
}

export const streamCache = new Map<string, CachedStream>();
const STREAM_TTL = 5 * 60 * 60 * 1000; // URLs expire in ~6h; re-resolve at 5h

function kindOf(codec: string, bitrateKbps: number): QualityInfo['kind'] {
  if (codec === 'FLAC') return 'lossless';
  if (bitrateKbps >= 128) return 'high';
  return 'standard';
}

function qualityFrom(format: { mime_type?: string; bitrate?: number; audio_sample_rate?: number }): QualityInfo {
  const mime = format.mime_type ?? '';
  const codec = mime.includes('opus') ? 'OPUS' : mime.includes('mp4a') ? 'AAC' : mime.toUpperCase();
  const bitrate = Math.round((format.bitrate ?? 0) / 1000);
  const sampleRate = format.audio_sample_rate ?? 44100;
  return { codec, sampleRate, bitrate, kind: kindOf(codec, bitrate) };
}

interface AudioFormat {
  has_audio?: boolean;
  has_video?: boolean;
  bitrate?: number;
  mime_type?: string;
  audio_sample_rate?: number;
  url?: string;
  decipher?: (player: unknown) => Promise<string>;
}

function pickBestAudio(formats: AudioFormat[]): AudioFormat | undefined {
  return formats
    .filter((f) => f.has_audio && !f.has_video)
    .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
}

async function streamUrlFor(format: AudioFormat, player: unknown): Promise<string | undefined> {
  if (format.url) return format.url;
  if (typeof format.decipher === 'function') return format.decipher(player);
  return undefined;
}

/**
 * Resolve a deciphered, playable audio URL for a videoId (internal — main process only).
 * Primary: Music client (itag 251, opus ~160kbps @ 48kHz — the YTM "high" tier).
 * Fallback: iOS client (plain AAC URLs, no decipher needed).
 */
export async function getStream(
  videoId: string,
  force = false
): Promise<{ url: string; quality: QualityInfo } | null> {
  if (!videoId) return null;

  const cached = streamCache.get(videoId);
  if (!force && cached && Date.now() - cached.ts < STREAM_TTL) {
    return { url: cached.url, quality: cached.quality };
  }

  const client = await getClient();
  let best: AudioFormat | undefined;
  let url: string | undefined;

  // 1) Music client — proper YouTube Music quality
  let musicOk = false;
  let iosOk = false;
  try {
    const info = (await client.music.getInfo(videoId)) as unknown as {
      streaming_data?: { adaptive_formats?: AudioFormat[] };
    };
    best = pickBestAudio(info.streaming_data?.adaptive_formats ?? []);
    if (best) {
      url = await streamUrlFor(best, (client as unknown as { session?: { player?: unknown } }).session?.player);
      if (url) musicOk = true;
    }
  } catch (err) {
    console.error('[wavy] music getInfo failed:', err);
    best = undefined;
  }

  // 2) Fallback: iOS client returns plain, decipher-free URLs
  if (!url) {
    try {
      const info = (await client.getInfo(videoId, { client: 'IOS' })) as unknown as {
        streaming_data?: { adaptive_formats?: AudioFormat[] };
      };
      best = pickBestAudio(info.streaming_data?.adaptive_formats ?? []);
      if (best) {
        url = await streamUrlFor(best, (client as unknown as { session?: { player?: unknown } }).session?.player);
        if (url) iosOk = true;
      }
    } catch (err) {
      console.error('[wavy] ios getInfo failed:', err);
      best = undefined;
    }
  }

  if (!best || !url) {
    console.error(`[wavy] no stream for ${videoId} | music:${musicOk ? 'ok' : 'fail'} ios:${iosOk ? 'ok' : 'fail'}`);
    return null;
  }

  // Content-bound PO token per video — this is what lifts the 1 MiB gate.
  const pot = await mintContentPot(videoId);
  if (pot && !url.includes('pot=')) {
    url = `${url}&pot=${pot}`;
  }

  const quality = qualityFrom(best);
  streamCache.set(videoId, { url, quality, ts: Date.now() });
  return { url, quality };
}

/** IPC-facing resolve — never leaks the raw stream URL to the renderer. */
export async function resolveStream(videoId: string, force = false): Promise<StreamInfo | null> {
  const s = await getStream(videoId, force);
  if (!s) return null;
  return { videoId, quality: s.quality };
}
