import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deck } from '../src/renderer/src/audio/decks';
import { ScheduledDeck } from '../src/renderer/src/audio/automix/deck';

/**
 * The transport that replaces the rAF crossfade. Node has no <audio> and no
 * AudioContext, so the element and the clock are faked: every assertion is
 * about *when* a change is posted to the element and how the servo corrects
 * it afterwards — the part of AutoMix that lives outside the audio thread.
 */

interface FakeEl {
  currentTime: number;
  paused: boolean;
  seeking: boolean;
  playbackRate: number;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
}

function makeEl(start = 0): FakeEl {
  const el: FakeEl = {
    currentTime: start,
    paused: true,
    seeking: false,
    playbackRate: 1,
    play: vi.fn(),
    pause: vi.fn()
  };
  el.play.mockImplementation(() => {
    el.paused = false;
    return Promise.resolve();
  });
  el.pause.mockImplementation(() => {
    el.paused = true;
  });
  return el;
}

function makeDeck(el: FakeEl): Deck {
  return { label: 'A', el: el as unknown as HTMLAudioElement, videoId: null, mixVolume: 1 };
}

describe('scheduled deck', () => {
  let now = 0;
  let el: FakeEl;
  let deck: ScheduledDeck;

  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
    el = makeEl();
    deck = new ScheduledDeck(makeDeck(el), () => now);
  });

  afterEach(() => {
    deck.release();
    vi.useRealTimers();
  });

  it('seeks before the mark and starts on it', () => {
    deck.playAt(10, 50, 1);
    deck.engage();

    now = 9.76;
    deck.service();
    expect(el.currentTime).toBe(50);
    expect(el.play).not.toHaveBeenCalled();

    now = 9.97;
    deck.service();
    expect(el.play).toHaveBeenCalledTimes(1);
    expect(el.paused).toBe(false);
  });

  it('nudges a deck that is slightly ahead instead of seeking it', () => {
    deck.playAt(10, 50, 1);
    deck.engage();
    now = 9.97;
    deck.service();

    now = 10;
    el.currentTime = 50.04; // 40 ms ahead of the timeline 40 ms after the mark
    deck.service();
    expect(el.currentTime).toBe(50.04);
    expect(el.playbackRate).toBeLessThan(1);
    expect(el.playbackRate).toBeGreaterThan(0.96);
  });

  it('seeks when the deck has drifted further than the deadband can fix', () => {
    deck.playAt(10, 50, 1);
    deck.engage();
    now = 9.97;
    deck.service();

    now = 20;
    el.currentTime = 60.4; // 0.4 s long
    deck.service();
    expect(el.currentTime).toBeCloseTo(60, 6);
    expect(el.playbackRate).toBe(1);
  });

  it('stops the deck at its scheduled time', () => {
    deck.playAt(0, 100, 1);
    deck.engage();
    deck.service();
    expect(el.paused).toBe(false);

    now = 19.9;
    el.currentTime = 119.9;
    deck.pauseAt(20);
    now = 19.97;
    deck.service();
    expect(el.pause).toHaveBeenCalledTimes(1);
    expect(el.paused).toBe(true);
  });

  it('changes rate at a future time, not before', () => {
    deck.playAt(0, 0, 1);
    deck.engage();
    deck.service();
    deck.setRate(0.9, 15);

    now = 14.9;
    deck.service();
    expect(el.playbackRate).toBe(1);

    now = 15.02;
    el.currentTime = 15.018; // on the 0.9x line, so only the scheduled rate shows
    deck.service();
    expect(el.playbackRate).toBe(0.9);
  });

  it('mirrors a free-running element so ctxTimeAt can be asked', () => {
    el.currentTime = 100;
    el.paused = false;
    now = 5;
    deck.sync();
    expect(deck.timeline.lastOutput).toBe(5);
    expect(deck.timeline.ctxTimeAt(110, 5)).toBeCloseTo(15, 6);
  });

  it('release() hands the element back at its own speed', () => {
    deck.playAt(0, 0, 0.94);
    deck.engage();
    deck.service();
    expect(el.playbackRate).toBe(0.94);
    deck.release();
    expect(el.playbackRate).toBe(1);
    expect(deck.hasPending).toBe(false);
  });

  it('releases the old timeline so a reused deck starts the next track at zero', () => {
    // A deck is reused every other transition. The first track's transport
    // mirrored its end; if that timeline survives release, the next playAt()
    // is scheduled in the future while the servo keeps reading the old end and
    // seeks the freshly-loaded incoming track straight to its duration.
    deck.playAt(0, 0, 1);
    deck.engage();
    deck.service();
    now = 300;
    el.currentTime = 300;
    deck.pauseAt(300);
    deck.service();
    deck.release();
    expect(deck.timeline.isEmpty).toBe(true);

    // the deck is loaded with a new track and scheduled as the incoming one
    now = 500;
    el.currentTime = 0;
    deck.playAt(510, 0, 1);
    deck.engage();
    deck.service();
    expect(el.currentTime).toBe(0);
  });
});
