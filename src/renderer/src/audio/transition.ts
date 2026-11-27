import type { TrackAnalysis } from './analysis';
import { deckFor } from './decks';
import { applyBlend, transportFor } from './automix/apply';
import { nowSec, toDateMs } from './automix/clock';
import { planBlend, stretchAllowed, type BlendPlan } from './automix/plan';

export { BEATS_PER_BAR } from './automix/grid';
export { stretchAllowed };
/** Below this a beat-lock is more likely confidently wrong than right. */
export const MIN_GRID_CONFIDENCE = 0.2;
export const FILTER_MAX_BARS = 8;

export type TransitionStyle = 'crossfade' | 'filter-fade' | 'speed-fade';

export interface TransitionPlan {
  /** Millisecond timestamp the blend starts (Date.now-based). */
  t0: number;
  /** Blend duration in ms. */
  durationMs: number;
  style: TransitionStyle;
  reason: string | null;
  /** The incoming deck's playbackRate during the blend. */
  entryRate?: number;
  outBpm?: number;
  targetBpm?: number;
  /** Stop the fade, the glide and the servos before they finish. */
  cancel: () => void;
}

/** The bar the grid was built with: barSec = 60/bpm x 4. */
export function gridOf(a: TrackAnalysis): { bpm: number; barSec: number; beatSec: number; first: number } | null {
  if (!a.bpm || !a.beatSec) return null;
  return { bpm: a.bpm, beatSec: a.beatSec, barSec: a.beatSec * 4, first: a.firstBeatSec ?? 0 };
}

/** Fold half/double-time so the stretch stays near 1. */
export function foldRate(fromBpm: number, toBpm: number): number {
  const raw = fromBpm / toBpm;
  return [raw, raw / 2, raw * 2].reduce((best, r) => (Math.abs(r - 1) < Math.abs(best - 1) ? r : best));
}

/** The last bar boundary at or before [sec], extrapolated before the analysed window. */
export function phraseAtOrBefore(grid: { barSec: number; first: number }, sec: number): number {
  return grid.first + Math.floor((sec - grid.first) / grid.barSec) * grid.barSec;
}

/** The first bar boundary at or after [sec], without skipping an early intro. */
export function downbeatAtOrAfter(grid: { barSec: number; first: number }, sec: number): number {
  return grid.first + Math.ceil((sec - grid.first) / grid.barSec) * grid.barSec;
}

/** First grid beat at or after [sec], including beats before the analysed window. */
export function beatAtOrAfter(grid: { beatSec: number; first: number }, sec: number): number {
  return grid.first + Math.ceil((sec - grid.first) / grid.beatSec) * grid.beatSec;
}

/** Delay to the next outgoing beat. A short lead avoids scheduling in the past. */
export function quantizedStartDelayMs(grid: { beatSec: number; first: number }, positionSec: number): number {
  return Math.max(0, (beatAtOrAfter(grid, positionSec + 0.04) - positionSec) * 1000);
}

/** Confidence-scaled blend length: weak grids get short blends, never mush. */
export function effectiveBlendBars(requestedBars: number, fromConf: number, toConf: number): number {
  const conf = Math.min(fromConf, toConf);
  if (conf >= 0.6) return requestedBars;
  if (conf >= 0.45) return Math.min(requestedBars, 8);
  return Math.min(requestedBars, 4);
}

/** The bars the scheduler will use for this pair. */
export function plannedBars(requestedBars: number, from: TrackAnalysis, to: TrackAnalysis | null): number {
  const fromGrid = gridOf(from);
  if (!fromGrid) return Math.min(requestedBars, FILTER_MAX_BARS);
  if (!to) return Math.min(requestedBars, FILTER_MAX_BARS);
  const toGrid = gridOf(to);
  if (!toGrid || to.gridConfidence < MIN_GRID_CONFIDENCE) return Math.min(requestedBars, FILTER_MAX_BARS);
  if (!stretchAllowed(foldRate(fromGrid.bpm, toGrid.bpm))) return Math.min(requestedBars, FILTER_MAX_BARS);
  return effectiveBlendBars(requestedBars, from.gridConfidence, to.gridConfidence);
}

export interface TransitionRequest {
  fromEl: HTMLAudioElement;
  toEl: HTMLAudioElement;
  fromAnalysis: TrackAnalysis;
  toAnalysis: TrackAnalysis;
  bars: number;
}

/** Crossfade is a plain fade, so it needs no grid: 0.5 s is the floor, 20 the ceiling. */
export const MIN_CROSSFADE_SEC = 0.5;
export const MAX_CROSSFADE_SEC = 20;

/** A plain equal-power crossfade of [seconds], with the incoming from its start. */
export function crossfadePlan(seconds: number, fromTrackTime: number): BlendPlan {
  const durationSec = Math.min(MAX_CROSSFADE_SEC, Math.max(MIN_CROSSFADE_SEC, seconds));
  return {
    style: 'crossfade',
    reason: 'crossfade',
    mixOutTrackTime: fromTrackTime,
    mixInTrackTime: 0,
    durationSec,
    rate: 1,
    bars: 0
  };
}

/** The Crossfade mode: no analysis, no grid, just an equal-power fade of [seconds]. */
export function scheduleCrossfade(req: { fromEl: HTMLAudioElement; toEl: HTMLAudioElement; seconds: number }): TransitionPlan {
  const plan = crossfadePlan(req.seconds, req.fromEl.currentTime);
  const fromDeck = deckFor(req.fromEl);
  const toDeck = deckFor(req.toEl);
  if (!fromDeck || !toDeck) {
    return { t0: Date.now(), durationMs: plan.durationSec * 1000, style: 'crossfade', reason: 'crossfade', cancel: () => {} };
  }
  const applied = applyBlend({ fromDeck, toDeck, plan, t0: nowSec() + 0.06 });
  return {
    t0: toDateMs(applied.t0Ctx),
    durationMs: applied.durationSec * 1000,
    style: 'crossfade',
    reason: 'crossfade',
    cancel: applied.cancel
  };
}

/**
 * Schedules a transition on two decks. The plan comes from AutoMix's
 * `transition-scheduler` (see ./automix/plan.ts): the blend length, the
 * incoming's entry point and the one stretch rate are all decided up front,
 * then applied on the audio clock (./automix/apply.ts).
 */
export function scheduleTransition(req: TransitionRequest): TransitionPlan {
  const plan = planBlend({
    from: req.fromAnalysis,
    to: req.toAnalysis,
    bars: req.bars,
    fromTrackTime: req.fromEl.currentTime
  });
  const style: TransitionStyle =
    plan.style === 'blend' ? 'speed-fade' : plan.style === 'filter' ? 'filter-fade' : 'crossfade';
  const fromDeck = deckFor(req.fromEl);
  const toDeck = deckFor(req.toEl);

  if (!fromDeck || !toDeck) {
    return { t0: Date.now(), durationMs: plan.durationSec * 1000, style, reason: plan.reason, entryRate: plan.rate, cancel: () => {} };
  }

  // Start on the next outgoing downbeat, so the incoming enters on a bar.
  const now = nowSec();
  const transport = transportFor(fromDeck);
  transport.sync(now);
  const grid = gridOf(req.fromAnalysis);
  let t0 = now + 0.06;
  if (grid) {
    const at = transport.timeline.trackTimeAt(now) ?? req.fromEl.currentTime;
    // the mix-out point is phrase-aligned; only wait for the next bar when the
    // arm landed mid-bar (an emergency blend can)
    const barBefore = phraseAtOrBefore(grid, at + 0.02);
    const target = at - barBefore <= 0.06 ? at : downbeatAtOrAfter(grid, at + 0.02);
    const when = transport.timeline.ctxTimeAt(target, now);
    if (when !== null && when > now + 0.03) t0 = when;
  }

  const applied = applyBlend({ fromDeck, toDeck, plan, t0 });
  return {
    t0: toDateMs(applied.t0Ctx),
    durationMs: applied.durationSec * 1000,
    style,
    reason: plan.reason,
    entryRate: applied.rate,
    cancel: applied.cancel
  };
}
