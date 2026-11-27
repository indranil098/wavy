// Ported from AutoMix (https://github.com/heydavidf/automix) via BitChord
// (https://github.com/kushagrasinghx/BitChord), Copyright (C) 2026 David
// Finnegan, AGPL-3.0-only. See ./NOTICE.md in this folder.

export interface TimelinePoint {
  /** AudioContext time the change takes effect. */
  output: number;
  /** Track time at that moment. */
  input: number;
  rate: number;
  active: boolean;
}

/**
 * A mirror of every transport change applied to a deck, so the deck's track
 * position can be converted to and from AudioContext time exactly.
 *
 * This is what makes the blend a schedule instead of a servo race: the EQ,
 * the gains and the rate changes are all placed on the audio clock, and the
 * servo's only job is to keep the element on the line this table predicts.
 * Adding a point drops every point at or after it, exactly like re-scheduling
 * a transport.
 */
export class Timeline {
  private points: TimelinePoint[] = [];

  add(p: TimelinePoint): void {
    this.points = this.points.filter((q) => q.output < p.output);
    this.points.push(p);
  }

  clear(): void {
    this.points = [];
  }

  get isEmpty(): boolean {
    return this.points.length === 0;
  }

  /** Output time of the last point, or null: how current the mirror is. */
  get lastOutput(): number | null {
    return this.points.length ? this.points[this.points.length - 1]!.output : null;
  }

  private segmentAt(ctxTime: number): TimelinePoint | null {
    let seg: TimelinePoint | null = null;
    for (const p of this.points) {
      if (p.output <= ctxTime) seg = p;
      else break;
    }
    return seg;
  }

  /** Where the track is at `ctxTime`; null before the first scheduled point. */
  trackTimeAt(ctxTime: number): number | null {
    const seg = this.segmentAt(ctxTime);
    if (!seg) return null;
    if (!seg.active) return seg.input;
    return seg.input + (ctxTime - seg.output) * seg.rate;
  }

  /** 0 while the deck is stopped, so callers can use it without a null check. */
  rateAt(ctxTime: number): number {
    const seg = this.segmentAt(ctxTime);
    return seg && seg.active ? seg.rate : 0;
  }

  activeAt(ctxTime: number): boolean {
    return this.segmentAt(ctxTime)?.active ?? false;
  }

  /**
   * The AudioContext time at which `trackTime` plays, searching forward from
   * `fromCtxTime`. Null when that position is not on the schedule.
   */
  ctxTimeAt(trackTime: number, fromCtxTime = -Infinity): number | null {
    for (let i = 0; i < this.points.length; i++) {
      const p = this.points[i]!;
      if (!p.active || p.rate <= 0) continue;
      const next = this.points[i + 1];
      const segEnd = next ? next.output : Infinity;
      const t = p.output + (trackTime - p.input) / p.rate;
      if (t >= Math.max(p.output, fromCtxTime) && t < segEnd) return t;
    }
    return null;
  }
}
