// Ported from AutoMix (https://github.com/heydavidf/automix) via BitChord
// (https://github.com/kushagrasinghx/BitChord), Copyright (C) 2026 David
// Finnegan, AGPL-3.0-only. See ./NOTICE.md in this folder.
//
// The loop bed: when the outgoing track runs out before the blend does, its
// last phrase is repeated on the stretch deck so the join still has music
// under it. Nothing here is required for a blend to work — if the worklet,
// the bytes or the decode fail, the caller falls back to the plain blend.

import { analysisOf } from '../analysis';
import { audioContext, getUserVolume, masterBus, type Deck } from '../decks';
import { nowSec } from './clock';
import { LoopDeck } from './loopDeck';
import { loopRegionOf } from './loopPlan';

const LOOP_MIX_KEY = 'wavy.loopMix';
let disabled = false;

/** 'off' in localStorage is a session escape hatch; a failure disables for good. */
export function loopMixEnabled(): boolean {
  if (disabled) return false;
  try {
    return localStorage.getItem(LOOP_MIX_KEY) !== 'off';
  } catch {
    return true;
  }
}

export interface LoopBed {
  stop(): void;
}

/** Audio-clock second the deck's file runs out, or null if it is unknown. */
export function trackEndsAt(deck: Deck): number | null {
  const duration = deck.el.duration;
  if (!duration || !Number.isFinite(duration)) return null;
  const remaining = Math.max(0, duration - deck.el.currentTime);
  return nowSec() + remaining / (deck.el.playbackRate || 1);
}

/**
 * Covers the end of the outgoing track with a loop of its last phrase.
 * Resolves null whenever the loop is not needed or cannot be built.
 */
export async function startLoopBed(args: { fromDeck: Deck; untilCtx: number }): Promise<LoopBed | null> {
  if (!loopMixEnabled()) return null;
  const ctx = audioContext();
  const bus = masterBus();
  const videoId = args.fromDeck.videoId;
  if (!ctx || !bus || !videoId) return null;
  const analysis = analysisOf(videoId);
  if (!analysis) return null;
  const endsAt = trackEndsAt(args.fromDeck);
  // only when the file runs out during the blend: otherwise the element plays
  if (endsAt === null || endsAt > args.untilCtx - 0.4) return null;
  const region = loopRegionOf(analysis, analysis.durationSec);
  if (!region) return null;

  try {
    const deck = await LoopDeck.create(ctx, bus);
    const bytes = await window.wavy.opusBytes(videoId);
    if (!bytes || !bytes.byteLength) throw new Error('no opus bytes');
    const buffer = await ctx.decodeAudioData(bytes);
    // the analysis can outlast the decoded stream by a frame or two
    if (region.start >= buffer.duration || region.end > buffer.duration + 0.5) return null;
    await deck.load(videoId, buffer, region.start, Math.min(region.end, buffer.duration));

    const startAt = Math.max(ctx.currentTime + 0.08, endsAt - deck.latencySec - 0.02);
    deck.schedule([
      { output: startAt, input: region.start, rate: 1, active: true, loop: [region.start, region.end] }
    ]);

    const level = Math.max(0, Math.min(1, getUserVolume()));
    const gain = deck.gain.gain;
    gain.setValueAtTime(0, startAt);
    gain.linearRampToValueAtTime(level, startAt + 0.08);

    // the element hands over across the same 80 ms, so the join has no gap
    const elGain = args.fromDeck.mixGain?.gain;
    if (elGain) {
      elGain.setValueAtTime(elGain.value, ctx.currentTime);
      elGain.linearRampToValueAtTime(0, startAt + 0.08);
    }

    const outAt = Math.max(startAt + 1, args.untilCtx);
    gain.setValueAtTime(level, outAt);
    gain.linearRampToValueAtTime(0, outAt + 0.8);
    const timer = setTimeout(() => deck.stop(), Math.max(0, (outAt + 1 - ctx.currentTime) * 1000));

    return {
      stop: () => {
        clearTimeout(timer);
        deck.stop();
        if (elGain) elGain.setValueAtTime(args.fromDeck.mixVolume, ctx.currentTime);
      }
    };
  } catch (err) {
    console.warn('[wavy] loop mix unavailable, falling back to the blend:', String(err).slice(0, 120));
    disabled = true;
    return null;
  }
}
