# AutoMix in Wavy

`src/renderer/src/audio/automix/` is a port of the AutoMix engine
(https://github.com/heydavidf/automix, Copyright (C) 2026 David Finnegan,
AGPL-3.0-only) as adapted for the web by BitChord
(https://github.com/kushagrasinghx/BitChord, `web/app/src/playback/automix/`).

## What runs

- `timeline.ts` — track time <-> AudioContext time mirror, from `timeline.ts`.
- `grid.ts` — beat / bar / phrase maths, from `grid.ts`.
- `plan.ts` — the pure part of `transition-scheduler.ts`: which blend, how
  long, where each track enters and leaves, and the one stretch rate.
- `servo.ts` — the phase-lock correction from `deck.ts`.
- `deck.ts` — one deck's transport: a Timeline, a pending-change queue and a
  servo that holds the element on the line. AutoMix posts to a worklet; an
  `<audio>` element is posted just before the mark and corrected afterwards.
- `apply.ts` — puts a plan on the decks on the audio clock: equal-power
  curves, bass swap / sweeps, transport changes, and the 8 x 3 s glide back
  to unity after a blend.
- `loopPlan.ts`, `loopDeck.ts`, `loopMix.ts` — the loop mix: a decoded phrase
  repeated on a signalsmith-stretch deck (MIT) when the outgoing file ends
  before the blend does.

## Differences from the reference

- The element decks never change tempo together: the incoming one takes the
  planned rate, the outgoing one keeps its own, and it glides back after the
  blend — as in `transition-scheduler.ts`, not the loop-mix master ramp.
- The loop mix chooses its phrase from the RMS energy curve only. AutoMix also
  refuses loops that would catch a vocal, which needs per-beat features this
  app's analysis does not compute yet.
- The loop mix is a best-effort overlay: if the worklet, the bytes or the
  decode fail, the blend runs without it and the loop mix is disabled for the
  session.

## Licence

AutoMix is AGPL-3.0-only. Code in this folder derived from it stays under
AGPL-3.0-only: if Wavy is ever distributed, the whole work must be licensed
under the AGPL (or this folder replaced with an independent implementation).
Keeping the port in one folder makes that replacement, or the licence
decision, a one-directory change.
