// Ported from AutoMix (https://github.com/heydavidf/automix) via BitChord
// (https://github.com/kushagrasinghx/BitChord), Copyright (C) 2026 David
// Finnegan, AGPL-3.0-only. See ./NOTICE.md in this folder.
//
// One deck of the blend: a Timeline of what should happen, the element that
// has to do it, and a servo that holds the element on the line. AutoMix's
// deck posts changes to a worklet sample-accurately; an <audio> element cannot
// be placed that exactly, so the change is posted just before its time and the
// servo takes out whatever is left (a rate nudge normally, a seek when far).

import type { Deck } from '../decks';
import { SEEK_ERROR_SEC, servoNudge } from './servo';
import { Timeline } from './timeline';

/** The servo and the pending-change queue run this often. */
const SERVICE_MS = 40;
/** Seek this far before a start so the element is sitting on the mark. */
const PREROLL_SEC = 0.25;
/** play()/pause() take a few frames, so they fire just before the mark. */
const START_LEAD_SEC = 0.04;
/** Re-mirror a free-running element this often; it drifts by itself. */
const IDLE_RESYNC_SEC = 1;

type Pending = {
  at: number;
  action: 'seek' | 'play' | 'pause' | 'rate' | 'release';
  trackTime?: number;
  rate?: number;
};

export class ScheduledDeck {
  readonly timeline = new Timeline();
  private pending: Pending[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private engaged = false;
  /** Recent errors, so one bad seek does not swing the rate. */
  private errors: number[] = [];

  constructor(
    readonly deck: Deck,
    private readonly now: () => number = () => performance.now() / 1000
  ) {}

  get el(): HTMLAudioElement {
    return this.deck.el;
  }

  /** True while a change is still waiting to be applied. */
  get hasPending(): boolean {
    return this.pending.length > 0;
  }

  /**
   * Mirror where a free-running element is, so `ctxTimeAt` can be asked when
   * it will reach a position. Only while nothing is scheduled on it.
   */
  sync(at = this.now()): void {
    if (this.pending.length > 0) return;
    const last = this.timeline.lastOutput;
    if (last !== null && last >= at - IDLE_RESYNC_SEC) return;
    this.timeline.add({
      output: at,
      input: this.el.currentTime,
      rate: this.el.playbackRate || 1,
      active: !this.el.paused
    });
  }

  /** Start the track at `trackTime` at `ctxTime`, playing at `rate`. */
  playAt(ctxTime: number, trackTime: number, rate = 1): void {
    this.timeline.add({ output: ctxTime, input: trackTime, rate, active: true });
    this.push({ at: ctxTime - PREROLL_SEC, action: 'seek', trackTime: Math.max(0, trackTime) });
    this.push({ at: ctxTime - START_LEAD_SEC, action: 'play' });
  }

  /** Stop at `ctxTime`, leaving the position where the timeline says. */
  pauseAt(ctxTime: number): void {
    const rate = this.timeline.rateAt(ctxTime) || this.el.playbackRate || 1;
    const input = this.timeline.trackTimeAt(ctxTime) ?? this.el.currentTime;
    this.timeline.add({ output: ctxTime, input, rate, active: false });
    this.push({ at: ctxTime - START_LEAD_SEC, action: 'pause' });
  }

  /** Change the rate while playing, keeping the position continuous. */
  setRate(rate: number, ctxTime = this.now()): void {
    const input = this.timeline.trackTimeAt(ctxTime) ?? this.el.currentTime;
    const active = this.timeline.activeAt(ctxTime - 0.001) || !this.el.paused;
    this.timeline.add({ output: ctxTime, input, rate, active });
    this.push({ at: ctxTime - START_LEAD_SEC, action: 'rate', rate });
  }

  /** Let go at `ctxTime`: no more servo, element back at its own speed. */
  releaseAt(ctxTime: number): void {
    const input = this.timeline.trackTimeAt(ctxTime) ?? this.el.currentTime;
    this.timeline.add({ output: ctxTime, input, rate: 1, active: !this.el.paused });
    this.push({ at: ctxTime - START_LEAD_SEC, action: 'release' });
  }

  /** Hold the element on the timeline until released. */
  engage(): void {
    if (this.engaged) return;
    this.engaged = true;
    this.timer = setInterval(() => this.service(), SERVICE_MS);
    this.service();
  }

  release(): void {
    this.engaged = false;
    this.pending = [];
    // The mirror belongs to the track that just finished. Keeping it would
    // make the next engagement read the old end while the new playAt() point
    // is still in the future, and the servo would seek the freshly-loaded
    // incoming track straight to its duration. Decks are reused every other
    // transition, so a stale timeline breaks every second crossfade.
    this.timeline.clear();
    this.errors = [];
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.el.playbackRate = 1;
  }

  /** Drop scheduled changes without touching the element's transport. */
  clearScheduled(): void {
    this.pending = [];
  }

  /** Apply whatever is due, then correct the element's position. */
  service(): void {
    const now = this.now();
    this.pending.sort((a, b) => a.at - b.at);
    while (this.pending.length > 0 && this.pending[0]!.at <= now) {
      const next = this.pending.shift()!;
      this.apply(next);
    }
    if (!this.engaged) return;
    this.correct(now);
  }

  private push(p: Pending): void {
    this.pending.push(p);
  }

  private apply(p: Pending): void {
    const el = this.el;
    switch (p.action) {
      case 'seek':
        if (p.trackTime !== undefined && Math.abs(el.currentTime - p.trackTime) > 0.01) {
          el.currentTime = p.trackTime;
        }
        break;
      case 'play':
        if (el.paused) {
          const playing = el.play();
          if (playing && typeof playing.catch === 'function') playing.catch(() => {});
        }
        break;
      case 'pause':
        if (!el.paused) el.pause();
        break;
      case 'rate':
        if (p.rate !== undefined && el.playbackRate !== p.rate) el.playbackRate = p.rate;
        break;
      case 'release':
        this.release();
        break;
    }
  }

  private correct(now: number): void {
    const el = this.el;
    const expected = this.timeline.trackTimeAt(now);
    if (expected === null) return;
    if (el.paused || el.seeking || !Number.isFinite(el.currentTime)) return;
    const base = this.timeline.rateAt(now) || 1;
    const error = el.currentTime - expected;
    if (Math.abs(error) > SEEK_ERROR_SEC) {
      el.currentTime = Math.max(0, expected);
      el.playbackRate = base;
      this.errors = [];
      return;
    }
    this.errors.push(error);
    if (this.errors.length > 5) this.errors.shift();
    const smoothed = [...this.errors].sort((a, b) => a - b)[this.errors.length >> 1]!;
    const rate = base * (1 + servoNudge(smoothed, this.deck.mixVolume < 0.3));
    if (Math.abs(el.playbackRate - rate) > 0.0015) el.playbackRate = rate;
  }
}
