import { describe, expect, it } from 'vitest';
import {
  CLOCK_WINDOW,
  clockOffset,
  clockRtt,
  pushSample,
  toHost,
  toLocal,
  type PingSample,
} from '../src/renderer/src/room/clock';
import {
  DRIFT_DEAD_MS,
  DRIFT_HARD_MS,
  DRIFT_MAX_RATE,
  driftCorrection,
  electHost,
  expectedPosition,
  joinSeekTarget,
} from '../src/renderer/src/room/playhead';

/** A round trip that left at sentAt, took rtt ms and saw a host clock offset ms ahead. */
const trip = (sentAt: number, rtt: number, offset: number): PingSample => ({
  sentAt,
  receivedAt: sentAt + rtt,
  hostAt: sentAt + rtt / 2 + offset,
});

describe('clock offset', () => {
  it('reads both directions of travel with no round trip at zero', () => {
    expect(clockOffset([trip(1000, 0, 4000)])).toBe(4000);
  });

  it('finds the offset through a symmetric round trip', () => {
    expect(clockOffset([trip(1000, 40, 4000)])).toBe(4000);
  });

  it('trusts the fastest round trips over the stalled ones', () => {
    // two clean trips and one that queued for a second while claiming a wild offset
    const samples = [trip(1000, 40, 4000), trip(3000, 50, 4000), trip(5000, 60, 4000), trip(7000, 1000, 5000)];
    expect(clockOffset(samples)).toBe(4000);
  });

  it('has no opinion before the first trip came back', () => {
    expect(clockOffset([])).toBeNull();
  });

  it('ignores samples that travelled back in time', () => {
    expect(clockOffset([trip(2000, -1000, 0)])).toBeNull();
  });

  it('reports the best round trip, not the average one', () => {
    expect(clockRtt([trip(0, 400, 0), trip(0, 30, 0), trip(0, 90, 0)])).toBe(30);
    expect(clockRtt([])).toBeNull();
  });

  it('translates stamps both ways without losing a millisecond', () => {
    expect(toLocal(5020, 4000)).toBe(1020);
    expect(toHost(1020, 4000)).toBe(5020);
  });

  it('keeps a short window of samples so a room follows a clock change', () => {
    let samples: PingSample[] = [];
    for (let i = 0; i < CLOCK_WINDOW + 5; i += 1) samples = pushSample(samples, trip(i * 1000, 40, 4000));
    expect(samples).toHaveLength(CLOCK_WINDOW);
    expect(samples[0].sentAt).toBe(5000);
  });
});

describe('playhead', () => {
  const anchor = { pos: 30, at: 1_000_000 };

  it('carries the position forward by the time since the stamp', () => {
    expect(expectedPosition(anchor, 1_000_000)).toBe(30);
    expect(expectedPosition(anchor, 1_030_000)).toBe(60);
  });

  it('does not run backwards on a stamp from the future', () => {
    expect(expectedPosition(anchor, 999_000)).toBe(30);
  });

  it('holds still while the room is paused', () => {
    expect(expectedPosition(anchor, 1_045_000, true)).toBe(30);
  });

  it('honours a host rate other than one', () => {
    expect(expectedPosition({ pos: 10, at: 0, rate: 2 }, 5000)).toBe(20);
  });

  it('never reports a negative position', () => {
    expect(expectedPosition({ pos: 0.1, at: 0 }, 0)).toBe(0.1);
  });

  it('joins at the same place the host is in', () => {
    // host said 30 s at host 1_000_000; our clock is 4 s behind, so that stamp is
    // 996_000 on ours, and 12 s have passed since
    expect(joinSeekTarget({ pos: 30, at: 1_000_000 }, 1_008_000, 4000)).toBe(42);
  });
});

describe('drift correction', () => {
  it('leaves a playhead inside the dead zone alone', () => {
    expect(driftCorrection(100, 100)).toEqual({ delta: 0, rate: 1, seekTo: null });
    const tiny = driftCorrection(100 + DRIFT_DEAD_MS / 1000 / 2, 100);
    expect(tiny.rate).toBe(1);
    expect(tiny.seekTo).toBeNull();
  });

  it('slows down when we are ahead and speeds up when we are behind', () => {
    const ahead = driftCorrection(100.1, 100);
    expect(ahead.seekTo).toBeNull();
    expect(ahead.rate).toBeLessThan(1);
    expect(ahead.rate).toBeGreaterThanOrEqual(1 - DRIFT_MAX_RATE);
    const behind = driftCorrection(99.9, 100);
    expect(behind.rate).toBeGreaterThan(1);
    expect(behind.rate).toBeLessThanOrEqual(1 + DRIFT_MAX_RATE);
  });

  it('never nudges past the pitch cap', () => {
    for (const delta of [-0.2, -0.05, 0.05, 0.2]) {
      const { rate } = driftCorrection(100 + delta, 100);
      expect(Math.abs(rate - 1)).toBeLessThanOrEqual(DRIFT_MAX_RATE + 1e-12);
    }
  });

  it('seeks when a nudge can no longer hide the gap', () => {
    const stall = driftCorrection(90, 100);
    expect(stall.seekTo).toBe(100);
    expect(stall.rate).toBe(1);
    expect(stall.delta).toBeCloseTo(-10, 6);
    const jumped = driftCorrection(100 + DRIFT_HARD_MS / 1000 + 0.01, 100);
    expect(jumped.seekTo).toBe(100);
  });

  it('never seeks behind the start of the track', () => {
    expect(driftCorrection(0, -5).seekTo).toBe(0);
  });
});

describe('host election', () => {
  it('picks the same peer from the same set however it is ordered', () => {
    const ids = ['peer-c', 'peer-a', 'peer-b'];
    expect(electHost(ids)).toBe('peer-a');
    expect(electHost(['peer-a', 'peer-b', 'peer-c'])).toBe('peer-a');
  });

  it('has no host in an empty room', () => {
    expect(electHost([])).toBeNull();
  });
});
