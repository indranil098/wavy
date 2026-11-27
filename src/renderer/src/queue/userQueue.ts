/**
 * The user tier of the queue: BitChord's Play next / Add to queue, kept pure
 * so the rules are testable without a player.
 *
 * BitChord's timeline carries three tiers — `context` (the album, playlist or
 * search results you started from), `user` (what you hand-queued) and
 * `autoplay` (the radio tail). Only the user tier has insertion rules: Play
 * next lands at the head of the user block, Add to queue at its tail, and
 * jumping past a hand-queued track drops it — you had already decided to
 * skip it, and keeping it would queue it after the track you jumped to.
 */
import type { Track } from '../../../shared/types';

export type QueueTier = 'context' | 'user' | 'autoplay';

export interface QueueTrack extends Track {
  tier?: QueueTier;
  entryId?: string;
}

export const tierOf = (track: QueueTrack): QueueTier => track.tier ?? 'context';

let seq = 0;

function tag(track: Track, tier: QueueTier): QueueTrack {
  seq += 1;
  return { ...track, tier, entryId: tier.slice(0, 1) + '-' + seq.toString(36) };
}

/** Play next: straight after the playing track, above anything queued before. */
export function insertNext(queue: readonly QueueTrack[], index: number, track: Track): QueueTrack[] {
  const at = Math.max(0, Math.min(queue.length, index + 1));
  return [...queue.slice(0, at), tag(track, 'user'), ...queue.slice(at)];
}

/** Add to queue: the end of the list, behind the context tracks. */
export function appendToQueue(queue: readonly QueueTrack[], track: Track): QueueTrack[] {
  return [...queue, tag(track, 'user')];
}

/**
 * Clear up next: only what the listener hand-queued. The album or playlist the
 * queue was started from stays, which is what makes Clear undoable by simply
 * playing the collection again.
 */
export function clearUserUpNext(queue: readonly QueueTrack[], index: number): QueueTrack[] {
  return queue.filter((track, i) => i <= index || tierOf(track) !== 'user');
}

/**
 * Drag to reorder. The panel only ever shows what is ahead of the playing
 * track, so its list IS the queue's tail: replacing that tail reorders
 * everything ahead without the history or the playing track moving.
 */
export function reorderUpNext(
  queue: readonly QueueTrack[],
  index: number,
  upNext: readonly QueueTrack[]
): QueueTrack[] {
  return [...queue.slice(0, index + 1), ...upNext];
}

/**
 * Jump to [to]: hand-queued entries between the playing track and the target
 * were skipped, so they go. The returned index is the target's new position.
 */
export function jump(
  queue: readonly QueueTrack[],
  from: number,
  to: number
): { queue: QueueTrack[]; index: number } {
  if (to < 0 || to >= queue.length || to === from) return { queue: [...queue], index: to };
  if (to < from) return { queue: [...queue], index: to };
  const skipped = queue.slice(from + 1, to).filter((track) => tierOf(track) === 'user').length;
  if (skipped === 0) return { queue: [...queue], index: to };
  const next = queue.filter((track, i) => i <= from || i >= to || tierOf(track) !== 'user');
  return { queue: next, index: Math.max(0, Math.min(next.length - 1, to - skipped)) };
}
