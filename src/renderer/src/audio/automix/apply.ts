// Ported from AutoMix (https://github.com/heydavidf/automix) via BitChord
// (https://github.com/kushagrasinghx/BitChord), Copyright (C) 2026 David
// Finnegan, AGPL-3.0-only. See ./NOTICE.md in this folder.
//
// The apply layer: takes a BlendPlan and puts it on the decks. Everything is
// scheduled on the audio clock (gain curves, EQ, transport changes), so the
// blend does not depend on a requestAnimationFrame loop keeping up.

import { HIGH_SHELF_DB } from '../effects';
import { audioContext, type Deck } from '../decks';
import { nowSec } from './clock';
import { ScheduledDeck } from './deck';
import { bassSwapDb, type BlendPlan } from './plan';

const EQUAL_POWER_POINTS = 64;
/** Post-blend glide back to unity: 8 steps of 3 s, ~0.8% per step. */
export const GLIDE_STEPS = 8;
export const GLIDE_STEP_SEC = 3;

const transports = new WeakMap<Deck, ScheduledDeck>();

/** The transport that owns this deck's timeline. */
export function transportFor(deck: Deck): ScheduledDeck {
  let transport = transports.get(deck);
  if (!transport) {
    transport = new ScheduledDeck(deck, nowSec);
    transports.set(deck, transport);
  }
  return transport;
}

/** cos/sin pair: constant power, so the middle of the blend does not dip. */
function equalPower(): { out: Float32Array; in: Float32Array } {
  const out = new Float32Array(EQUAL_POWER_POINTS);
  const inn = new Float32Array(EQUAL_POWER_POINTS);
  for (let i = 0; i < EQUAL_POWER_POINTS; i += 1) {
    const x = (i / (EQUAL_POWER_POINTS - 1)) * (Math.PI / 2);
    out[i] = Math.cos(x);
    inn[i] = Math.sin(x);
  }
  return { out, in: inn };
}

export interface AppliedBlend {
  /** Audio-clock second the cross starts. */
  t0Ctx: number;
  durationSec: number;
  rate: number;
  style: BlendPlan['style'];
  /** Stop everything this blend scheduled and leave both decks usable. */
  cancel(): void;
}

export function applyBlend(args: {
  fromDeck: Deck;
  toDeck: Deck;
  plan: BlendPlan;
  t0?: number;
  onSettled?: () => void;
}): AppliedBlend {
  const { fromDeck, toDeck, plan } = args;
  const ctx = audioContext();
  const from = transportFor(fromDeck);
  const to = transportFor(toDeck);
  const t0 = Math.max(args.t0 ?? nowSec() + 0.06, nowSec() + 0.02);
  const dur = plan.durationSec;
  const tEnd = t0 + dur;
  const mid = t0 + dur / 2;
  const barSec = dur / Math.max(1, plan.bars);

  from.sync();
  from.engage();
  to.engage();

  // transport: the incoming lands on its downbeat, the outgoing stops after
  to.playAt(t0, plan.mixInTrackTime, plan.rate);
  from.pauseAt(tEnd + 0.05);
  // and lets go of its servo: a finished deck must not keep a timer alive
  from.releaseAt(tEnd + 0.3);

  // levels: an equal-power cross, scheduled, not stepped per frame
  const { out, in: inn } = equalPower();
  const gains = [fromDeck.mixGain, toDeck.mixGain];
  if (ctx && gains.every((g): g is GainNode => Boolean(g))) {
    try {
      const a = fromDeck.mixGain!.gain;
      a.cancelScheduledValues(t0 - 0.02);
      a.setValueAtTime(1, t0);
      a.setValueCurveAtTime(out, t0, dur);
      const b = toDeck.mixGain!.gain;
      b.cancelScheduledValues(t0 - 0.02);
      b.setValueAtTime(0, t0);
      b.setValueCurveAtTime(inn, t0, dur);
    } catch {
      // automation locked by a concurrent set — the servo and settle step fix it
    }
  } else {
    fadeOnElements(fromDeck, toDeck, t0, dur);
  }

  // tone: swap the lows once, or filter the two bodies apart
  if (plan.style === 'filter') {
    fromDeck.sweep?.openHighpassOut(t0, dur);
    toDeck.sweep?.openLowpassIn(t0, dur);
  } else if (plan.style === 'blend') {
    const swapDb = bassSwapDb(plan);
    toDeck.eq?.setGainAt('low', swapDb, t0 - 0.02);
    fromDeck.eq?.rampGain('low', 0, swapDb, mid - barSec / 2, barSec);
    toDeck.eq?.rampGain('low', swapDb, 0, mid - barSec / 2, barSec);
    fromDeck.eq?.rampGain('high', 0, HIGH_SHELF_DB, t0, dur);
    toDeck.eq?.setGainAt('high', HIGH_SHELF_DB, t0 - 0.02);
    toDeck.eq?.rampGain('high', HIGH_SHELF_DB, 0, t0, dur);
  }

  // after the blend: the winner glides back to its own speed
  let glideEnd = tEnd;
  if (plan.style === 'blend' && Math.abs(plan.rate - 1) > 0.002) {
    for (let i = 1; i <= GLIDE_STEPS; i += 1) {
      const rate = i === GLIDE_STEPS ? 1 : plan.rate + (1 - plan.rate) * (i / GLIDE_STEPS);
      to.setRate(rate, tEnd + i * GLIDE_STEP_SEC);
    }
    glideEnd = tEnd + GLIDE_STEPS * GLIDE_STEP_SEC;
    to.releaseAt(glideEnd + 1);
  } else {
    to.releaseAt(tEnd + 0.2);
  }

  const settle = setTimeout(() => {
    fromDeck.eq?.reset();
    toDeck.eq?.reset();
    fromDeck.sweep?.reset();
    toDeck.sweep?.reset();
    args.onSettled?.();
  }, Math.max(0, (glideEnd + 1.2 - nowSec()) * 1000));

  return {
    t0Ctx: t0,
    durationSec: dur,
    rate: plan.rate,
    style: plan.style,
    cancel: () => {
      clearTimeout(settle);
      from.clearScheduled();
      to.clearScheduled();
      from.release();
      to.release();
      fromDeck.eq?.reset();
      toDeck.eq?.reset();
      fromDeck.sweep?.reset();
      toDeck.sweep?.reset();
      const now = audioContext()?.currentTime ?? nowSec();
      for (const deck of [fromDeck, toDeck]) {
        const g = deck.mixGain?.gain;
        if (!g || !ctx) continue;
        g.cancelScheduledValues(now);
        g.setValueAtTime(deck.mixVolume, now);
      }
    }
  };
}

/** No Web Audio graph: fall back to element volumes on a frame loop. */
function fadeOnElements(fromDeck: Deck, toDeck: Deck, t0: number, dur: number): void {
  const start = nowSec();
  const step = (): void => {
    const x = Math.min(1, Math.max(0, (nowSec() - t0) / dur));
    fromDeck.el.volume = Math.max(0, Math.min(1, Math.cos((x * Math.PI) / 2)));
    toDeck.el.volume = Math.max(0, Math.min(1, Math.sin((x * Math.PI) / 2)));
    if (start + dur + 1 > nowSec()) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
