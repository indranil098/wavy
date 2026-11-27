import { Sweep, ThreeBandEQ } from './effects';

/**
 * The two playback decks.
 *
 * Each deck is routed through one Web Audio graph:
 *
 *   <audio> -> 3-band EQ -> sweep (highpass, lowpass) -> mix gain -> master -> out
 *
 * The elements sit at volume 1 and the graph carries the volume, which is what
 * lets a blend bass-cut one deck while the other keeps its kick — the thing a
 * volume-only crossfade can never do.
 *
 * `wavy-stream://` is declared `corsEnabled` in main, so `createMediaElementSource`
 * does NOT taint it (measured 2026-11-26: a -40 dB low shelf took the analyser
 * from RMS 0.22 to 0.005). If a graph still cannot be built for some reason we
 * fall back to element volumes, so playback never breaks over an effect.
 */
export interface Deck {
  label: 'A' | 'B';
  el: HTMLAudioElement;
  /** The track currently loaded, for the queue handoff. */
  videoId: string | null;
  /** Volume 0..1 — the transition engine ramps this, the user's volume is separate. */
  mixVolume: number;
  eq?: ThreeBandEQ;
  sweep?: Sweep;
  /** The blend's share of this deck, owned by the transition engine. */
  mixGain?: GainNode;
  /** The listener's volume, so a slider move never fights a running blend. */
  fader?: GainNode;
}

function makeDeck(label: 'A' | 'B', mixVolume: number): Deck {
  const el = new Audio();
  // MUST be set before any src is assigned: a media element that has loaded
  // without CORS mode cannot be routed into Web Audio, and
  // createMediaElementSource() then outputs silence forever. `wavy-stream://`
  // answers with Access-Control-Allow-Origin: * so anonymous is enough.
  el.crossOrigin = 'anonymous';
  el.preload = 'auto';
  return { label, el, videoId: null, mixVolume };
}

export const decks: [Deck, Deck] = [makeDeck('A', 1), makeDeck('B', 0)];

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let graphReady = false;

/**
 * Build the audio graph once, on the first user gesture. A media element can
 * only be routed once for the page's life, so this stays for the session.
 */
function ensureGraph(): boolean {
  if (graphReady) return true;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC();
    master = new GainNode(ctx, { gain: 1 });
    master.connect(ctx.destination);
    for (const d of decks) {
      const source = ctx.createMediaElementSource(d.el);
      d.eq = new ThreeBandEQ(ctx);
      d.sweep = new Sweep(ctx);
      // Two gains, on purpose: a blend must be able to own its crossfade
      // without the volume slider cancelling the automation.
      d.mixGain = new GainNode(ctx, { gain: d.mixVolume });
      d.fader = new GainNode(ctx, { gain: userVolume });
      source
        .connect(d.eq.input);
      d.eq.output
        .connect(d.sweep.highpass);
      d.sweep.lowpass
        .connect(d.mixGain)
        .connect(d.fader)
        .connect(master);
      // the graph carries the volume from now on
      d.el.volume = 1;
      d.el.preservesPitch = true;
    }
    graphReady = true;
    return true;
  } catch (err) {
    console.warn('[wavy] audio graph unavailable, falling back to element volume:', String(err).slice(0, 120));
    graphReady = false;
    return false;
  }
}

/** Resume the context — must be called from a user gesture (a play press). */
export function resumeAudio(): void {
  if (!ensureGraph()) return;
  if (ctx && ctx.state === 'suspended') void ctx.resume();
}

export function audioContext(): AudioContext | null {
  return ctx;
}

// element volume = user volume × mix volume (set by the transition engine)
let userVolume = 1;

function applyVolume(d: Deck): void {
  const user = Math.max(0, Math.min(1, userVolume));
  if (graphReady && d.fader && ctx) {
    // the element stays at 1 so the graph sees the full signal; the blend's
    // share lives on mixGain and must not be touched by the slider
    d.el.volume = 1;
    d.fader.gain.setTargetAtTime(user, ctx.currentTime, 0.01);
    return;
  }
  d.el.volume = Math.max(0, Math.min(1, user * d.mixVolume));
}

export function setUserVolume(v: number): void {
  userVolume = Math.max(0, Math.min(1, v));
  for (const d of decks) applyVolume(d);
}

export function setMixVolume(deck: Deck, v: number): void {
  deck.mixVolume = Math.max(0, Math.min(1, v));
  if (graphReady && deck.mixGain && ctx) {
    // an instant, un-automated set: this is also the recovery path
    deck.el.volume = 1;
    deck.mixGain.gain.cancelScheduledValues(ctx.currentTime);
    deck.mixGain.gain.setTargetAtTime(deck.mixVolume, ctx.currentTime, 0.01);
    return;
  }
  applyVolume(deck);
}

export function getUserVolume(): number {
  return userVolume;
}

/**
 * The bus the loop deck feeds. It is the master, after the per-deck faders,
 * so the loop mix scales itself by the listener's volume when it starts.
 */
export function masterBus(): GainNode | null {
  return master;
}

/** Front-deck index — the element the player UI reads and controls. */
let frontIndex = 0;

/**
 * The front audio element. Everything that plays, seeks, or reads position
 * goes through this — after an automix handoff it points at the deck that
 * carries the sound. Methods are bound to the real element (a proxy's `this`
 * would break the browser's internal playback calls).
 */
export const audio = new Proxy(decks[0].el, {
  get: (_t, key) => {
    const v = Reflect.get(decks[frontIndex].el, key);
    return typeof v === 'function' ? v.bind(decks[frontIndex].el) : v;
  },
  set: (_t, key, value) => Reflect.set(decks[frontIndex].el, key, value)
}) as HTMLAudioElement;

export function frontDeck(): Deck {
  return decks[frontIndex];
}

export function backDeck(): Deck {
  return decks[frontIndex === 0 ? 1 : 0];
}

export function flipFront(): void {
  frontIndex = frontIndex === 0 ? 1 : 0;
}

export function isFront(el: HTMLAudioElement): boolean {
  return el === decks[frontIndex].el;
}

/**
 * The deck that owns [el]. A transition must pin its decks at schedule time:
 * AutoDJ flips the front deck at the handoff, so re-reading frontDeck() /
 * backDeck() per frame swaps the roles mid-fade and silences the wrong deck.
 */
export function deckFor(el: HTMLAudioElement): Deck | null {
  return decks.find((d) => d.el === el) ?? null;
}

/**
 * Invariant: the front deck is the one carrying the sound, so its mix volume
 * must be 1 and the idle deck's 0. A blend that ends mid-flip used to leave
 * this inverted, and the result was a track that decodes, reports "playing"
 * and outputs silence — with the volume slider unable to fix it, because
 * applyVolume() multiplies the user volume by a permanently-zero mix volume.
 */
export function restoreFrontMix(): void {
  for (const d of decks) {
    d.mixVolume = d.el === decks[frontIndex].el ? 1 : 0;
    // a blend abandoned mid-ramp leaves a tempo on the element; the next track
    // must start at its own speed rather than 94% of it
    d.el.playbackRate = 1;
    // instant, not ramped: this is the recovery path for a stuck silent deck
    if (graphReady && d.mixGain && ctx) {
      d.el.volume = 1;
      d.mixGain.gain.cancelScheduledValues(ctx.currentTime);
      d.mixGain.gain.setValueAtTime(Math.max(0, Math.min(1, d.mixVolume)), ctx.currentTime);
      d.fader?.gain.cancelScheduledValues(ctx.currentTime);
      d.fader?.gain.setValueAtTime(Math.max(0, Math.min(1, userVolume)), ctx.currentTime);
    } else {
      d.el.volume = Math.max(0, Math.min(1, userVolume * d.mixVolume));
    }
  }
}

/** True when the deck carrying playback can actually be heard. */
export function isAudible(d: Deck = decks[frontIndex]): boolean {
  const level = d.mixGain && graphReady ? d.mixGain.gain.value : d.el.volume;
  return level > 0.001 && !d.el.muted;
}
