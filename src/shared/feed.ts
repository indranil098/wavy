/**
 * Pure home-feed helpers, shared by the main-process parsers and the renderer.
 * Kept free of any Electron/youtubei.js imports so the unit tests run on the
 * plain data shapes alone.
 */

import type { Track } from './types';

/**
 * Turn the IPC rejection into something a listener can act on. Electron wraps
 * main-process errors as "Error invoking remote method '…': Error: …"; that
 * prefix is noise, while the tail is the useful part (offline, timeout, HTTP).
 */
export function feedErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  let detail = raw;
  for (let i = 0; i < 3; i++) {
    detail = detail.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '');
  }
  detail = detail.replace(/\s+/g, ' ').trim();
  if (!detail) return 'The home feed failed to load. Check your connection and try again.';
  if (/timeout|timed out/i.test(detail)) {
    return 'The home feed timed out. Check your connection and try again.';
  }
  if (/ENOTFOUND|ECONN|ETIMEDOUT|ERR_INTERNET|ERR_NETWORK|ERR_CONNECTION|fetch failed|network|offline/i.test(detail)) {
    return "Couldn't reach YouTube. Check your internet connection and try again.";
  }
  return `The home feed failed to load: ${detail.slice(0, 160)}`;
}

export type FeedKind = 'song' | 'album' | 'playlist' | 'artist';

export interface FeedItem {
  id: string;
  kind: FeedKind;
  /** 'circle' for artist rows — the art renders round */
  shape?: 'circle' | 'square';
  title: string;
  subtitle: string;
  thumb?: string;
  /** real artist, split out of the composite subtitle when possible */
  author?: string;
  /** channel id of that artist, when the row links to their page */
  artistId?: string;
  duration?: number;
  album?: string;
  /** browse id of the album the song belongs to */
  albumId?: string;
}

export interface FeedSection {
  title: string;
  items: FeedItem[];
}

/** One mood/genre button scraped from the account's Explore page. */
export interface MoodItem {
  title: string;
  browseId: string;
  params: string;
}

/** Turn a feed/search song row into the playable shape the queue speaks. */
export function feedTrack(item: FeedItem): Track {
  return {
    videoId: item.id,
    title: item.title,
    // a card whose author could not be split out of the composite subtitle
    // still knows the artist in `subtitle` — dropping it left the byline blank
    author: item.author ?? item.subtitle,
    authorId: item.artistId,
    duration: item.duration,
    thumb: item.thumb,
    album: item.album,
    albumId: item.albumId
  };
}

/** Max sections kept after dedupe — the deep feed pages repeat forever. */
export const MAX_FEED_SECTIONS = 12;

/**
 * youtubei.js `Text.toString()` returns the literal 'N/A' when a node has no
 * runs — a truthy string that used to sneak past `if (!title) continue` and
 * render a blank shelf header. Pull real text out of the shapes we meet and
 * treat 'N/A' / '[object Object]' as missing.
 */
export function textOf(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string') return node.trim().toLowerCase() === 'n/a' ? '' : node;
  const n = node as {
    asString?: unknown;
    text?: unknown;
    runs?: Array<{ text?: string }>;
    title?: unknown;
  };
  if (typeof n.asString === 'string') return textOf(n.asString);
  if (Array.isArray(n.runs)) return textOf(n.runs.map((r) => r.text ?? '').join(''));
  if (n.title !== undefined && typeof n.title !== 'function') return textOf(n.title);
  if (n.text !== undefined && typeof n.text !== 'function') return textOf(n.text);
  const s = typeof node === 'object' ? '' : String(node);
  if (s) return s;
  // last resort: a Text instance's own toString (yields 'N/A' when empty)
  try {
    const str = String(node);
    return str === 'N/A' || str === '[object Object]' ? '' : str;
  } catch {
    return '';
  }
}

/**
 * Derive a playable kind from the node's `item_type`, not its class.
 * youtubei.js home-feed rows are MusicTwoRowItem / MusicResponsiveListItem
 * wrappers whose .item_type tells you what they actually are; classifying by
 * class made albums and artist channels `kind:'playlist'`, and getPlaylist then
 * threw on the channel id.
 */
export function pickKind(raw: { type?: string; item_type?: unknown; id?: string }): FeedKind {
  const t = String((raw as { item_type?: unknown }).item_type ?? '').trim().toUpperCase();
  if (t === 'SONG' || t === 'VIDEO' || t === 'NON_MUSIC_TRACK') return 'song';
  if (t === 'ALBUM') return 'album';
  if (t === 'ARTIST' || t === 'LIBRARY_ARTIST') return 'artist';
  if (t === 'PLAYLIST' || t === 'MIX') return 'playlist';
  // No item_type: the id prefix is what the browse endpoint expects.
  const id = raw.id ?? '';
  if (id.startsWith('MPREb') || id.startsWith('MPR')) return 'album';
  if (id.startsWith('UC')) return 'artist';
  if (id.startsWith('VL') || id.startsWith('PL') || id.startsWith('RD') || id.startsWith('OLAK')) {
    return 'playlist';
  }
  return raw.type === 'MusicResponsiveListItem' ? 'song' : 'playlist';
}

/**
 * Merge feed sections collected across continuation pages:
 * - same-titled sections (YTM legitimately repeats "Villain Mode" at different
 *   sizes) merge into one shelf instead of colliding as duplicate React keys
 * - items already seen on an earlier page are dropped
 * - output is capped so the last pages of filler can't grow without bound
 */
export function dedupeSections(sections: FeedSection[], maxSections = MAX_FEED_SECTIONS): FeedSection[] {
  const byTitle = new Map<string, FeedSection>();
  const seenIds = new Set<string>();
  for (const section of sections) {
    const title = section.title.trim();
    if (!title) continue;
    const existing = byTitle.get(title);
    const bucket = existing ?? { title, items: [] };
    for (const item of section.items) {
      if (!item.id || seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      bucket.items.push(item);
    }
    if (!existing) byTitle.set(title, bucket);
  }
  return [...byTitle.values()].filter((s) => s.items.length > 0).slice(0, maxSections);
}

/**
 * A small, stable seed from the local calendar day. Two calls on the same
 * day return the same number, so a shuffled row does not reorder on every
 * re-render or view switch.
 */
export function daySeed(now = new Date()): number {
  return now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
}

/** Deterministic Fisher–Yates; `seed` is any integer. */
export function seededShuffle<T>(items: T[], seed: number): T[] {
  let state = (seed >>> 0) || 1;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The mood row is curated, not alphabetical: these are the broad feelings
 * people actually pick from. Anything else the account's Explore page offers
 * fills the remaining slots in the order YouTube returned it, so a regional
 * or seasonal mood still appears when it is available.
 */
const MOOD_ORDER = [
  'Chill',
  'Romance',
  'Party',
  'Feel good',
  'Energize',
  'Workout',
  'Focus',
  'Sleep',
  'Sad',
  'Commute',
  'Gaming',
  'Monsoon'
];

export function pickMoods(items: MoodItem[], limit = 12): MoodItem[] {
  const byTitle = new Map(items.map((item) => [item.title.trim().toLowerCase(), item]));
  const out: MoodItem[] = [];
  for (const title of MOOD_ORDER) {
    const item = byTitle.get(title.toLowerCase());
    if (!item) continue;
    out.push(item);
    byTitle.delete(title.toLowerCase());
  }
  for (const item of byTitle.values()) {
    if (out.length >= limit) break;
    out.push(item);
  }
  return out.slice(0, limit);
}
