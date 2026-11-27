/**
 * The DJ effects chain, ported from BitChord's AutoMix engine
 * (`engine/eq.ts`, `engine/deck.ts` and `engine/transition-scheduler.ts`).
 *
 * Each deck is routed:  MediaElementSource -> 3-band EQ -> sweep (highpass,
 * lowpass) -> AutoMix gain -> fader -> master. The elements sit at volume 1
 * and the graph carries everything, which is what lets one deck be bass-cut
 * while the other keeps its kick.
 *
 * Verified live on `wavy-stream://` (2026-11-26): a -40 dB low shelf on this
 * exact chain took the analyser from RMS 0.22 to 0.005, so the protocol's
 * `corsEnabled` flag is enough — the old "Web Audio taints our scheme"
 * assumption in decks.ts was wrong and cost us every effect.
 */

export type Band = 'low' | 'mid' | 'high';

/** Frequencies from BitChord's DJ-mixer-style 3-band EQ. */
export const EQ_LOW_HZ = 250;
export const EQ_MID_HZ = 1000;
export const EQ_MID_Q = 0.6;
export const EQ_HIGH_HZ = 4000;

/** Filters at these are as good as open. */
export const FILTER_OPEN_LOW_HZ = 20;
export const FILTER_OPEN_HIGH_HZ = 20_000;
/** Where the outgoing high-pass ends: body gone, top still trailing. */
export const FILTER_HP_END_HZ = 1800;
/** Where the incoming low-pass starts: kick and bass only. */
export const FILTER_LP_START_HZ = 350;

/** Bass-swap depths: full on long blends, gentle on short ones. */
export const BASS_KILL_DB = -12;
export const BASS_KILL_SHORT_DB = -6;
export const FULL_SWAP_MIN_BARS = 8;
/** A high shelf comes down this much on each side across the blend. */
export const HIGH_SHELF_DB = -8;

export class ThreeBandEQ {
  readonly input: BiquadFilterNode;
  private readonly mid: BiquadFilterNode;
  readonly output: BiquadFilterNode;

  constructor(ctx: BaseAudioContext) {
    this.input = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: EQ_LOW_HZ });
    this.mid = new BiquadFilterNode(ctx, { type: 'peaking', frequency: EQ_MID_HZ, Q: EQ_MID_Q });
    this.output = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: EQ_HIGH_HZ });
    this.input.connect(this.mid).connect(this.output);
  }

  private param(band: Band): AudioParam {
    return band === 'low' ? this.input.gain : band === 'mid' ? this.mid.gain : this.output.gain;
  }

  /** Immediate set (UI sliders). */
  setGain(band: Band, dB: number): void {
    try {
      this.param(band).setTargetAtTime(dB, this.input.context.currentTime, 0.02);
    } catch {
      // param is locked by an active automation curve — ignore
    }
  }

  getGain(band: Band): number {
    return this.param(band).value;
  }

  /** Scheduled hard set at a future time (transition automation). */
  setGainAt(band: Band, dB: number, ctxTime: number): void {
    this.param(band).setValueAtTime(dB, ctxTime);
  }

  /**
   * Scheduled linear ramp with an explicit anchor, so ramps compose with
   * other future-scheduled values (param.value is only "now", not "then").
   */
  rampGain(band: Band, fromDb: number, toDb: number, startCtxTime: number, durationSec: number): void {
    const p = this.param(band);
    p.setValueAtTime(fromDb, startCtxTime);
    p.linearRampToValueAtTime(toDb, startCtxTime + durationSec);
  }

  reset(): void {
    const now = this.input.context.currentTime;
    for (const band of ['low', 'mid', 'high'] as Band[]) {
      const p = this.param(band);
      p.cancelScheduledValues(now);
      p.setValueAtTime(0, now);
    }
  }
}

/** The filter-mix sweep: an outgoing high-pass and an incoming low-pass. */
export class Sweep {
  readonly highpass: BiquadFilterNode;
  readonly lowpass: BiquadFilterNode;

  constructor(ctx: BaseAudioContext) {
    this.highpass = new BiquadFilterNode(ctx, { type: 'highpass', frequency: FILTER_OPEN_LOW_HZ, Q: 0.7 });
    this.lowpass = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: FILTER_OPEN_HIGH_HZ, Q: 0.7 });
    this.highpass.connect(this.lowpass);
  }

  /** Outgoing side: the track drains away through a rising high-pass. */
  openHighpassOut(ctxTime: number, durationSec: number): void {
    const hp = this.highpass.frequency;
    hp.cancelScheduledValues(ctxTime - 0.03);
    hp.setValueAtTime(FILTER_OPEN_LOW_HZ, ctxTime);
    hp.exponentialRampToValueAtTime(FILTER_HP_END_HZ, ctxTime + durationSec);
  }

  /** Incoming side: kick and bass only, the rest arriving as it opens. */
  openLowpassIn(ctxTime: number, durationSec: number): void {
    const lp = this.lowpass.frequency;
    lp.cancelScheduledValues(ctxTime - 0.03);
    lp.setValueAtTime(FILTER_LP_START_HZ, ctxTime - 0.02);
    lp.exponentialRampToValueAtTime(FILTER_OPEN_HIGH_HZ, ctxTime + durationSec);
  }

  reset(): void {
    const now = this.highpass.context.currentTime;
    for (const [param, open] of [
      [this.highpass.frequency, FILTER_OPEN_LOW_HZ],
      [this.lowpass.frequency, FILTER_OPEN_HIGH_HZ]
    ] as const) {
      param.cancelScheduledValues(now);
      param.setValueAtTime(open, now);
    }
  }
}
