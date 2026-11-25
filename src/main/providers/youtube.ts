import { Innertube, Platform } from 'youtubei.js';
import type { Track, QualityInfo, StreamInfo } from '../../shared/types';
import { mintContentPot } from './poToken';

// youtube.js (v18) requires a JS evaluator for deciphering stream URLs.
(Platform.shim as { eval: unknown }).eval = async (data: { output: string }) =>
  new Function(data.output)();

let yt: Innertube | null = null;

async function getClient(): Promise<Innertube> {
  if (!yt) {
    yt = await Innertube.create();
  }
  return yt;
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
}

const streamCache = new Map<string, CachedStream>();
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
