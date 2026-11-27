// Ported from AutoMix (https://github.com/heydavidf/automix) via BitChord
// (https://github.com/kushagrasinghx/BitChord), Copyright (C) 2026 David
// Finnegan, AGPL-3.0-only. See ./NOTICE.md in this folder.
//
// AutoMix's loop deck: signalsmith-stretch over a decoded region, so a phrase
// can be repeated sample-accurately and change tempo with the pitch kept —
// something an <audio> element cannot do. Only the loop mix uses it.

import { ThreeBandEQ } from '../effects';

export interface LoopChange {
  output: number;
  input: number;
  rate: number;
  active: boolean;
  /** Track seconds; null for no loop. */
  loop: [number, number] | null;
}

/** The worklet keeps one pending change, so post them just before they are due. */
const POST_AHEAD_SEC = 0.25;
const DISPATCH_MS = 20;

type StretchNode = {
  connect(node: AudioNode): void;
  schedule(change: {
    output?: number;
    input?: number;
    rate?: number;
    active?: boolean;
    loopStart?: number;
    loopEnd?: number;
  }): void;
  addBuffers(channels: Float32Array[]): Promise<void>;
  dropBuffers(): Promise<void>;
  latency(): Promise<number>;
  setUpdateInterval(sec: number): void;
  readonly inputTime: number;
};

export class LoopDeck {
  readonly eq: ThreeBandEQ;
  readonly gain: GainNode;
  /** Track seconds the loaded region starts at. */
  regionStart = 0;
  regionEnd = 0;
  loadedKey: string | null = null;
  latencySec = 0.12;
  private pending: LoopChange[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  private constructor(
    readonly ctx: AudioContext,
    readonly stretch: StretchNode,
    destination: AudioNode
  ) {
    this.eq = new ThreeBandEQ(ctx);
    this.gain = new GainNode(ctx, { gain: 0 });
    this.stretch.connect(this.eq.input);
    // AutoMix's: keeps inputTime current (the default leaves it stale)
    this.stretch.setUpdateInterval(0.05);
    this.eq.output.connect(this.gain).connect(destination);
  }

  static async create(ctx: AudioContext, destination: AudioNode): Promise<LoopDeck> {
    const mod = await import('signalsmith-stretch');
    const stretch = (await mod.default(ctx)) as unknown as StretchNode;
    const deck = new LoopDeck(ctx, stretch, destination);
    try {
      deck.latencySec = await stretch.latency();
    } catch {
      // the default stands; a few ms of offset is under one frame of a mix
    }
    return deck;
  }

  /** Loads [startSec, endSec) of a decoded track. */
  async load(key: string, buffer: AudioBuffer, startSec: number, endSec: number): Promise<void> {
    this.stop();
    await this.stretch.dropBuffers();
    const from = Math.max(0, Math.floor(startSec * buffer.sampleRate));
    const to = Math.min(buffer.length, Math.ceil(endSec * buffer.sampleRate));
    const channels: Float32Array[] = [];
    for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c += 1) {
      channels.push(buffer.getChannelData(c).slice(from, to));
    }
    if (channels.length === 1) channels.push(channels[0]!.slice());
    await this.stretch.addBuffers(channels);
    this.regionStart = from / buffer.sampleRate;
    this.regionEnd = to / buffer.sampleRate;
    this.loadedKey = key;
  }

  schedule(changes: LoopChange[]): void {
    this.pending.push(...changes);
    this.pending.sort((a, b) => a.output - b.output);
    this.timer ??= setInterval(() => this.dispatch(), DISPATCH_MS);
    this.dispatch();
  }

  private dispatch(): void {
    const now = this.ctx.currentTime;
    while (this.pending.length > 0 && this.pending[0]!.output - now < POST_AHEAD_SEC) {
      const change = this.pending.shift()!;
      const r = this.regionStart;
      this.stretch.schedule({
        output: change.output,
        input: change.input - r,
        rate: change.rate,
        active: change.active,
        loopStart: change.loop ? change.loop[0] - r : 0,
        loopEnd: change.loop ? change.loop[1] - r : 0
      });
    }
    if (this.pending.length === 0 && this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Track seconds the worklet reports it is at. */
  get inputTime(): number {
    return this.stretch.inputTime + this.regionStart;
  }

  /** Stop now, forget the queue, and put gain and EQ back to rest. */
  stop(): void {
    this.pending = [];
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    try {
      this.stretch.schedule({ active: false });
    } catch {
      // the node is already gone (context closed) — nothing to stop
    }
    const now = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setValueAtTime(0, now);
    this.eq.reset();
    this.gain.disconnect();
  }
}
