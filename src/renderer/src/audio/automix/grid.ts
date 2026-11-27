// Ported from AutoMix (https://github.com/heydavidf/automix) via BitChord
// (https://github.com/kushagrasinghx/BitChord), Copyright (C) 2026 David
// Finnegan, AGPL-3.0-only. See ./NOTICE.md in this folder.

import type { TrackAnalysis } from '../analysis';

export const BEATS_PER_BAR = 4;
export const BEATS_PER_PHRASE = 32; // 8 bars: the unit real DJs mix on

export interface Grid {
  bpm: number;
  beatSec: number;
  barSec: number;
  phraseSec: number;
  /** Track time the grid is anchored to (the first downbeat we know of). */
  downbeatSec: number;
}

export function gridOf(a: TrackAnalysis): Grid | null {
  if (!a.bpm || !a.beatSec || a.bpm <= 0 || a.beatSec <= 0) return null;
  const beatSec = a.beatSec;
  return {
    bpm: a.bpm,
    beatSec,
    barSec: beatSec * BEATS_PER_BAR,
    phraseSec: beatSec * BEATS_PER_PHRASE,
    downbeatSec: a.firstBeatSec ?? 0
  };
}

export function beatAtOrAfter(g: Grid, t: number): number {
  return g.downbeatSec + Math.ceil((t - g.downbeatSec) / g.beatSec) * g.beatSec;
}

export function phraseAtOrBefore(g: Grid, t: number): number {
  return g.downbeatSec + Math.floor((t - g.downbeatSec) / g.phraseSec) * g.phraseSec;
}

export function phraseAtOrAfter(g: Grid, t: number): number {
  return g.downbeatSec + Math.ceil((t - g.downbeatSec) / g.phraseSec) * g.phraseSec;
}

export function downbeatAtOrAfter(g: Grid, t: number): number {
  return g.downbeatSec + Math.ceil((t - g.downbeatSec) / g.barSec) * g.barSec;
}
