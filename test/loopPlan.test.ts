import { describe, expect, it } from 'vitest';
import type { TrackAnalysis } from '../src/renderer/src/audio/analysis';
import { LOOP_BARS, loopRegionOf, steadyEnergy } from '../src/renderer/src/audio/automix/loopPlan';

function track(over: Partial<TrackAnalysis> = {}): TrackAnalysis {
  const durationSec = 320;
  return {
    videoId: 'x',
    durationSec,
    bpm: 120,
    beatSec: 0.5,
    firstBeatSec: 0,
    gridConfidence: 0.9,
    camelot: 8,
    keyName: 'C',
    keyConfidence: 0.8,
    energy: 0.6,
    energyCurve: new Array(durationSec).fill(0.6),
    introEndSec: 30,
    outroStartSec: 300,
    ...over
  };
}

describe('loop region', () => {
  it('takes the last whole phrase and is four bars long', () => {
    const region = loopRegionOf(track(), 320)!;
    expect(region.end).toBe(320);
    expect(region.end - region.start).toBeCloseTo(LOOP_BARS * 2, 6);
  });

  it('snaps back to the phrase grid when the playhead is mid-bar', () => {
    const region = loopRegionOf(track(), 315.4)!;
    expect(region.end).toBe(304);
  });

  it('refuses a track with no grid', () => {
    expect(loopRegionOf(track({ bpm: null, beatSec: null }), 320)).toBeNull();
  });

  it('refuses a loop that would catch a breakdown', () => {
    const curve = new Array(320).fill(0.6);
    for (let i = 310; i < 318; i += 1) curve[i] = 0.1;
    expect(loopRegionOf(track({ energyCurve: curve }), 320)).toBeNull();
  });

  it('allows a steady section, and a loop with no energy data', () => {
    expect(steadyEnergy(track(), 300, 320)).toBe(true);
    expect(loopRegionOf(track({ energyCurve: [] }), 320)).not.toBeNull();
    expect(steadyEnergy(track({ energyCurve: new Array(320).fill(0.01) }), 300, 320)).toBe(false);
  });
});
