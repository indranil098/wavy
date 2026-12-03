/*
 * The arithmetic of listening together, kept away from the audio element so it
 * can be tested without one.
 *
 * Two clocks are at work. The host stamps every snapshot with its own wall
 * clock; a guest has to read that stamp on the host's timeline, which is what
 * the offset estimate is for. And the element's clock drifts — a 44.1 kHz file
 * on a 48 kHz device hears different buffer sizes than the host's, so the same
 * song walked in lockstep for three minutes ends up tens of milliseconds apart.
 * Drift is corrected by nudging playbackRate by a fraction of a percent, never
 * by seeking: a seek is audible, a 0.2% nudge is not.
 */

/** One round trip to the host: when it left, when it came back, what the host said. */
export interface PingSample {
  /** Our own clock at send. */
  sentAt: number;
  /** Our own clock at receive. */
  receivedAt: number;
  /** The host's clock when it answered. */
  hostAt: number;
}

/** How many samples the offset rides on — enough to beat jitter, few enough to follow a clock jump. */
export const CLOCK_WINDOW = 9;

/** Beyond this the drift is a seek, not a slip. */
export const DRIFT_HARD_MS = 220;

/** Inside the dead zone nothing is touched: chasing a few milliseconds only makes the pitch wobble. */
export const DRIFT_DEAD_MS = 18;

/** Never nudge harder than this — 1.5% is about a cent of pitch, below what anyone names. */
export const DRIFT_MAX_RATE = 0.015;

/**
 * The best offset a set of round trips can give.
 *
 * A round trip is symmetric only if both hops took the same time; the one that
 * came back fastest had the least queueing in it, so it also had the least
 * error. So the estimate is the mean of the fastest few samples rather than of
 * all of them, and a stalled link that finally answers does not smear the
 * answer.
 */
export function clockOffset(samples: readonly PingSample[]): number | null {
  if (!samples.length) return null;
  const scored = samples
    .map((s) => ({
      rtt: s.receivedAt - s.sentAt,
      offset: s.hostAt - (s.sentAt + (s.receivedAt - s.sentAt) / 2),
    }))
    .filter((s) => s.rtt >= 0)
    .sort((a, b) => a.rtt - b.rtt);
  if (!scored.length) return null;
  const best = scored.slice(0, Math.max(1, Math.ceil(scored.length / 3)));
  return best.reduce((sum, s) => sum + s.offset, 0) / best.length;
}

/** The latest offset, ignoring the manoeuvring of a slow first sample. */
export function clockRtt(samples: readonly PingSample[]): number | null {
  if (!samples.length) return null;
  const rtts = samples.map((s) => s.receivedAt - s.sentAt).filter((r) => r >= 0);
  return rtts.length ? Math.min(...rtts) : null;
}

/** A stamp on the host's clock, read on ours. */
export function toLocal(hostAt: number, offset: number): number {
  return hostAt - offset;
}

/** Our clock, said on the host's. */
export function toHost(localAt: number, offset: number): number {
  return localAt + offset;
}

export interface PlayheadAnchor {
  /** The position the host reported, in seconds into the track. */
  pos: number;
  /** When it reported it, on the host's clock. */
  at: number;
  /** The host's own playbackRate, which is 1 in a Wavy room and may not be later. */
  rate?: number;
}

/**
 * Where the song should be right now: the anchor, carried forward at the rate
 * the host was playing it at. `nowLocal` is our clock, `offset` the estimate
 * that turns it into the host's.
 */
export function expectedPosition(anchor: PlayheadAnchor, nowLocal: number, offset: number, paused = false): number {
  const elapsedHost = nowLocal + offset - anchor.at;
  const rate = anchor.rate ?? 1;
  // a stamp from the future is a clock estimate that has not settled — count it
  // from the anchor rather than run the playhead backwards
  const travelled = paused ? 0 : (Math.max(0, elapsedHost) / 1000) * rate;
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
 * enough to close the gap over about two seconds, capped so the pitch never
 * becomes a trick. Past the hard limit — a stall, a tab that slept, a hand
 * that dragged the scrubber — no nudge can catch up invisibly, so it seeks.
 */
export function driftCorrection(actual: number, expected: number): DriftCorrection {
  const delta = actual - expected;
  const gap = Math.abs(delta);
  if (gap >= DRIFT_HARD_MS / 1000) return { delta, rate: 1, seekTo: Math.max(0, expected) };
  if (gap <= DRIFT_DEAD_MS / 1000) return { delta, rate: 1, seekTo: null };
  // close the gap over two seconds, signed: ahead means slow down
  const nudge = Math.max(-DRIFT_MAX_RATE, Math.min(DRIFT_MAX_RATE, -delta / 2));
  return { delta, rate: 1 + nudge, seekTo: null };
}

/**
 * Who drives. Lower ids win, which is arbitrary and stable — every peer
 * agrees on the same winner from the same set without a vote, so a room whose
 * host closed the window hands over without a stalled second of everyone
 * waiting to be told.
 */
export function electHost(ids: readonly string[]): string | null {
  if (!ids.length) return null;
  return ids.slice().sort()[0];
}

/**
 * How many milliseconds into a 0:00 recording a guest should drop in to land
 * on the host's playhead. Kept for the tests that pin the round trip:
 * position + (offset + latency) → the guest's first seek target.
 */
export function joinSeekTarget(anchor: PlayheadAnchor, nowLocal: number, offset: number): number {
  return expectedPosition(anchor, nowLocal, offset);
}
