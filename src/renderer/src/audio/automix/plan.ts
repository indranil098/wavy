// Ported from AutoMix (https://github.com/heydavidf/automix) via BitChord
// (https://github.com/kushagrasinghx/BitChord), Copyright (C) 2026 David
// Finnegan, AGPL-3.0-only. See ./NOTICE.md in this folder.
//
// The pure half of BitChord's transition-scheduler.ts: given two analysed
// tracks and the playhead, decide what the join is, how long it lasts and
// where each track enters and leaves it. Nothing here touches an element, so
// every rule is testable in node.

import type { TrackAnalysis } from '../analysis';
import { BEATS_PER_BAR, downbeatAtOrAfter, gridOf, phraseAtOrAfter, phraseAtOrBefore } from './grid';
import type { Grid } from './grid';

/** Below this a beat grid is more likely confidently wrong than right. */
export const MIN_GRID_CONFIDENCE = 0.2;
/** A pair that cannot be beatmatched still mixes, this many bars at most. */
export const FILTER_MAX_BARS = 8;
/** No grid at all: equal-power fade, this long. */
export const CROSSFADE_SEC = 12;

/** Bass swap depth on a long blend, and the gentler one on a short blend. */
export const KILL_DB = -12;
export const SHORT_BLEND_KILL_DB = -6;
export const FULL_SWAP_MIN_BARS = 8;

export type BlendStyle = 'blend' | 'filter' | 'crossfade';

export interface BlendRequest {
  from: TrackAnalysis;
  to: TrackAnalysis;
  /** The user's bar count: a maximum, not a command. */
  bars: number;
  /** Where the outgoing track is now, in its own seconds. */
  fromTrackTime: number;
  /** Rate the outgoing deck is playing at (normally 1). */
  outRate?: number;
  /** Start on the outgoing's next downbeat instead of its natural mix-out. */
  forceNow?: boolean;
}

export interface BlendPlan {
  style: BlendStyle;
  /** Why a pair was not beatmatched, for the UI. */
  reason: string | null;
  /** Outgoing track time at the start of the blend. */
  mixOutTrackTime: number;
  /** Incoming track time at the start of the blend. */
  mixInTrackTime: number;
  /** Blend length in seconds of output time, at the outgoing tempo. */
  durationSec: number;
  /** The constant rate the incoming plays at through the blend. */
  rate: number;
  /** Bars the blend actually uses, after confidence scaling. */
  bars: number;
}

/**
 * Confidence-scaled blend length: the bar count is a ceiling. Two melodic
 * tracks over a shaky grid for 46 s is mush, so weaker grids get shorter
 * blends.
 */
export function effectiveBlendBars(requestedBars: number, fromConfidence: number, toConfidence: number): number {
  const conf = Math.min(fromConfidence, toConfidence);
  if (conf >= 0.6) return requestedBars;
  if (conf >= 0.45) return Math.min(requestedBars, 8);
  return Math.min(requestedBars, 4);
}

/** The half/double-time fold landing nearest 1, so 64 vs 128 still matches. */
export function foldedRate(outBpm: number, inBpm: number): number {
  const raw = outBpm / inBpm;
  return [raw, raw / 2, raw * 2].reduce((best, r) => (Math.abs(r - 1) < Math.abs(best - 1) ? r : best));
}

/**
 * Where the outgoing track hands over. The analysed outro is the musical
 * answer; the track end caps it, and a playhead already past both means the
 * next phrase. `blendInputSec` is how much of the outgoing the blend covers.
 */
function mixOutPoint(req: BlendRequest, grid: Grid, blendInputSec: number): number {
  const fromPos = Math.max(0, req.fromTrackTime);
  if (req.forceNow) return downbeatAtOrAfter(grid, fromPos);
  const outro = req.from.outroStartSec ?? req.from.durationSec;
  const latest = req.from.durationSec - blendInputSec - grid.barSec;
  let at = Math.min(phraseAtOrBefore(grid, outro - blendInputSec), phraseAtOrBefore(grid, latest));
  // the natural point is already behind the playhead: take the next phrase,
  // but never one past the end of the track (there would be nothing to mix)
  if (at < fromPos) {
    const lastBar = Math.max(0, req.from.durationSec - grid.barSec);
    at = Math.min(phraseAtOrAfter(grid, fromPos), lastBar);
  }
  return at;
}

/**
 * A pair with no outgoing grid: no beatmatch, no EQ moves, just an equal-power
 * fade. The incoming comes in at its intro end, which is all we know.
 */
function crossfade(req: BlendRequest, reason: string): BlendPlan {
  return {
    style: 'crossfade',
    reason,
    mixOutTrackTime: Math.max(0, req.fromTrackTime),
    mixInTrackTime: Math.max(0, req.to.introEndSec ?? 0),
    durationSec: CROSSFADE_SEC,
    rate: 1,
    bars: 0
  };
}

/**
 * A pair that cannot be beatmatched but still has a usable outgoing grid: the
 * incoming starts on its own downbeat while the outgoing drains through a
 * rising high-pass and the incoming's low-pass opens — two kicks at two
 * tempi never share full weight.
 */
function filterMix(req: BlendRequest, grid: Grid, toGrid: Grid | null, reason: string): BlendPlan {
  const outRate = req.outRate ?? 1;
  const barOutSec = grid.barSec / outRate;
  let bars = Math.max(1, Math.min(req.bars, FILTER_MAX_BARS));
  let blendInputSec = bars * barOutSec * outRate;
  let mixOutTrackTime = mixOutPoint(req, grid, blendInputSec);

  // never past the end: shorten to the bars that still fit
  const room = req.from.durationSec - 0.3 - mixOutTrackTime;
  if (blendInputSec > room) {
    bars = Math.max(1, Math.floor(room / grid.barSec));
    blendInputSec = bars * barOutSec * outRate;
  }

  const mixInTrackTime = toGrid ? toGrid.downbeatSec : Math.min(req.to.introEndSec ?? 0, 1);
  return {
    style: 'filter',
    reason,
    mixOutTrackTime,
    mixInTrackTime,
    durationSec: blendInputSec / outRate,
    rate: 1,
    bars
  };
}

/**
 * Plan the join between two tracks.
 *
 * The blend path is BitChord's: the incoming holds ONE constant rate (the
 * outgoing tempo folded against its own) for the whole overlap and is glided
 * back to 1 afterwards, so nothing drifts and the outgoing never has its
 * tempo bent under the listener. The incoming is placed so that its first
 * full-energy phrase lands at the end of the blend, which is where a DJ
 * brings the drop in.
 */
export function planBlend(req: BlendRequest): BlendPlan {
  const fromGrid = gridOf(req.from);
  if (!fromGrid || req.from.gridConfidence < MIN_GRID_CONFIDENCE) {
    return crossfade(req, 'this song has no beat grid at its end');
  }

  const toGrid = gridOf(req.to);
  if (!toGrid || req.to.gridConfidence < MIN_GRID_CONFIDENCE) {
    return filterMix(req, fromGrid, null, 'next song has no beat grid');
  }

  const outRate = req.outRate ?? 1;
  const effectiveFromBpm = fromGrid.bpm * outRate;
  const rate = foldedRate(effectiveFromBpm, toGrid.bpm);
  if (!stretchAllowed(rate)) {
    const gap = Math.round(Math.abs(rate - 1) * 100);
    return filterMix(req, fromGrid, toGrid, `tempos ${gap}% apart`);
  }

  const bars = effectiveBlendBars(req.bars, req.from.gridConfidence, req.to.gridConfidence);
  const durationSec = bars * BEATS_PER_BAR * (60 / effectiveFromBpm);
  const mixOutTrackTime = mixOutPoint(req, fromGrid, durationSec * outRate);

  // the incoming's first full-energy phrase arrives as the blend ends
  const fullEnergyPhrase = phraseAtOrAfter(toGrid, Math.max(req.to.introEndSec ?? 0, toGrid.downbeatSec));
  let mixInTrackTime = fullEnergyPhrase - durationSec * rate;
  if (mixInTrackTime < toGrid.downbeatSec) mixInTrackTime = toGrid.downbeatSec;

  return {
    style: 'blend',
    reason: null,
    mixOutTrackTime,
    mixInTrackTime,
    durationSec,
    rate,
    bars
  };
}

/** Bass swap depth for a plan: full on long blends, gentle on short ones. */
export function bassSwapDb(plan: BlendPlan): number {
  return plan.bars >= FULL_SWAP_MIN_BARS ? KILL_DB : SHORT_BLEND_KILL_DB;
}

/** The incoming song may be slowed 10% or sped up 25%, and no further. */
export const MAX_SLOW_DOWN = 0.1;
export const MAX_SPEED_UP = 0.25;

export function stretchAllowed(rate: number): boolean {
  return rate >= 1 - MAX_SLOW_DOWN && rate <= 1 + MAX_SPEED_UP;
}
