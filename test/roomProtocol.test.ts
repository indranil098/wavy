import { describe, expect, it } from 'vitest';
import {
  MAX_QUEUE,
  fromRoomTrack,
  parseRoomMessage,
  queueKey,
  sanitizeQueue,
  sanitizeSnapshot,
  sanitizeTrack,
  toRoomTrack,
} from '../src/renderer/src/room/protocol';
import type { Track } from '../src/shared/types';

const track = (over: Partial<Track> = {}): Track => ({
  videoId: 'dQw4w9WgXcQ',
  title: 'Never Gonna Give You Up',
  author: 'Rick Astley',
  thumb: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  ...over,
});

const snapshot = (over: Record<string, unknown> = {}) => ({
  v: 1,
  hostUserId: 'user-host',
  at: 1_000_000,
  position: 30,
  playing: true,
  index: 0,
  track: toRoomTrack(track()),
  queue: [toRoomTrack(track())],
  queueKey: 'dQw4w9WgXcQ',
  queueSource: 'Home',
  rev: 1,
  ...over,
});

describe('room tracks', () => {
  it('crosses the wire and comes back whole', () => {
    const input = track({ duration: 213, album: 'Whenever You Need Somebody', isVideo: true });
    expect(fromRoomTrack(toRoomTrack(input))).toEqual(input);
  });

  it('drops a hostile video id', () => {
    expect(sanitizeTrack({ videoId: '../../evil', title: 'x', author: '' })).toBeNull();
    expect(sanitizeTrack({ videoId: 'abc', title: 'x', author: '' })).toBeNull();
  });

  it('requires a title', () => {
    expect(sanitizeTrack({ videoId: 'dQw4w9WgXcQ', title: '  ', author: '' })).toBeNull();
  });

  it('keeps thumbnails on the hosts the app already trusts', () => {
    const ok = sanitizeTrack({ ...toRoomTrack(track()), thumb: 'https://yt3.googleusercontent.com/a' });
    expect(ok?.thumb).toBe('https://yt3.googleusercontent.com/a');
    const bad = sanitizeTrack({ ...toRoomTrack(track()), thumb: 'https://evil.example/x.jpg' });
    expect(bad?.thumb).toBeUndefined();
    const http = sanitizeTrack({ ...toRoomTrack(track()), thumb: 'http://i.ytimg.com/x.jpg' });
    expect(http?.thumb).toBeUndefined();
  });

  it('clamps metadata instead of trusting it', () => {
    const long = 'x'.repeat(500);
    const out = sanitizeTrack({ videoId: 'dQw4w9WgXcQ', title: long, author: long });
    expect(out?.title).toHaveLength(200);
    expect(out?.author).toHaveLength(120);
  });
});

describe('queues', () => {
  it('keeps the order it was given and drops what cannot be played', () => {
    const list = sanitizeQueue([
      toRoomTrack(track()),
      { videoId: 'bad', title: '' },
      toRoomTrack(track({ videoId: 'abcdefghijk' })),
    ]);
    expect(list?.map((t) => t.videoId)).toEqual(['dQw4w9WgXcQ', 'abcdefghijk']);
  });

  it('never accepts more entries than a room can hold', () => {
    const many = Array.from({ length: MAX_QUEUE + 50 }, () => toRoomTrack(track()));
    expect(sanitizeQueue(many)).toHaveLength(MAX_QUEUE);
  });

  it('keys a queue by its tracks in order', () => {
    const a = track();
    const b = track({ videoId: 'abcdefghijk' });
    expect(queueKey([a, b])).toBe('dQw4w9WgXcQ,abcdefghijk');
    expect(queueKey([b, a])).not.toBe(queueKey([a, b]));
  });
});

describe('snapshots', () => {
  it('accepts a well-formed snapshot', () => {
    const snap = sanitizeSnapshot(snapshot());
    expect(snap).not.toBeNull();
    expect(snap?.track?.title).toBe('Never Gonna Give You Up');
    expect(snap?.queue).toHaveLength(1);
    expect(snap?.playing).toBe(true);
  });

  it('rejects a snapshot stamped from nowhere', () => {
    expect(sanitizeSnapshot(snapshot({ at: Number.NaN }))).toBeNull();
    expect(sanitizeSnapshot(snapshot({ position: -1 }))).toBeNull();
    expect(sanitizeSnapshot(snapshot({ hostUserId: '' }))).toBeNull();
    expect(sanitizeSnapshot(snapshot({ v: 2 }))).toBeNull();
  });

  it('heals a queue that disagrees with the playing track', () => {
    const snap = sanitizeSnapshot(
      snapshot({
        track: toRoomTrack(track({ videoId: 'abcdefghijk' })),
        queue: [toRoomTrack(track())],
        index: 0,
      }),
    );
    expect(snap?.queue?.map((t) => t.videoId)).toEqual(['abcdefghijk']);
    expect(snap?.index).toBe(0);
  });

  it('clamps an index that ran past the end of a queue', () => {
    const snap = sanitizeSnapshot(snapshot({ index: 40 }));
    expect(snap?.index).toBe(0);
  });

  it('allows an empty room and a queue-less heartbeat', () => {
    const quiet = sanitizeSnapshot(snapshot({ track: null, queue: [], index: -1 }));
    expect(quiet?.track).toBeNull();
    const beat = sanitizeSnapshot(snapshot({ queue: undefined, queueKey: 'x' }));
    expect(beat?.queue).toBeUndefined();
    expect(beat?.queueKey).toBe('x');
  });
});

describe('messages', () => {
  it('parses each message the room uses', () => {
    expect(parseRoomMessage({ t: 'hello', v: 1, name: 'Asha' })).toEqual({ t: 'hello', v: 1, name: 'Asha' });
    expect(parseRoomMessage({ t: 'ping', v: 1, sentAt: 10 })).toEqual({ t: 'ping', v: 1, sentAt: 10 });
    expect(parseRoomMessage({ t: 'pong', v: 1, sentAt: 10, hostAt: 20 })).toEqual({
      t: 'pong',
      v: 1,
      sentAt: 10,
      hostAt: 20,
    });
    expect(parseRoomMessage({ t: 'resync', v: 1 })).toEqual({ t: 'resync', v: 1 });
    expect(parseRoomMessage({ t: 'control', v: 1, intent: { kind: 'seek', time: 90 } })).toEqual({
      t: 'control',
      v: 1,
      intent: { kind: 'seek', time: 90 },
    });
  });

  it('truncates names rather than trusting their length', () => {
    const parsed = parseRoomMessage({ t: 'hello', v: 1, name: 'x'.repeat(200) });
    expect(parsed && 'name' in parsed ? parsed.name.length : 0).toBe(24);
  });

  it('drops malformed or unknown messages', () => {
    for (const raw of [
      null,
      'hello',
      {},
      { t: 'nope', v: 1 },
      { t: 'ping', v: 1, sentAt: Number.NaN },
      { t: 'ping' },
    ]) {
      expect(parseRoomMessage(raw)).toBeNull();
    }
  });

  it('rejects a control that could move a playhead out of the track', () => {
    expect(parseRoomMessage({ t: 'control', v: 1, intent: { kind: 'seek', time: -4 } })).toBeNull();
    expect(
      parseRoomMessage({ t: 'control', v: 1, intent: { kind: 'seek', time: Number.POSITIVE_INFINITY } }),
    ).toBeNull();
    expect(parseRoomMessage({ t: 'control', v: 1, intent: { kind: 'playAt', index: -1 } })).toBeNull();
  });

  it('accepts a play intent only with a usable queue', () => {
    const good = parseRoomMessage({
      t: 'control',
      v: 1,
      intent: { kind: 'play', queue: [toRoomTrack(track())], index: 0 },
    });
    expect(good && 'intent' in good && good.intent.kind === 'play' ? good.intent.queue : []).toHaveLength(1);
    expect(parseRoomMessage({ t: 'control', v: 1, intent: { kind: 'play', queue: [], index: 0 } })).toBeNull();
    expect(
      parseRoomMessage({ t: 'control', v: 1, intent: { kind: 'play', queue: [toRoomTrack(track())], index: 4 } }),
    ).toBeNull();
  });

  it('accepts a welcome with and without a snapshot', () => {
    const withSnap = parseRoomMessage({ t: 'welcome', v: 1, name: 'Host', snapshot: snapshot() });
    expect(withSnap && 'snapshot' in withSnap && withSnap.snapshot ? withSnap.snapshot.position : null).toBe(30);
    expect(parseRoomMessage({ t: 'welcome', v: 1, name: 'Host', snapshot: null })).toEqual({
      t: 'welcome',
      v: 1,
      name: 'Host',
      snapshot: null,
    });
  });
});
