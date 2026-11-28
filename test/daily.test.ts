import { describe, expect, it } from 'vitest';
import { buildDailyFallback, trackToFeedItem } from '../src/shared/daily';
import type { FeedItem } from '../src/shared/feed';
import type { Track } from '../src/shared/types';

function track(id: string, title = id): Track {
  return { videoId: id, title, author: 'Artist', duration: 180, thumb: `https://i.ytimg.com/vi/${id}/hq.jpg` };
}

function feedSong(id: string): FeedItem {
  return { id, kind: 'song', title: id, subtitle: 'Artist' };
}

const day = new Date(2026, 4, 12, 9, 0, 0);

describe('trackToFeedItem', () => {
  it('keeps the identity fields the queue and cards need', () => {
    expect(trackToFeedItem({ ...track('a', 'Song'), album: 'Album', albumId: 'MPREb_a', authorId: 'UC_a' })).toMatchObject({
      id: 'a',
      kind: 'song',
      title: 'Song',
      author: 'Artist',
      album: 'Album',
      albumId: 'MPREb_a',
      artistId: 'UC_a'
    });
  });
});

describe('buildDailyFallback', () => {
  it('prefers likes and account feed over just-played history', () => {
    const recents = Array.from({ length: 12 }, (_, i) => track(`r${i}`));
    const liked = [track('l1'), track('l2'), track('l3'), track('l4')];
    const feed = [feedSong('f1'), feedSong('r0'), feedSong('f2')];
    const out = buildDailyFallback(recents, liked, feed, 8, day);
    const freshIds = new Set(['l1', 'l2', 'l3', 'l4', 'f1', 'f2']);
    expect(out).toHaveLength(8);
    expect(out.slice(0, 4).every((i) => freshIds.has(i.id))).toBe(true);
    expect(out.some((i) => i.id === 'r0')).toBe(false);
    expect(new Set(out.map((i) => i.id)).size).toBe(8);
  });

  it('fills the tail from history when the fresh pool is thin', () => {
    const recents = Array.from({ length: 10 }, (_, i) => track(`r${i}`));
    const out = buildDailyFallback(recents, [track('l1')], [], 8, day);
    expect(out).toHaveLength(8);
    expect(out.some((i) => i.id === 'l1')).toBe(true);
    expect(out.filter((i) => i.id.startsWith('r')).length).toBe(7);
  });

  it('is stable for the same day and changes shape on another', () => {
    const recents = Array.from({ length: 20 }, (_, i) => track(`r${i}`));
    const liked = Array.from({ length: 10 }, (_, i) => track(`l${i}`));
    const a = buildDailyFallback(recents, liked, [], 12, day);
    const b = buildDailyFallback(recents, liked, [], 12, new Date(2026, 4, 12, 23, 0, 0));
    const c = buildDailyFallback(recents, liked, [], 12, new Date(2026, 4, 13, 9, 0, 0));
    expect(a.map((i) => i.id)).toEqual(b.map((i) => i.id));
    expect(a.map((i) => i.id)).not.toEqual(c.map((i) => i.id));
  });

  it('returns only the listener’s own catalogue and never invents tracks', () => {
    const out = buildDailyFallback([track('r1')], [], [], 5, day);
    expect(out.map((i) => i.id)).toEqual(['r1']);
    expect(buildDailyFallback([], [], [], 5, day)).toEqual([]);
  });
});
