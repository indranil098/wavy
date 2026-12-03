/*
 * The wire between listeners. Peer payloads are untrusted — a room code is a
 * password, not a proof of kindness — so everything that arrives is parsed
 * into a known shape and dropped when it disagrees. The snapshot covers what
 * the room needs and nothing else: a playhead, a queue, and who is driving.
 */

import type { Track } from '../../../shared/types';

export const ROOM_APP_ID = 'wavy.app/listen-together:v1';

/** The host plus three friends; Trystero enforces the same number on the wire. */
export const MAX_LISTENERS = 4;

/** Snapshots are re-sent on this beat even when nothing local changed. */
export const STATE_HEARTBEAT_MS = 2500;

/** Clock pings ride a slower loop than the playhead corrections. */
export const PING_INTERVAL_MS = 4000;

/** How often a guest reads the clock and nudges the playhead. */
export const SYNC_INTERVAL_MS = 1000;

/** A host that vanished gets this long to reappear before the room re-elects. */
export const HOST_GRACE_MS = 1800;

/** Far more than a station fills, small enough that a hostile peer cannot grow memory without bound. */
export const MAX_QUEUE = 200;

export const MAX_NAME_LENGTH = 24;

/** The subset of a track that crosses the wire — no urls, no ids for add-ons. */
export interface RoomTrack {
  videoId: string;
  title: string;
  author: string;
  authorId?: string;
  duration?: number;
  thumb?: string;
  album?: string;
  albumId?: string;
  isVideo?: boolean;
}

export interface RoomSnapshot {
  v: 1;
  /** The host's stable identity, not its connection id, so a reconnect keeps the chair. */
  hostUserId: string;
  /** When the host stamped this, on the host's clock. */
  at: number;
  /** Seconds into the track at `at`. */
  position: number;
  playing: boolean;
  index: number;
  track: RoomTrack | null;
  /** Present on track changes and full resyncs; absent on heartbeats. */
  queue?: RoomTrack[];
  /** Cheap identity for the queue, so a heartbeat need not carry it. */
  queueKey: string;
  queueSource?: string | null;
  rev: number;
}

export type ControlIntent =
  | { kind: 'toggle' }
  | { kind: 'next' }
  | { kind: 'prev' }
  | { kind: 'seek'; time: number }
  | { kind: 'playAt'; index: number }
  | { kind: 'play'; queue: RoomTrack[]; index: number };

export type RoomMessage =
  | { t: 'hello'; v: 1; name: string }
  | { t: 'welcome'; v: 1; name: string; snapshot: RoomSnapshot | null }
  | { t: 'profile'; v: 1; name: string }
  | { t: 'state'; v: 1; snapshot: RoomSnapshot }
  | { t: 'control'; v: 1; intent: ControlIntent }
  | { t: 'ping'; v: 1; sentAt: number }
  | { t: 'pong'; v: 1; sentAt: number; hostAt: number }
  | { t: 'resync'; v: 1 }
  | { t: 'bye'; v: 1; name?: string };

const TRACK_ID = /^[A-Za-z0-9_-]{6,24}$/;
const THUMB_HOSTS = [
  'i.ytimg.com',
  'i9.ytimg.com',
  'yt3.googleusercontent.com',
  'yt3.ggpht.com',
  'lh3.googleusercontent.com',
];

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, min: number, max: number): number | null =>
  finite(v) && Number.isInteger(v) && v >= min && v <= max ? v : null;

/** Only the thumbnail hosts the app already trusts; a peer must not make us fetch elsewhere. */
function safeThumb(raw: unknown): string | undefined {
  const url = text(raw, 500);
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return undefined;
    if (!THUMB_HOSTS.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`))) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function toRoomTrack(track: Track): RoomTrack {
  return {
    videoId: track.videoId,
    title: track.title,
    author: track.author,
    authorId: track.authorId,
    duration: track.duration,
    thumb: track.thumb,
    album: track.album,
    albumId: track.albumId,
    isVideo: track.isVideo,
  };
}

export function fromRoomTrack(track: RoomTrack): Track {
  return { ...track };
}

export function sanitizeTrack(raw: unknown): RoomTrack | null {
  if (!isObj(raw)) return null;
  const videoId = text(raw.videoId, 24);
  const title = text(raw.title, 200);
  if (!TRACK_ID.test(videoId) || !title) return null;
  const duration = finite(raw.duration) && raw.duration >= 0 && raw.duration <= 86_400 ? raw.duration : undefined;
  const out: RoomTrack = { videoId, title, author: text(raw.author, 120) };
  const authorId = text(raw.authorId, 64);
  if (authorId) out.authorId = authorId;
  if (duration !== undefined) out.duration = duration;
  const thumb = safeThumb(raw.thumb);
  if (thumb) out.thumb = thumb;
  const album = text(raw.album, 200);
  if (album) out.album = album;
  const albumId = text(raw.albumId, 64);
  if (albumId) out.albumId = albumId;
  if (raw.isVideo === true) out.isVideo = true;
  return out;
}

export function sanitizeQueue(raw: unknown): RoomTrack[] | null {
  if (!Array.isArray(raw)) return null;
  const out: RoomTrack[] = [];
  for (const entry of raw.slice(0, MAX_QUEUE)) {
    const track = sanitizeTrack(entry);
    if (!track) continue;
    out.push(track);
  }
  return out;
}

/** A cheap identity for a queue: the track ids, in order. */
export function queueKey(tracks: readonly Track[] | readonly RoomTrack[]): string {
  return tracks
    .slice(0, MAX_QUEUE)
    .map((t) => t.videoId)
    .join(',');
}

export function sanitizeSnapshot(raw: unknown): RoomSnapshot | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const hostUserId = text(raw.hostUserId, 64);
  if (!hostUserId || !finite(raw.at) || !finite(raw.position) || raw.position < 0 || raw.position > 86_400) return null;
  const playing = raw.playing === true;
  const rev = int(raw.rev, 0, Number.MAX_SAFE_INTEGER);
  if (rev === null) return null;
  const track = raw.track === null ? null : sanitizeTrack(raw.track);
  if (raw.track !== null && !track) return null;
  let queue: RoomTrack[] | undefined;
  if (raw.queue !== undefined) {
    const parsed = sanitizeQueue(raw.queue);
    if (!parsed) return null;
    queue = parsed;
  }
  let index = int(raw.index, -1, MAX_QUEUE * 2) ?? 0;
  if (queue && queue.length) {
    // a queue that disagrees with the reported track is not a room any more; keep
    // the track the host says is playing rather than seek into a stranger's list
    if (track && queue[index]?.videoId !== track.videoId) {
      queue = [track];
      index = 0;
    } else {
      index = Math.max(0, Math.min(index, queue.length - 1));
    }
  } else if (queue) {
    index = -1;
  }
  const out: RoomSnapshot = {
    v: 1,
    hostUserId,
    at: raw.at,
    position: raw.position,
    playing,
    index,
    track,
    queueKey: text(raw.queueKey, 4096),
    rev,
  };
  if (queue !== undefined) out.queue = queue;
  const queueSource = raw.queueSource === null ? null : text(raw.queueSource, 40);
  if (queueSource !== null && queueSource !== '') out.queueSource = queueSource;
  return out;
}

function sanitizeIntent(raw: unknown): ControlIntent | null {
  if (!isObj(raw)) return null;
  switch (raw.kind) {
    case 'toggle':
      return { kind: 'toggle' };
    case 'next':
      return { kind: 'next' };
    case 'prev':
      return { kind: 'prev' };
    case 'seek': {
      if (!finite(raw.time) || raw.time < 0 || raw.time > 86_400) return null;
      return { kind: 'seek', time: raw.time };
    }
    case 'playAt': {
      const index = int(raw.index, 0, MAX_QUEUE - 1);
      return index === null ? null : { kind: 'playAt', index };
    }
    case 'play': {
      const queue = sanitizeQueue(raw.queue);
      const index = int(raw.index, 0, MAX_QUEUE - 1);
      if (!queue || !queue.length || index === null || index >= queue.length) return null;
      return { kind: 'play', queue, index };
    }
    default:
      return null;
  }
}

/** Everything that arrives, turned into a message or dropped. */
export function parseRoomMessage(raw: unknown): RoomMessage | null {
  if (!isObj(raw) || raw.v !== 1 || typeof raw.t !== 'string') return null;
  switch (raw.t) {
    case 'hello':
      return { t: 'hello', v: 1, name: text(raw.name, MAX_NAME_LENGTH) };
    case 'welcome':
      return {
        t: 'welcome',
        v: 1,
        name: text(raw.name, MAX_NAME_LENGTH),
        snapshot: raw.snapshot === null ? null : sanitizeSnapshot(raw.snapshot),
      };
    case 'profile':
      return { t: 'profile', v: 1, name: text(raw.name, MAX_NAME_LENGTH) };
    case 'state': {
      const snapshot = sanitizeSnapshot(raw.snapshot);
      return snapshot ? { t: 'state', v: 1, snapshot } : null;
    }
    case 'control': {
      const intent = sanitizeIntent(raw.intent);
      return intent ? { t: 'control', v: 1, intent } : null;
    }
    case 'ping':
      return finite(raw.sentAt) ? { t: 'ping', v: 1, sentAt: raw.sentAt } : null;
    case 'pong':
      return finite(raw.sentAt) && finite(raw.hostAt)
        ? { t: 'pong', v: 1, sentAt: raw.sentAt, hostAt: raw.hostAt }
        : null;
    case 'resync':
      return { t: 'resync', v: 1 };
    case 'bye':
      return raw.name === undefined ? { t: 'bye', v: 1 } : { t: 'bye', v: 1, name: text(raw.name, MAX_NAME_LENGTH) };
    default:
      return null;
  }
}
