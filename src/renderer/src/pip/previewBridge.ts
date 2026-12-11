import type { PipAction, PipHello, PipSnapshot, PipTrack } from '../../../shared/pip';
import type { LyricLine } from '../../../shared/types';
import type { PipBridge } from './bridge';

/**
 * Dev-only stand-in used at /pip.html in a plain browser. The real window
 * always has the preload bridge; this exists so the card can be designed
 * and reviewed without booting the shell.
 */

const LINES = [
  'Streetlights bleed through the window',
  'A city breathing slow beneath the floor',
  'I keep the radio on for the silence',
  'Counting the cars that never stop',
  'Midnight transit, hold the line',
  'Every station sounds like home',
  'Paper maps and borrowed time',
  'We are almost there, almost there',
  'The morning leans against the glass',
  'And all the streets are letting go',
  'Midnight transit, hold the line',
  'Every station sounds like home'
];

const LYRICS: LyricLine[] = LINES.map((text, i) => {
  const start = 4 + i * 4.6;
  const parts = text.split(' ');
  const step = 3.4 / parts.length;
  return {
    time: start,
    text,
    words: parts.map((word, j) => ({
      text: j === parts.length - 1 ? word : word + ' ',
      start: (start + j * step) * 1000,
      end: (start + (j + 1) * step) * 1000
    }))
  };
});

const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#ff5e62'/><stop offset='0.55' stop-color='#d94b8b'/><stop offset='1' stop-color='#4776e6'/></linearGradient></defs><rect width='300' height='300' fill='url(#g)'/><circle cx='228' cy='78' r='96' fill='#ffb36b' opacity='0.35'/></svg>";
const THUMB = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);

const TRACKS: Array<PipTrack & { duration: number }> = [
  { videoId: 'preview-1', title: 'Midnight Transit', author: 'Loop Theory', album: 'Night Drive', thumb: THUMB, duration: 214 },
  { videoId: 'preview-2', title: 'Every Ghost I Know', author: 'Sea of Wires', album: 'Analog Heart', thumb: THUMB, duration: 196 },
  { videoId: 'preview-3', title: 'Gold Hour', author: 'Cassette Fever', album: 'Field Notes', thumb: THUMB, duration: 231 }
];

export function createPreviewBridge(): PipBridge {
  const stateListeners = new Set<(state: PipSnapshot) => void>();
  const pinListeners = new Set<(pinned: boolean) => void>();
  let index = 0;
  let playing = true;
  let pinned = true;
  let lyricsOpen = false;
  let liked = false;
  let base = 26.5;
  let startedAt = performance.now();

  const elapsed = () => (playing ? (performance.now() - startedAt) / 1000 : 0);
  const position = () => Math.min(TRACKS[index].duration, base + elapsed());

  const snapshot = (): PipSnapshot => ({
    track: TRACKS[index],
    playing,
    time: position(),
    duration: TRACKS[index].duration,
    liked,
    lyrics: LYRICS,
    lyricsState: 'ready',
    lyricsOpen,
    blur: true,
    theme: 'dark',
    pipIslandPosition: 'top-center',
    pipIslandMode: 'dynamic',
    at: Date.now()
  });

  const emit = () => {
    const state = snapshot();
    stateListeners.forEach((cb) => cb(state));
  };

  const emitPin = () => pinListeners.forEach((cb) => cb(pinned));

  window.setInterval(emit, 250);

  const act = (action: PipAction) => {
    if (action.type === 'toggle') {
      const at = position();
      if (playing) {
        base = at;
        playing = false;
      } else {
        base = at;
        playing = true;
        startedAt = performance.now();
      }
    } else if (action.type === 'next' || action.type === 'prev') {
      index = (index + (action.type === 'next' ? 1 : TRACKS.length - 1)) % TRACKS.length;
      base = 0;
      startedAt = performance.now();
    } else if (action.type === 'seek') {
      base = Math.max(0, Math.min(TRACKS[index].duration, action.time));
      startedAt = performance.now();
    } else if (action.type === 'like') {
      liked = !liked;
    } else if (action.type === 'lyrics') {
      lyricsOpen = action.open;
    } else if (action.type === 'expand') {
      document.documentElement.dataset.previewExpanded = '1';
      return;
    }
    emit();
  };

  return {
    hello: async (): Promise<PipHello> => ({ pinned, state: snapshot() }),
    onState: (cb) => {
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    },
    onPin: (cb) => {
      pinListeners.add(cb);
      return () => pinListeners.delete(cb);
    },
    setPinned: (value) => {
      pinned = value;
      emitPin();
    },
    action: act,
    resize: () => undefined,
    close: () => {
      document.documentElement.dataset.previewClosed = '1';
    }
  };
}
