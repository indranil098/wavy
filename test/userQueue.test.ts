import { describe, expect, it } from 'vitest';
import {
  appendToQueue,
  clearUserUpNext,
  insertNext,
  jump,
  reorderUpNext,
  tierOf,
  type QueueTrack
} from '../src/renderer/src/queue/userQueue';

const track = (id: string, tier?: QueueTrack['tier']): QueueTrack => ({
  videoId: id,
  title: id,
  author: 'artist',
  tier
});

const ids = (queue: QueueTrack[]) => queue.map((t) => t.videoId).join(',');

describe('user queue', () => {
  it('inserts Play next straight after the playing track', () => {
    const queue = [track('a'), track('b'), track('c')];
    const next = insertNext(queue, 0, { videoId: 'x', title: 'x', author: 'y' });
    expect(ids(next)).toBe('a,x,b,c');
    expect(tierOf(next[1])).toBe('user');
    expect(tierOf(next[0])).toBe('context');
  });

  it('inserts Play next above everything already hand-queued', () => {
    const queue = [track('a'), track('x', 'user'), track('b')];
    expect(ids(insertNext(queue, 0, { videoId: 'y', title: 'y', author: 'z' }))).toBe('a,y,x,b');
  });

  it('Add to queue appends behind the context', () => {
    const queue = [track('a'), track('b')];
    expect(ids(appendToQueue(queue, { videoId: 'z', title: 'z', author: 'q' }))).toBe('a,b,z');
  });

  it('clears only hand-queued tracks ahead of the player', () => {
    const queue = [track('a'), track('b'), track('x', 'user'), track('c'), track('y', 'user')];
    expect(ids(clearUserUpNext(queue, 1))).toBe('a,b,c');
  });

  it('leaves hand-queued tracks behind the player alone', () => {
    const queue = [track('x', 'user'), track('a'), track('b')];
    expect(ids(clearUserUpNext(queue, 1))).toBe('x,a,b');
  });

  it('drops the hand-queued tracks a jump skipped over', () => {
    const queue = [track('a'), track('x', 'user'), track('b'), track('y', 'user'), track('c')];
    const out = jump(queue, 0, 4);
    expect(ids(out.queue)).toBe('a,b,c');
    expect(out.queue[out.index].videoId).toBe('c');
  });

  it('keeps the context tracks a jump skipped over', () => {
    const queue = [track('a'), track('b'), track('c')];
    const out = jump(queue, 0, 2);
    expect(ids(out.queue)).toBe('a,b,c');
    expect(out.index).toBe(2);
  });

  it('never rewrites the queue when jumping backwards', () => {
    const queue = [track('a'), track('x', 'user'), track('b')];
    const out = jump(queue, 2, 0);
    expect(ids(out.queue)).toBe('a,x,b');
    expect(out.index).toBe(0);
  });

  it('reorders only what is ahead of the playing track', () => {
    const queue = [track('a'), track('b'), track('c'), track('d')];
    expect(ids(reorderUpNext(queue, 1, [queue[3], queue[2]]))).toBe('a,b,d,c');
  });

  it('leaves the history and the playing track in place when reordering', () => {
    const queue = [track('a'), track('b'), track('c')];
    const out = reorderUpNext(queue, 2, []);
    expect(ids(out)).toBe('a,b,c');
    expect(out[2].videoId).toBe('c');
  });

  it('drops tracks dragged out of the up-next list', () => {
    const queue = [track('a'), track('b'), track('c'), track('d')];
    expect(ids(reorderUpNext(queue, 0, [queue[2]]))).toBe('a,c');
  });
});
