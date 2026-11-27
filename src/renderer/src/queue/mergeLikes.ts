/**
 * Merging the local like cache with the account's Liked Music.
 *
 * Kept pure and free of Electron/network imports so the conflict rules are
 * testable on plain data — the store only wires it to Zustand.
 *
 * YouTube is the source of truth, exactly as the user asked. That is safe here
 * because the local cache can only hold likes YouTube doesn't know about in one
 * case: the user is signed *out*, and then this merge is never called at all.
 * While signed in, every like is written to the account immediately and rolled
 * back in the store if the write fails, so no local-only like lingers to be
 * resurrected on the next sync.
 */
import type { Track } from '../../../shared/types';

export interface LikesMerge {
  likes: Record<string, boolean>;
  likedTracks: Track[];
}

/**
 * Reconcile local likes with the account's Liked Music.
 *
 * The returned set is exactly what YouTube reports: a track liked on the web
 * appears, and a track unliked on the web disappears locally too. Remote order
 * is preserved, since that is the order the user sees on YouTube.
 */
export function mergeLikes(
  local: { likes: Record<string, boolean>; likedTracks: Track[] },
  remote: Track[]
): LikesMerge {
  const remoteById = new Map<string, Track>();
  for (const track of remote) {
    if (track?.videoId) remoteById.set(track.videoId, track);
  }

  const likes: Record<string, boolean> = {};
  const likedTracks: Track[] = [];
  for (const [videoId, track] of remoteById) {
    likes[videoId] = true;
    likedTracks.push(track);
  }

  // Clear local likes the account dropped. Without this the `likes` map keeps a
  // stale `true` and the heart stays lit on a song unliked on the web.
  for (const track of local.likedTracks) {
    if (track?.videoId && !remoteById.has(track.videoId)) likes[track.videoId] = false;
  }

  return { likes, likedTracks };
}
