import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackAnalysis } from '../src/renderer/src/audio/analysis';

/**
 * AutoDJ lifecycle: the blend is armed on the outgoing beat, handed off once
 * at the midpoint, and every exit path releases `holdOn` — the flag that tells
 * the store to ignore element events. A stuck hold means a player that cannot
 * be paused and never advances to the next track, so it is asserted directly.
 *
 * The decks are mocked because node has no HTMLAudioElement, and the transition
 * is mocked so the 1 s tick can be driven with fake timers instead of rAF.
 */
const h = vi.hoisted(() => {
  const makeEl = () => {
    const el = {
      currentTime: 0,
      duration: 300,
      paused: false,
      playbackRate: 1,
      seeking: false
    } as {
      currentTime: number;
      duration: number;
      paused: boolean;
      playbackRate: number;
      seeking: boolean;
      play: ReturnType<typeof vi.fn>;
      pause: ReturnType<typeof vi.fn>;
    };
    el.play = vi.fn(async () => {
      el.paused = false;
    });
    el.pause = vi.fn(() => {
      el.paused = true;
    });
    return el;
  };
  const decks = [
    { label: 'A' as const, el: makeEl(), videoId: null as string | null, mixVolume: 1 },
    { label: 'B' as const, el: makeEl(), videoId: null as string | null, mixVolume: 0 }
  ];
  return {
    decks,
    front: 0,
    analyses: {} as Record<string, TrackAnalysis>,
    host: { next: null as { videoId: string; title: string; author: string } | null },
    schedule: vi.fn()
  };
});

vi.mock('../src/renderer/src/audio/decks', () => ({
  frontDeck: () => h.decks[h.front],
  backDeck: () => h.decks[h.front ? 0 : 1],
  deckFor: (el: unknown) => h.decks.find((d) => d.el === el) ?? null,
  isFront: (el: unknown) => el === h.decks[h.front].el,
  setMixVolume: (d: { mixVolume: number }, v: number) => {
    d.mixVolume = v;
  }
}));

vi.mock('../src/renderer/src/audio/transition', () => ({
  MIN_GRID_CONFIDENCE: 0.2,
  foldRate: () => 1,
  gridOf: (a: TrackAnalysis) =>
    a.bpm && a.beatSec
      ? { bpm: a.bpm, beatSec: a.beatSec, barSec: a.beatSec * 4, first: a.firstBeatSec ?? 0 }
      : null,
  phraseAtOrBefore: (_grid: unknown, sec: number) => sec,
  plannedBars: () => 4,
  stretchAllowed: () => true,
  // the real beat quantisation: the arm waits for the next outgoing beat
  quantizedStartDelayMs: (grid: { beatSec: number; first: number }, pos: number) =>
    Math.max(0, (grid.first + Math.ceil((pos + 0.04 - grid.first) / grid.beatSec) * grid.beatSec - pos) * 1000),
  scheduleTransition: h.schedule
}));

vi.mock('../src/renderer/src/audio/analysis', () => ({
  analysisOf: (id: string) => h.analyses[id] ?? null,
  ensureAnalysis: async () => null
}));

import { AutoDJ } from '../src/renderer/src/audio/autodj';

function analysisOf(videoId: string): TrackAnalysis {
  return {
    videoId,
    durationSec: 300,
    bpm: 128,
    beatSec: 0.5,
    firstBeatSec: 0,
    gridConfidence: 0.9,
    camelot: 8,
    keyName: 'C',
    keyConfidence: 0.8,
    energy: 0.6,
    energyCurve: [],
    introEndSec: 10,
    outroStartSec: 300
  };
}

/** The private 1 s decision tick, driven by hand so fake timers stay exact. */
function tick(dj: AutoDJ): Promise<void> {
  return (dj as unknown as { tick(): Promise<void> }).tick();
}

function makeDj() {
  const host = {
    current: () => ({ videoId: 'a', title: 'A', author: 'x' }),
    next: () => h.host.next,
    loadBack: async () => true,
    handoff: vi.fn(),
    finished: vi.fn(),
    forceNext: vi.fn()
  };
  const dj = new AutoDJ(host);
  // both transitions ship off; these tests cover the AutoMix blend path
  dj.configure('automix', 6);
  return { host, dj };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  h.front = 0;
  h.analyses = { a: analysisOf('a'), b: analysisOf('b') };
  h.host.next = { videoId: 'b', title: 'B', author: 'y' };
  h.decks[0].el.currentTime = 292; // the analysed mix-out point below
  h.decks[0].el.duration = 300;
  h.decks[0].el.paused = false;
  h.decks[0].mixVolume = 1;
  h.decks[1].el.currentTime = 0;
  h.decks[1].mixVolume = 0;
  h.schedule.mockReset();
  h.schedule.mockImplementation(() => ({
    t0: Date.now(),
    durationMs: 1000,
    style: 'speed-fade',
    reason: null,
    entryRate: 1,
    cancel: vi.fn()
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('blend arming', () => {
  it('holds element events while armed, then releases when the queue moves', async () => {
    const { dj } = makeDj();
    dj.start();
    await tick(dj);
    expect(dj.holdOn).toBe(true);
    expect(h.schedule).not.toHaveBeenCalled();

    // the user edits the queue during the one-beat wait for the outgoing beat
    h.host.next = { videoId: 'c', title: 'C', author: 'z' };
    vi.advanceTimersByTime(600);

    expect(h.schedule).not.toHaveBeenCalled();
    expect(dj.holdOn).toBe(false);
    expect(dj.mixing).toBe(false);
  });

  it('releases the hold when scheduling throws instead of freezing the player', async () => {
    h.schedule.mockImplementationOnce(() => {
      throw new Error('no audio graph');
    });
    const { dj } = makeDj();
    dj.start();
    await tick(dj);
    expect(dj.holdOn).toBe(true);

    vi.advanceTimersByTime(600);

    expect(dj.holdOn).toBe(false);
    expect(dj.snapshot.state).toBe('playing');
  });
});

describe('blend lifecycle', () => {
  async function startBlend() {
    const { dj, host } = makeDj();
    dj.start();
    await tick(dj); // arm on the next outgoing beat
    vi.advanceTimersByTime(600); // the arm timer fires
    return { dj, host };
  }

  it('hands off once at the midpoint and ends with the incoming deck audible', async () => {
    const { dj, host } = await startBlend();
    expect(h.schedule).toHaveBeenCalledTimes(1);
    expect(dj.snapshot.state).toBe('scheduled');
    expect(dj.holdOn).toBe(true);

    await tick(dj);
    expect(host.handoff).not.toHaveBeenCalled();

    vi.advanceTimersByTime(500); // halfway through the 1 s blend
    expect(host.handoff).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2100); // past the end of the blend and the next tick
    expect(host.handoff).toHaveBeenCalledTimes(1);
    expect(host.finished).toHaveBeenCalledTimes(1);
    expect(dj.holdOn).toBe(false);
    expect(dj.snapshot.state).toBe('playing');
    expect(h.decks[0].mixVolume).toBe(0);
    expect(h.decks[1].mixVolume).toBe(1);
    expect(h.decks[0].el.pause).toHaveBeenCalled();
  });

  it('cancel stops the fade, keeps the audible deck and silences the other', async () => {
    const { dj } = await startBlend();
    const plan = h.schedule.mock.results[0]!.value as { cancel: ReturnType<typeof vi.fn> };
    h.decks[0].mixVolume = 0.4;
    h.decks[1].mixVolume = 0.6;

    dj.cancel();

    expect(plan.cancel).toHaveBeenCalledTimes(1);
    expect(h.decks[0].mixVolume).toBe(1);
    expect(h.decks[1].mixVolume).toBe(0);
    expect(h.decks[1].el.pause).toHaveBeenCalled();
    expect(h.decks[1].el.playbackRate).toBe(1);
    expect(dj.holdOn).toBe(false);
    expect(dj.snapshot.state).toBe('playing');
  });
});
