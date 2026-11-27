import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_WINDOW_OFFSET,
  ANALYSIS_WINDOW_SEC,
  analysisWindow,
  boundaries,
  gridFrom,
  rmsCurve,
  toCamelot
} from '../src/main/analysis/core';

describe('toCamelot', () => {
  it('maps the standard wheel entries', () => {
    expect(toCamelot('A', 'minor')).toEqual({ code: 8, name: 'A minor' });
    expect(toCamelot('C', 'major')).toEqual({ code: 8, name: 'C major' });
    expect(toCamelot('E', 'major')).toEqual({ code: 12, name: 'E major' });
    expect(toCamelot('Ab', 'minor')).toEqual({ code: 1, name: 'Ab minor' });
  });

  it('returns null for keys outside the table', () => {
    expect(toCamelot('H#', 'lydian')).toBeNull();
  });
});

describe('rmsCurve', () => {
  it('normalises to the loudest 250 ms window', () => {
    // 1 s at 44.1 kHz → four 250 ms frames; second frame is loudest
    const pcm = new Float32Array(44100);
    for (let i = 11025; i < 22050; i++) pcm[i] = 0.5;
    const curve = rmsCurve(pcm, 44100);
    expect(curve).toHaveLength(4);
    expect(Math.max(...curve)).toBeCloseTo(1, 5);
    expect(curve[0]).toBe(0);
    expect(curve[1]).toBeCloseTo(1, 5);
  });

  it('survives digital silence without dividing by zero', () => {
    const curve = rmsCurve(new Float32Array(44100), 44100);
    expect(curve.every((v) => Number.isFinite(v))).toBe(true);
  });
});

describe('boundaries', () => {
  it('reports seconds, not frame counts', () => {
    // 10 s of audio = 40 frames of 250 ms. The loud body is a minority of the
    // curve (frames 12-25) so the median stays at the quiet level, which is
    // what the threshold is derived from.
    const curve = Array.from({ length: 40 }, (_, i) => (i >= 12 && i <= 25 ? 1 : 0.1));
    const b = boundaries(curve);
    expect(b.introEnd).toBeCloseTo(3, 5); // frame 12 × 0.25 s
    expect(b.outroStart).toBeCloseTo(6.25, 5); // frame 25 × 0.25 s
  });

  it('handles an empty curve', () => {
    expect(boundaries([])).toEqual({ introEnd: 0, outroStart: 0 });
  });
});

describe('gridFrom', () => {
  it('derives the beat length from the median interval', () => {
    // 120 BPM with one 3 s outlier that a mean would smear in
    const beats = Array.from({ length: 20 }, (_, i) => i * 0.5);
    beats.push(beats[beats.length - 1] + 3);
    beats.push(beats[beats.length - 1] + 0.5);
    const { beatSec, gridConfidence } = gridFrom(beats, 120);
    expect(beatSec).toBeCloseTo(0.5, 5);
    expect(gridConfidence).toBeGreaterThan(0.5);
  });

  it('reports zero confidence for too few beats', () => {
    expect(gridFrom([0, 0.5, 1], 120).gridConfidence).toBe(0);
    expect(gridFrom([], null).beatSec).toBeNull();
  });

  it('falls back to the reported bpm when the grid is unusable', () => {
    const { beatSec, gridConfidence } = gridFrom([], 100);
    expect(beatSec).toBeCloseTo(0.6, 5);
    expect(gridConfidence).toBe(0);
  });
});

describe('analysisWindow', () => {
  it('uses the whole track when it is short enough', () => {
    expect(analysisWindow(60)).toEqual({ startSec: 0, endSec: 60 });
  });

  it('takes a bounded slice from a fifth in for long tracks', () => {
    const win = analysisWindow(400);
    expect(win.startSec).toBeCloseTo(400 * ANALYSIS_WINDOW_OFFSET, 5);
    expect(win.endSec - win.startSec).toBeCloseTo(ANALYSIS_WINDOW_SEC, 5);
    expect(win.endSec).toBeLessThanOrEqual(400);
  });
});
