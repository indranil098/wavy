// Ported from AutoMix (https://github.com/heydavidf/automix) via BitChord
// (https://github.com/kushagrasinghx/BitChord), Copyright (C) 2026 David
// Finnegan, AGPL-3.0-only. See ./NOTICE.md in this folder.
//
// Which bars to repeat when the outro is too short for the blend. AutoMix
// loops whole phrases only, and never across a breakdown; it also refuses a
// loop that would catch a vocal, which needs per-beat features this app does
// not compute yet (see NOTICE.md).

import type { TrackAnalysis } from '../analysis';
import { gridOf, phraseAtOrBefore } from './grid';

/** A phrase is 32 beats; four bars is the shortest phrase DJs loop. */
export const LOOP_BARS = 4;
/** Below this the loop is silence, and above it the section is not steady. */
export const MIN_LOOP_ENERGY = 0.08;
export const MAX_LOOP_VARIATION = 0.5;

export interface LoopRegion {
  /** Track seconds; the region is [start, end) and whole bars long. */
  start: number;
  end: number;
}

/**
 * The last whole phrase before [beforeSec], when its energy holds steady.
 * Null means: do not loop this track, let the blend handle it.
 */
export function loopRegionOf(a: TrackAnalysis, beforeSec: number): LoopRegion | null {
  const grid = gridOf(a);
  if (!grid) return null;
  const end = phraseAtOrBefore(grid, Math.min(beforeSec, a.durationSec));
  const start = end - LOOP_BARS * grid.barSec;
  if (end <= start || start < 0) return null;
  if (!steadyEnergy(a, start, end)) return null;
  return { start, end };
}

/** A drop or a breakdown inside the loop is audible every four bars. */
export function steadyEnergy(a: TrackAnalysis, startSec: number, endSec: number): boolean {
  const curve = a.energyCurve;
  // one value per second; without it there is nothing to judge, so allow
  if (curve.length === 0) return true;
  const from = Math.max(0, Math.floor(startSec));
  const to = Math.min(curve.length, Math.ceil(endSec));
  if (to - from < 2) return false;
  const slice = curve.slice(from, to);
  const mean = slice.reduce((sum, v) => sum + v, 0) / slice.length;
  if (mean < MIN_LOOP_ENERGY) return false;
  const variance = slice.reduce((sum, v) => sum + (v - mean) ** 2, 0) / slice.length;
  return Math.sqrt(variance) / mean < MAX_LOOP_VARIATION;
}
