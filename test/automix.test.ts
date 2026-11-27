import { describe, expect, it } from 'vitest';
import type { TrackAnalysis } from '../src/renderer/src/audio/analysis';
import { beatAtOrAfter, downbeatAtOrAfter, gridOf, phraseAtOrAfter, phraseAtOrBefore } from '../src/renderer/src/audio/automix/grid';
import { Timeline } from '../src/renderer/src/audio/automix/timeline';
import {
  bassSwapDb,
  effectiveBlendBars,
  foldedRate,
  planBlend
} from '../src/renderer/src/audio/automix/plan';

function track(over: Partial<TrackAnalysis> = {}): TrackAnalysis {
  return {
    videoId: 'x',
    durationSec: 300,
    bpm: 120,
    beatSec: 0.5,
    firstBeatSec: 0,
    gridConfidence: 0.8,
    camelot: 8,
    keyName: 'C',
    keyConfidence: 0.8,
    energy: 0.6,
    energyCurve: [],
    introEndSec: 30,
    outroStartSec: 280,
    ...over
  };
}

describe('timeline', () => {
  it('is empty until something is scheduled', () => {
    const t = new Timeline();
    expect(t.trackTimeAt(5)).toBeNull();
    expect(t.rateAt(5)).toBe(0);
    expect(t.activeAt(5)).toBe(false);
    expect(t.ctxTimeAt(10)).toBeNull();
  });

  it('converts both ways, and stops dead when the deck does', () => {
    const t = new Timeline();
    t.add({ output: 10, input: 100, rate: 1, active: true });
    t.add({ output: 20, input: 150, rate: 0.5, active: true });
    t.add({ output: 30, input: 155, rate: 1, active: false });

    expect(t.trackTimeAt(12)).toBe(102);
    expect(t.ctxTimeAt(102)).toBe(12);
    expect(t.trackTimeAt(22)).toBe(151);
    expect(t.ctxTimeAt(151)).toBe(22);
    // a stopped deck reports where it stopped, not where it would have been
    expect(t.trackTimeAt(40)).toBe(155);
    expect(t.rateAt(40)).toBe(0);
    expect(t.activeAt(40)).toBe(false);
  });

  it('will not report a position behind the search start', () => {
    const t = new Timeline();
    t.add({ output: 10, input: 100, rate: 1, active: true });
    expect(t.ctxTimeAt(100, 11)).toBeNull();
    expect(t.ctxTimeAt(105, 11)).toBe(15);
  });

  it('drops every later point when a change is rescheduled', () => {
    const t = new Timeline();
    t.add({ output: 10, input: 100, rate: 1, active: true });
    t.add({ output: 20, input: 200, rate: 1, active: true });
    t.add({ output: 15, input: 120, rate: 1, active: true });
    // the point at 20 s is gone, so the line from 15 s is the one in force
    expect(t.trackTimeAt(25)).toBe(130);
  });

  it('clears', () => {
    const t = new Timeline();
    t.add({ output: 0, input: 0, rate: 1, active: true });
    expect(t.isEmpty).toBe(false);
    t.clear();
    expect(t.isEmpty).toBe(true);
  });
});

describe('grid', () => {
  it('needs a tempo to exist', () => {
    expect(gridOf(track({ bpm: null }))).toBeNull();
    expect(gridOf(track({ beatSec: null }))).toBeNull();
    expect(gridOf(track({ bpm: 0 }))).toBeNull();
  });

  it('derives bar and phrase lengths from the beat', () => {
    const g = gridOf(track({ bpm: 120, beatSec: 0.5 }))!;
    expect(g.barSec).toBe(2);
    expect(g.phraseSec).toBe(16);
  });

  it('snaps to beats, bars and phrases, anchored on the first downbeat', () => {
    const g = gridOf(track({ beatSec: 0.5, firstBeatSec: 0.25 }))!;
    expect(beatAtOrAfter(g, 0.3)).toBeCloseTo(0.75, 9);
    // 2.25 is behind the playhead, so the next bar downbeat is the one at 4.25
    expect(downbeatAtOrAfter(g, 2.3)).toBeCloseTo(4.25, 9);
    expect(phraseAtOrBefore(g, 17)).toBeCloseTo(16.25, 9);
    expect(phraseAtOrAfter(g, 16.25)).toBeCloseTo(16.25, 9);
  });
});

describe('blend planning', () => {
  const from = track({ bpm: 120, beatSec: 0.5, outroStartSec: 280 });
  const to = track({ bpm: 128, beatSec: 0.46875, introEndSec: 30 });

  it('beatmatches: one constant rate, incoming phrase landing at the end', () => {
    const p = planBlend({ from, to, bars: 8, fromTrackTime: 100 });
    expect(p.style).toBe('blend');
    expect(p.rate).toBeCloseTo(120 / 128, 9);
    expect(p.durationSec).toBeCloseTo(16, 9);
    // 8 bars at 120 BPM, back from the analysed outro at 280
    expect(p.mixOutTrackTime).toBeCloseTo(256, 9);
    // the incoming's full-energy phrase at 30 s arrives as the blend ends
    expect(p.mixInTrackTime).toBeCloseTo(15, 9);
    expect(p.bars).toBe(8);
  });

  it('folds half and double time before stretching', () => {
    expect(foldedRate(120, 64)).toBeCloseTo(0.9375, 9);
    // a 240 BPM track already sits on a 120 BPM grid in half time
    expect(foldedRate(120, 240)).toBe(1);
    expect(foldedRate(128, 120)).toBeCloseTo(128 / 120, 9);
  });

  it('scales the blend down on a shaky grid instead of trusting the bar count', () => {
    expect(effectiveBlendBars(16, 0.8, 0.8)).toBe(16);
    expect(effectiveBlendBars(16, 0.5, 0.9)).toBe(8);
    expect(effectiveBlendBars(16, 0.3, 0.3)).toBe(4);
  });

  it('falls back to a filter mix when the tempos are too far apart', () => {
    const p = planBlend({ from, to: track({ bpm: 90, beatSec: 60 / 90 }), bars: 8, fromTrackTime: 100 });
    expect(p.style).toBe('filter');
    expect(p.reason).toMatch(/33% apart/);
    expect(p.rate).toBe(1);
    expect(p.mixInTrackTime).toBe(0);
    expect(p.durationSec).toBeCloseTo(16, 9);
  });

  it('filters when the incoming has no grid, and crossfades when the outgoing has none', () => {
    const noGrid = planBlend({ from, to: track({ bpm: null, introEndSec: 12 }), bars: 8, fromTrackTime: 100 });
    expect(noGrid.style).toBe('filter');
    expect(noGrid.reason).toBe('next song has no beat grid');
    expect(noGrid.mixInTrackTime).toBe(1);

    const none = planBlend({ from: track({ bpm: null }), to, bars: 8, fromTrackTime: 100 });
    expect(none.style).toBe('crossfade');
    expect(none.durationSec).toBe(12);
    expect(none.mixInTrackTime).toBe(30);
  });

  it('jumps to the next downbeat when asked to mix now', () => {
    const p = planBlend({ from, to, bars: 8, fromTrackTime: 101, forceNow: true });
    expect(p.mixOutTrackTime).toBe(102);
  });

  it('never starts the blend past the end of the outgoing track', () => {
    const p = planBlend({ from, to, bars: 8, fromTrackTime: 299.5 });
    expect(p.mixOutTrackTime).toBeLessThanOrEqual(from.durationSec - 2);
  });

  it('picks the bass swap depth from the blend length', () => {
    expect(bassSwapDb(planBlend({ from, to, bars: 16, fromTrackTime: 100 }))).toBe(-12);
    expect(bassSwapDb(planBlend({ from, to, bars: 4, fromTrackTime: 100 }))).toBe(-6);
  });
});
