/**
 * signalsmith-stretch ships plain JS without types. This is the surface the
 * loop deck uses (see ./loopDeck.ts), matching 1.3.x.
 */
declare module 'signalsmith-stretch' {
  export interface StretchChange {
    output?: number;
    input?: number;
    rate?: number;
    active?: boolean;
    loopStart?: number;
    loopEnd?: number;
  }

  export interface SignalsmithStretchNode extends AudioNode {
    schedule(change: StretchChange): void;
    addBuffers(channels: Float32Array[]): Promise<void>;
    dropBuffers(): Promise<void>;
    latency(): Promise<number>;
    setUpdateInterval(sec: number): void;
    readonly inputTime: number;
  }

  export default function SignalsmithStretch(ctx: BaseAudioContext): Promise<SignalsmithStretchNode>;
}
