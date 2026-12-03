/*
 * Playhead arithmetic, kept away from the audio element so it can be tested
 * without one. Everything here assumes a synchronised clock: the playhead
 * module reads the host's anchor in *our* milliseconds, translated by the
 * offset the sync module estimated.
 */

/** Beyond this the drift is a seek, not a slip. */
export const DRIFT_HARD_MS = 220;

/** Inside the dead zone nothing is touched: chasing a few milliseconds only makes the pitch wobble. */
export const DRIFT_DEAD_MS = 18;

/** Never nudge harder than this — 1.5% is under two cents of pitch. */
export const DRIFT_MAX_RATE = 0.015;

/** A nudge closes the gap over this many seconds of catch-up. */
export const DRIFT_CATCHUP_SEC = 2;

export interface PlayheadAnchor {
  /** The position the host reported, in seconds into the track. */
  pos: number;
  /** When the host reported it, on our clock (already translated). */
  at: number;
  /** The host's own playbackRate — 1 in a Wavy room, but the loop does not assume it. */
  rate?: number;
}

/**
 * Where the song should be right now: the anchor carried forward at the rate
 * the host plays at. A stamp from the future is a clock estimate that has not
 * settled yet — count from the anchor instead of running the playhead back.
 */
export function expectedPosition(anchor: PlayheadAnchor, now: number, paused = false): number {
  const elapsedMs = now - anchor.at;
  const rate = anchor.rate ?? 1;
  const travelled = paused ? 0 : (Math.max(0, elapsedMs) / 1000) * rate;
  return Math.max(0, anchor.pos + travelled);
}

export interface DriftCorrection {
  /** Seconds of error: positive means we are ahead of the room. */
  delta: number;
  /** What to set playbackRate to; 1 when nothing needs doing. */
  rate: number;
  /** True when the gap is too wide to nudge away and needs a seek. */
  seekTo: number | null;
}

/**
 * The correction for one beat of the sync loop.
 *
 * Under the dead zone nothing moves. Past it the playhead is nudged by just
 * enough to close the gap over a couple of seconds, capped so the pitch never
 * becomes a trick. Past the hard limit — a stall, a laptop lid, a hand on the
 * scrubber — no nudge can catch up invisibly, so it seeks.
 */
export function driftCorrection(actual: number, expected: number): DriftCorrection {
  const delta = actual - expected;
  const gap = Math.abs(delta);
  if (gap >= DRIFT_HARD_MS / 1000) return { delta, rate: 1, seekTo: Math.max(0, expected) };
  if (gap <= DRIFT_DEAD_MS / 1000) return { delta, rate: 1, seekTo: null };
  const nudge = Math.max(-DRIFT_MAX_RATE, Math.min(DRIFT_MAX_RATE, -delta / DRIFT_CATCHUP_SEC));
  return { delta, rate: 1 + nudge, seekTo: null };
}

/**
 * Where a guest should drop in when it first hears the room: the host's stamp
 * translated onto the guest's clock, then carried forward to now.
 */
export function joinSeekTarget(anchor: PlayheadAnchor, nowLocal: number, offset: number): number {
  return expectedPosition({ ...anchor, at: anchor.at - offset }, nowLocal);
}

/**
 * Who drives. Lower ids win, which is arbitrary and stable — every peer
 * agrees on the same winner from the same set without a vote, so a room whose
 * host closed the window hands over without a second of everyone waiting to be
 * told.
 */
export function electHost(ids: readonly string[]): string | null {
  if (!ids.length) return null;
  return [...ids].sort()[0];
}
