import { describe, expect, it } from 'vitest';
import { mergeLikes } from '../src/renderer/src/queue/mergeLikes';
import type { Track } from '../src/shared/types';

const track = (id: string, title = id): Track => ({ videoId: id, title, author: 'artist' });

const ids = (tracks: Track[]) => tracks.map((t) => t.videoId).join(',');

describe('mergeLikes', () => {
  it('takes the account list as the liked set', () => {
    const out = mergeLikes({ likes: { a: true }, likedTracks: [track('a')] }, [
      track('a'),
      track('b')
    ]);
    expect(ids(out.likedTracks)).toBe('a,b');
    expect(out.likes).toEqual({ a: true, b: true });
  });

  it('drops a local like the account no longer has', () => {
    const out = mergeLikes(
      { likes: { a: true, gone: true }, likedTracks: [track('a'), track('gone')] },
      [track('a')]
    );
    // unliked on the web: YouTube wins, and the map must not keep a stale true
    expect(out.likes.gone).toBe(false);
    expect(ids(out.likedTracks)).toBe('a');
  });

  it('never duplicates a track present in both', () => {
    const out = mergeLikes({ likes: { a: true }, likedTracks: [track('a')] }, [track('a')]);
    expect(ids(out.likedTracks)).toBe('a');
  });

  it('keeps remote order, newest first as YouTube sends it', () => {
    const out = mergeLikes({ likes: {}, likedTracks: [] }, [
      track('new'),
      track('mid'),
      track('old')
    ]);
    expect(ids(out.likedTracks)).toBe('new,mid,old');
  });

  it('survives an empty account list', () => {
    const out = mergeLikes({ likes: { a: true }, likedTracks: [track('a')] }, []);
    expect(out.likedTracks).toHaveLength(0);
    expect(out.likes.a).toBe(false);
  });

  it('ignores malformed remote entries', () => {
    const out = mergeLikes({ likes: {}, likedTracks: [] }, [
      { videoId: '', title: 'x', author: 'y' },
      track('ok')
    ]);
    expect(ids(out.likedTracks)).toBe('ok');
  });
});
