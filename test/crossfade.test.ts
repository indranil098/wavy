import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Regression guard for the crossfade deck bug.
 *
 * AutoDJ flips the front deck at the 50% handoff, so a blend that resolves
 * frontDeck()/backDeck() per frame swaps its two curves mid-fade: the fade runs
 * backwards and ends with the deck that is actually playing at mix volume 0.
 * The result was a track that decodes, reports "playing" and outputs silence,
 * unrecoverable by the volume slider (applyVolume multiplies the user volume by
 * a permanently-zero mix volume).
 *
 * The unit test asserts the structural invariant, not the behaviour: the fade
 * must pin decks by element (`deckFor`) and must never consult the live
 * front/back accessors. A behavioural test needs real <audio> elements and a
 * running rAF, which node cannot provide.
 */

const src = (p: string) => readFileSync(join(process.cwd(), 'src/renderer/src/audio', p), 'utf8');

/** Strip comments so prose about the old bug can't trip the assertions. */
function code(file: string): string {
  return src(file)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('crossfade deck handling', () => {
  it('transition pins decks by element instead of reading live front/back', () => {
    const t = code('transition.ts');
    expect(t).toContain('deckFor(');
    // these were the bug: resolved per frame, they invert after the handoff
    expect(t).not.toContain('frontDeck()');
    expect(t).not.toContain('backDeck()');
  });

  it('the blend is scheduled on the audio clock and pinned to its two decks', () => {
    const t = code('automix/apply.ts');
    // equal-power curve on each deck's blend gain, scheduled, not stepped
    expect(t).toContain('setValueCurveAtTime');
    expect(t).toMatch(/to\.playAt\(t0/);
    expect(t).toMatch(/from\.pauseAt\(tEnd/);
    // the winner glides back to its own speed, then the servo lets go
    expect(t).toContain('to.setRate(');
    expect(t).toContain('to.releaseAt(');
    expect(t).toContain('transportFor(');
  });

  it('autodj never writes raw element volume (that bypassed the user slider)', () => {
    const a = code('autodj.ts');
    expect(a).not.toMatch(/\.volume\s*=\s*1\b/);
    expect(a).toContain('setMixVolume(');
  });

  it('decks expose the invariant helpers the rest of the app relies on', () => {
    const d = code('decks.ts');
    expect(d).toContain('export function deckFor(');
    expect(d).toContain('export function restoreFrontMix(');
    expect(d).toContain('export function isAudible(');
  });

  it('every user-initiated load restores the front mix before setting src', () => {
    const store = readFileSync(join(process.cwd(), 'src/renderer/src/store.ts'), 'utf8');
    const loadBody = store.slice(store.indexOf('async function load('), store.indexOf('/* ----', store.indexOf('async function load(')));
    const restoreAt = loadBody.indexOf('restoreFrontMix()');
    const srcAt = loadBody.indexOf('audio.src =');
    expect(restoreAt).toBeGreaterThan(-1);
    expect(srcAt).toBeGreaterThan(-1);
    expect(restoreAt).toBeLessThan(srcAt);
  });
});
