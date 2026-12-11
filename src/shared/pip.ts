import type { LyricLine, Track } from './types';

/**
 * The picture-in-picture window is a second renderer, not a copy of the app.
 * These are the only values that cross the process boundary: a small, flat
 * snapshot the card can draw, and a closed set of actions it can send back.
 */

export const PIP_OPEN = 'wavy:pip:open';
export const PIP_CLOSE = 'wavy:pip:close';
export const PIP_STATE = 'wavy:pip:state';
export const PIP_ACTION = 'wavy:pip:action';
export const PIP_PIN = 'wavy:pip:pin';
export const PIP_VISIBILITY = 'wavy:pip:visibility';
export const PIP_RESIZE = 'wavy:pip:resize';
export const PIP_HELLO = 'wavy:pip:hello';

/** Metadata only; the card never needs the whole queue. */
export type PipTrack = Pick<Track, 'videoId' | 'title' | 'author' | 'album' | 'thumb' | 'duration'>;

/** Resting corner for the picture-in-picture Dynamic Island. */
export type PipIslandPosition = 'top-center' | 'top-left' | 'top-right' | 'bottom-center' | 'bottom-right';

/** How the picture-in-picture island behaves: morphs, or stays at one size. */
export type PipIslandMode = 'dynamic' | 'expanded' | 'compact';

/** Natural size reported by the card renderer so the native window can follow its morph. */
export interface PipSize {
  width: number;
  height: number;
}

export interface PipSnapshot {
  track: PipTrack | null;
  playing: boolean;
  /** seconds at `at` — the card extrapolates from here with its own clock */
  time: number;
  duration: number;
  liked: boolean;
  lyrics: LyricLine[];
  lyricsState: 'idle' | 'loading' | 'ready' | 'none';
  lyricsOpen: boolean;
  blur: boolean;
  theme: 'light' | 'dark';
  /** Applies only inside picture-in-picture; the in-app mini player is unchanged. */
  pipIslandPosition: PipIslandPosition;
  pipIslandMode: PipIslandMode;
  /** epoch ms when `time` was sampled, so both clocks agree */
  at: number;
}

export interface PipOpenOptions {
  pinned: boolean;
  position?: PipIslandPosition;
}

export interface PipHello {
  pinned: boolean;
  state: PipSnapshot | null;
}

export type PipAction =
  | { type: 'toggle' }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'seek'; time: number }
  | { type: 'like' }
  | { type: 'lyrics'; open: boolean }
  | { type: 'close' }
  | { type: 'expand' };
