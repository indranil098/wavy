/**
 * YouTube Music's own lyrics, straight from InnerTube.
 *
 * Two calls, both keyed by the exact videoId:
 *   1. /next   (WEB_REMIX, through the app's client) → the "Lyrics" tab's MPLY browse id
 *   2. /browse (ANDROID_MUSIC)                      → timedLyricsData cues
 *
 * The client string is the whole trick. The same MPLY browse id answers with a
 * plain `musicDescriptionShelfRenderer` (text only) when asked as WEB_REMIX, and
 * with `elementRenderer … timedLyricsModel.lyricsData` — one start/end cue per
 * line — when asked as ANDROID_MUSIC. Older Android Music builds are rejected
 * with a 400, so the version below is pinned on purpose. If a track has no timed
 * cues, the plain shelf still gives us lyrics as a last-resort fallback.
 */
import { Innertube } from 'youtubei.js';
import type { LyricLine } from '../../shared/types';
import { getClient } from './youtube';
import { fetchChecked, readJsonCapped } from '../http';

const MUSIC_BROWSE = 'https://music.youtube.com/youtubei/v1/browse';
// the public WEB_REMIX key embedded in every music.youtube.com page load
const MUSIC_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const ANDROID_MUSIC_VERSION = '7.03.52';
const ANDROID_MUSIC_UA = `com.google.android.apps.youtube.music/${ANDROID_MUSIC_VERSION} (Linux; U; Android 14; en_US; Pixel 7 Build/UQ1A.240105.004) gzip`;
const BROWSE_MAX_BYTES = 4 * 1024 * 1024;

interface TimedCue {
  lyricLine?: string;
  cueRange?: { startTimeMilliseconds?: string; endTimeMilliseconds?: string };
}

/** Deep-first walk for the first object key match — InnerTube payloads nest deeply. */
function findKey(root: unknown, key: string): unknown {
  const stack: unknown[] = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const value of node) stack.push(value);
      continue;
    }
    const record = node as Record<string, unknown>;
    if (key in record) return record[key];
    for (const value of Object.values(record)) stack.push(value);
  }
  return undefined;
}

/** The Lyrics tab of the watch-next response carries the browse id we need. */
function lyricsBrowseId(root: unknown): string | null {
  const stack: unknown[] = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const value of node) stack.push(value);
      continue;
    }
    const record = node as Record<string, any>;
    const endpoint = record.browseEndpoint;
    const pageType = endpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
    if (pageType === 'MUSIC_PAGE_TYPE_TRACK_LYRICS' && typeof endpoint?.browseId === 'string') {
      return endpoint.browseId;
    }
    for (const value of Object.values(record)) stack.push(value);
  }
  return null;
}

function timedLines(data: unknown): LyricLine[] {
  const cues = findKey(data, 'timedLyricsData');
  if (!Array.isArray(cues)) return [];
  const lines: LyricLine[] = [];
  for (const cue of cues) {
    const { lyricLine, cueRange } = (cue ?? {}) as TimedCue;
    const text = (lyricLine ?? '').trim();
    const start = Number(cueRange?.startTimeMilliseconds);
    if (!text || !Number.isFinite(start)) continue;
    lines.push({ time: start / 1000, text });
  }
  return lines.sort((a, b) => a.time - b.time);
}

/** Untimed shelf text → one line per break; -1 marks it as unsynced downstream. */
function plainLines(raw: string): LyricLine[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^source:/i.test(line))
    .map((text) => ({ time: -1, text }));
}

async function timedLyrics(browseId: string, client: Innertube): Promise<LyricLine[]> {
  const context = client.session.context as {
    client?: { hl?: string; gl?: string; visitorData?: string };
  };
  const body = {
    context: {
      client: {
        clientName: 'ANDROID_MUSIC',
        clientVersion: ANDROID_MUSIC_VERSION,
        androidSdkVersion: 34,
        hl: context?.client?.hl ?? 'en',
        gl: context?.client?.gl ?? 'US',
        utcOffsetMinutes: 0,
        // the session's visitor id keeps the answer the same shape the app's
        // own InnerTube calls get — without it a burst of lookups degrades to
        // a generic page with no lyrics at all
        visitorData: context?.client?.visitorData
      },
      user: { lockedSafetyMode: false },
      request: { useSsl: true }
    },
    browseId
  };
  const res = await fetchChecked(`${MUSIC_BROWSE}?prettyPrint=false&alt=json&key=${MUSIC_KEY}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': ANDROID_MUSIC_UA,
      // client name 21 is ANDROID_MUSIC; the headers must match the context
      'X-YouTube-Client-Name': '21',
      'X-YouTube-Client-Version': ANDROID_MUSIC_VERSION
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) return [];
  return timedLines(await readJsonCapped(res, BROWSE_MAX_BYTES).catch(() => ({})));
}

export async function fetchYouTubeMusicLyrics(videoId: string): Promise<LyricLine[] | null> {
  try {
    const client = await getClient();

    const next = await client.actions.execute('/next', { videoId, client: 'YTMUSIC', parse: false });
    const browseId = lyricsBrowseId(next.data);
    if (browseId) {
      const timed = await timedLyrics(browseId, client).catch(() => []);
      if (timed.length) return timed;
    }

    // no timed cues (or no Android answer): the WEB_REMIX shelf still has text
    const shelf = await client.music.getLyrics(videoId).catch(() => undefined);
    const raw = shelf?.description?.toString().trim();
    if (raw) {
      const lines = plainLines(raw);
      if (lines.length) return lines;
    }
    return null;
  } catch {
    return null;
  }
}
