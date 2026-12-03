/*
 * Two clocks are at work in a room. The host stamps every snapshot with its
 * own wall clock; a guest has to read that stamp on the host's timeline, which
 * is what the offset estimate is for.
 *
 * A round trip is symmetric only if both hops took the same time, and the one
 * that came back fastest had the least queueing in it — so it also had the
 * least error. The estimate is therefore the mean of the fastest third of the
 * samples in the window, not the mean of all of them: a stalled link that
 * finally answers must not smear the answer for everyone.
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

/** How many round trips the offset rides on — enough to beat jitter, few enough to follow a clock jump. */
export const CLOCK_WINDOW = 9;

/** The fastest few samples the estimate averages. */
export function clockOffset(samples: readonly PingSample[]): number | null {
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

/** The best round trip seen, as a one-number read on how well the room is talking. */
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

/** The newest samples, capped to the window. */
export function pushSample(samples: readonly PingSample[], next: PingSample): PingSample[] {
  return [...samples, next].slice(-CLOCK_WINDOW);
}
