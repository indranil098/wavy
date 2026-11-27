import { audioContext } from '../decks';

/**
 * The audio clock, in seconds. The Web Audio clock is the one every scheduled
 * gain, EQ and rate change is placed on, so it is also the clock the blend is
 * planned against. Before the graph exists (or if it could not be built) the
 * wall clock stands in: unscheduled, but monotonic and the same units.
 */
export function nowSec(): number {
  const ctx = audioContext();
  return ctx ? ctx.currentTime : performance.now() / 1000;
}

/** Audio-context seconds as a Date.now() timestamp, for the UI and timers. */
export function toDateMs(sec: number): number {
  return Date.now() + (sec - nowSec()) * 1000;
}
