// Ported from AutoMix (https://github.com/heydavidf/automix) via BitChord
// (https://github.com/kushagrasinghx/BitChord), Copyright (C) 2026 David
// Finnegan, AGPL-3.0-only. See ./NOTICE.md in this folder.

/** Off by more than this, seek; below it, nudge the rate. */
export const SEEK_ERROR_SEC = 0.25;
/** Inside this the element is on the beat (a 16th at 128 BPM is 117 ms). */
export const DEADBAND_SEC = 0.006;
/** Largest nudge: 3% is below what a listener hears with pitch preserved. */
export const MAX_NUDGE = 0.03;
/** Largest nudge while the deck is still too quiet to be heard clearly. */
export const MAX_QUIET_NUDGE = 0.1;
/** Seconds of error corrected per second of playback. */
export const SERVO_GAIN = 0.8;

/**
 * How much to stretch the rate to close `errorSec` (element minus expected).
 * Positive error means the element is ahead, so the rate comes down.
 */
export function servoNudge(errorSec: number, quiet: boolean): number {
  if (Math.abs(errorSec) < DEADBAND_SEC) return 0;
  const max = quiet ? MAX_QUIET_NUDGE : MAX_NUDGE;
  return Math.max(-max, Math.min(max, -errorSec * SERVO_GAIN));
}
