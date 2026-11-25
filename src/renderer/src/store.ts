import { create } from 'zustand';
import type { Track, QualityInfo } from '../../shared/types';

export const audio = new Audio();

// restore persisted volume
const initialVolume = Math.min(1, Math.max(0, Number(localStorage.getItem('wavy-volume') ?? 0.8)));
audio.volume = initialVolume;

interface PlayerStore {
  queue: Track[];
  index: number;
  playing: boolean;
  loading: boolean;
  expanded: boolean;
  time: number;
  duration: number;
  quality?: QualityInfo;
  volume: number;
  view: 'home' | 'library' | 'settings';
  query: string;
  results: Track[];
  searching: boolean;
  error?: string;
  play: (queue: Track[], index: number) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (t: number) => void;
  setVolume: (v: number) => void;
  setExpanded: (v: boolean) => void;
  setView: (v: PlayerStore['view']) => void;
  setQuery: (q: string) => void;
  doSearch: (q: string) => Promise<void>;
}

async function load(track: Track) {
  useStore.setState({ loading: true, quality: undefined, time: 0, duration: track.duration ?? 0 });
  try {
    const info = await window.wavy.resolve(track.videoId);
    audio.src = `wavy-stream://s/${track.videoId}`;
    await audio.play();
    useStore.setState({ loading: false, quality: info.quality });

    // System media controls (works via MediaSession in Chromium/Electron)
    if ('mediaSession' in navigator && track.thumb) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.author,
        album: track.album ?? undefined,
        artwork: [{ src: track.thumb, sizes: '640x640' }]
      });
      navigator.mediaSession.setActionHandler('play', () => useStore.getState().toggle());
      navigator.mediaSession.setActionHandler('pause', () => useStore.getState().toggle());
      navigator.mediaSession.setActionHandler('nexttrack', () => useStore.getState().next());
      navigator.mediaSession.setActionHandler('previoustrack', () => useStore.getState().prev());
    }
  } catch (err) {
    console.error('[wavy] load failed:', err);
    // User pressing pause before src loads aborts play() — not an error worth showing
    const msg = err instanceof Error && err.name === 'AbortError' ? undefined : String(err);
    useStore.setState({ loading: false, error: msg });
  }
}

export const useStore = create<PlayerStore>((set, get) => ({
  queue: [],
  index: -1,
  playing: false,
  loading: false,
  expanded: false,
  time: 0,
  duration: 0,
  quality: undefined,
  volume: initialVolume,
  view: 'home',
  query: '',
  results: [],
  searching: false,
  error: undefined,

  play: (queue, index) => {
    set({ queue, index, error: undefined });
    void load(queue[index]);
  },

  toggle: () => {
    if (audio.paused) void audio.play();
    else audio.pause();
  },

  next: () => {
    const { queue, index } = get();
    if (index + 1 < queue.length) {
      set({ index: index + 1 });
      void load(queue[index + 1]);
    } else {
      audio.pause();
    }
  },

  prev: () => {
    const { queue, index, time } = get();
    if (time > 3) {
      audio.currentTime = 0;
      return;
    }
    if (index - 1 >= 0) {
      set({ index: index - 1 });
      void load(queue[index - 1]);
    }
  },

  seek: (t) => {
    audio.currentTime = t;
    set({ time: t });
  },

  setVolume: (v) => {
    const clamped = Math.min(1, Math.max(0, v));
    audio.volume = clamped;
    localStorage.setItem('wavy-volume', String(clamped));
    set({ volume: clamped });
  },

  setExpanded: (v) => set({ expanded: v }),
  setView: (v) => set({ view: v }),
  setQuery: (q) => set({ query: q }),

  doSearch: async (q) => {
    set({ searching: true, error: undefined });
    try {
      const results = await window.wavy.search(q);
      set({ results, searching: false });
    } catch (err) {
      set({ searching: false, error: String(err) });
    }
  }
}));

// Wire global audio events once, at module scope
audio.addEventListener('ended', () => useStore.getState().next());
audio.addEventListener('timeupdate', () =>
  useStore.setState({ time: audio.currentTime, duration: audio.duration || 0 })
);
audio.addEventListener('play', () => useStore.setState({ playing: true }));
audio.addEventListener('pause', () => useStore.setState({ playing: false }));
