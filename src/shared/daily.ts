/**
 * Daily Discovery fallback + deterministic day shuffle.
 *
 * The signed-in home feed supplies YouTube's Discover Mix when it is there;
 * this local mix is the instant first paint and the offline/no-feed fallback.
 * It is built only from the listener's own likes, saves and play history —
 * never from a global chart — so the top row always belongs to the account.
 */

import type { Track } from './types';
import { daySeed, seededShuffle, type FeedItem } from './feed';

/** A track record in the same shape Home cards/queues already speak. */
export function trackToFeedItem(track: Track): FeedItem {
  return {
    id: track.videoId,
    kind: 'song',
    title: track.title,
    subtitle: track.author,
    thumb: track.thumb,
    author: track.author,
    artistId: track.authorId,
    duration: track.duration,
    album: track.album,
    albumId: track.albumId
  };
}

function unique(items: FeedItem[]): FeedItem[] {
  const seen = new Set<string>();
  const out: FeedItem[] = [];
  for (const item of items) {
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/**
 * A 12–14 song local daily mix, stable for the calendar day.
 *
 * Preference order: liked songs → songs from the account home feed →
 * recently played. The first slice deliberately avoids the top of Recent so
 * the discovery row does not read as a copy of the row underneath it; when
 * there is not enough fresh material, recents fill the remainder.
 */
export function buildDailyFallback(
  recents: Track[],
  likedTracks: Track[],
  feed: FeedItem[],
  limit = 14,
  now = new Date()
): FeedItem[] {
  const recentIds = new Set(recents.slice(0, 10).map((t) => t.videoId));
  const liked = likedTracks.map(trackToFeedItem);
  const feedSongs = feed.filter((item) => item.kind === 'song');
  const fresh = unique([...liked, ...feedSongs]).filter((item) => !recentIds.has(item.id));
  const history = unique(recents.map(trackToFeedItem));
  const seed = daySeed(now);

  if (fresh.length >= 4) {
    const head = seededShuffle(fresh, seed).slice(0, limit);
    if (head.length >= limit) return head;
    // Backfill with history only after the fresh pool is exhausted, so the
    // row still opens on songs the listener has not just played.
    const tail = seededShuffle(history, seed + 1).filter((item) => !head.some((h) => h.id === item.id));
    return [...head, ...tail].slice(0, limit);
  }

  // A thin fresh pool still leads: shuffle only within fresh and history so
  // a liked song cannot be pushed off the row by a day seed.
  const head = seededShuffle(fresh, seed);
  const tail = seededShuffle(history, seed + 1).filter((item) => !head.some((h) => h.id === item.id));
  return [...head, ...tail].slice(0, limit);
}
