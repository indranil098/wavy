import { create } from 'zustand';
import type { Track, QualityInfo, LyricLine } from '../../shared/types';
import type { AuthAccount } from '../../shared/account';

export interface FeedItem {
  id: string;
  kind: 'song' | 'playlist';
  title: string;
  subtitle: string;
  thumb?: string;
}
export interface FeedSection {
  title: string;
  items: FeedItem[];
}

export const audio = new Audio();
let suggestToken = 0;

// restore persisted volume
const initialVolume = Math.min(1, Math.max(0, Number(localStorage.getItem('wavy-volume') ?? 0.8)));
audio.volume = initialVolume;

export interface LyricProviderMeta {
  id: string;
  name: string;
  wordLevel: boolean;
  note?: string;
}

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
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  likes: Record<string, boolean>;
  lyrics: LyricLine[];
  lyricsState: 'idle' | 'loading' | 'ready' | 'none';
  lyricsProvider: string;
  providers: LyricProviderMeta[];
  recents: Track[];
  hydrated: boolean;
  auth: { authed: boolean; account: AuthAccount | null };
  homeFeed: FeedSection[];
  homeState: 'idle' | 'loading' | 'ready';
  suggestions: string[];
  suggestionsOpen: boolean;
  streamSource: string;
  view: 'home' | 'search' | 'queue' | 'library' | 'settings';
  query: string;
  results: Track[];
  searching: boolean;
  error?: string;
  setLyricsProvider: (p: string) => void;
  playFromQueue: (i: number) => void;
  removeFromQueue: (i: number) => void;
  clearUpNext: () => void;
  playRecents: (i: number) => void;
  suggest: (q: string) => void;
  closeSuggestions: () => void;
  openPlaylist: (id: string, title?: string) => Promise<void>;
  playFeedSong: (item: FeedItem) => void;
  setAuth: (a: { authed: boolean; account: AuthAccount | null }) => void;
  setStreamSource: (s: string) => void;
  play: (queue: Track[], index: number) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (t: number) => void;
  setVolume: (v: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  toggleLike: () => void;
  setExpanded: (v: boolean) => void;
  setView: (v: PlayerStore['view']) => void;
  setQuery: (q: string) => void;
  doSearch: (q: string) => Promise<void>;
}

async function load(track: Track) {
  useStore.setState({ loading: true, quality: undefined, time: 0, duration: track.duration ?? 0, lyrics: [], lyricsState: 'loading' });
  try {
    const info = await window.wavy.resolve({
      videoId: track.videoId,
      source: useStore.getState().streamSource,
      title: track.title,
      author: track.author,
      album: track.album,
      duration: track.duration
    });
    audio.src = `wavy-stream://s/${track.videoId}`;
    await audio.play();
    useStore.setState({ loading: false, quality: info.quality });

    // remember in recents + persist the session (queue restore on next boot)
    {
      const s = useStore.getState();
      const recents = [track, ...s.recents.filter((r) => r.videoId !== track.videoId)].slice(0, 100);
      const idx = s.queue.findIndex((t) => t.videoId === track.videoId);
      useStore.setState({ recents });
      persistLibrary({
        recents,
        session: s.queue.length ? { queue: s.queue, index: idx >= 0 ? idx : s.index } : null
      });
    }

    // lyrics — fetched after playback starts so they never block music
    void window.wavy
      .lyrics({
        videoId: track.videoId,
        title: track.title,
        author: track.author,
        album: track.album,
        duration: track.duration,
        provider: useStore.getState().lyricsProvider
      })
      .then((lines) => {
        const cur = useStore.getState();
        if (cur.queue[cur.index]?.videoId !== track.videoId) return; // user moved on
        useStore.setState({ lyrics: lines ?? [], lyricsState: lines?.length ? 'ready' : 'none' });
      })
      .catch(() => useStore.setState({ lyricsState: 'none' }));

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


/* ------------------------------------------------------------- persistence */

function persistLibrary(extra?: { recents?: Track[]; session?: { queue: Track[]; index: number } | null }) {
  const s = useStore.getState();
  void window.wavy.libraryPatch({
    recents: extra?.recents ?? s.recents,
    likes: s.likes,
    session: extra?.session ?? (s.queue.length ? { queue: s.queue, index: s.index } : null)
  });
}

// hydrate once at boot: restore likes, recents, and the last queue (paused)
void window.wavy
  .libraryGet()
  .then((lib) => {
    const migrated =
      lib.likes && Object.keys(lib.likes).length
        ? lib.likes
        : (() => {
            try {
              return JSON.parse(localStorage.getItem('wavy-likes') ?? '{}') as Record<string, boolean>;
            } catch {
              return {};
            }
          })();
    const state: Partial<PlayerStore> = {
      likes: migrated,
      recents: lib.recents ?? [],
      hydrated: true
    };
    if (lib.settings?.streamSource) state.streamSource = lib.settings.streamSource;
    void window.wavy
      .authStatus()
      .then((a) => useStore.setState({ auth: a }))
      .catch(() => undefined);
    useStore.setState({ homeState: 'loading' });
    void window.wavy
      .homefeed()
      .then((sections) => useStore.setState({ homeFeed: sections as FeedSection[], homeState: 'ready' }))
      .catch(() => useStore.setState({ homeState: 'ready' }));
    if (lib.session?.queue?.length) {
      state.queue = lib.session.queue;
      state.index = Math.min(lib.session.index ?? 0, lib.session.queue.length - 1);
    }
    useStore.setState(state);
    if (localStorage.getItem('wavy-likes')) localStorage.removeItem('wavy-likes');
  })
  .catch(() => useStore.setState({ hydrated: true }));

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
  shuffle: false,
  repeat: 'off',
  likes: (() => {
    try {
      return JSON.parse(localStorage.getItem('wavy-likes') ?? '{}') as Record<string, boolean>;
    } catch {
      return {};
    }
  })(),
  lyrics: [],
  lyricsState: 'idle',
  lyricsProvider: localStorage.getItem('wavy-lyrics-provider') ?? 'auto',
  providers: [],
  recents: [],
  hydrated: false,
  auth: { authed: false, account: null },
  homeFeed: [],
  homeState: 'idle',
  suggestions: [],
  suggestionsOpen: false,
  streamSource: 'auto',
  view: 'home',
  query: '',
  results: [],
  searching: false,
  error: undefined,

  playFromQueue: (i) => {
    const { queue } = get();
    if (i < 0 || i >= queue.length) return;
    set({ index: i });
    void load(queue[i]);
  },

  removeFromQueue: (i) =>
    set((s) => {
      if (i === s.index) return {}; // can't remove the playing track
      const queue = s.queue.filter((_, j) => j !== i);
      const index = i < s.index ? s.index - 1 : s.index;
      return { queue, index };
    }),

  clearUpNext: () => set((s) => ({ queue: s.queue.slice(0, s.index + 1) })),

  playRecents: (i) => {
    const { recents } = get();
    const track = recents[i];
    if (!track) return;
    const queue = [track, ...recents.filter((_, j) => j !== i)];
    set({ queue, index: 0 });
    void load(track);
  },

  setAuth: (a) => {
    set({ auth: a, homeFeed: [], homeState: 'loading' });
    // feed differs between anonymous and signed-in — refetch
    void window.wavy
      .homefeed()
      .then((sections) => useStore.setState({ homeFeed: sections as FeedSection[], homeState: 'ready' }))
      .catch(() => useStore.setState({ homeState: 'ready' }));
  },

  openPlaylist: async (id, title) => {
    try {
      const tracks = await window.wavy.playlist(id);
      if (tracks.length) {
        set({ queue: tracks, index: 0 });
        persistLibrary({ session: { queue: tracks, index: 0 } });
        void load(tracks[0]);
      } else if (title) {
        // mix card without a direct track — search for it instead
        void useStore.getState().doSearch(title);
      }
    } catch {
      /* ignore */
    }
  },

  playFeedSong: (item) => {
    const track: Track = {
      videoId: item.id,
      title: item.title,
      author: item.subtitle,
      thumb: item.thumb
    };
    const queue = [track, ...useStore.getState().recents.filter((r) => r.videoId !== item.id).slice(0, 12)];
    set({ queue, index: 0 });
    persistLibrary({ session: { queue, index: 0 } });
    void load(track);
  },

  suggest: (q) => {
    if (!q.trim()) {
      set({ suggestions: [], suggestionsOpen: false });
      return;
    }
    const token = ++suggestToken;
    window.setTimeout(() => {
      if (token !== suggestToken) return;
      void window.wavy
        .suggestions(q)
        .then((list) => {
          if (token !== suggestToken) return;
          set({ suggestions: list, suggestionsOpen: list.length > 0 });
        })
        .catch(() => set({ suggestions: [] }));
    }, 220);
  },

  closeSuggestions: () => set({ suggestionsOpen: false }),

  setStreamSource: (source) => {
    set({ streamSource: source });
    void window.wavy.libraryPatch({ settings: { streamSource: source } });
  },

  setLyricsProvider: (p) => {
    localStorage.setItem('wavy-lyrics-provider', p);
    set({ lyricsProvider: p, lyrics: [], lyricsState: 'loading' });
    const { queue, index } = get();
    const track = queue[index];
    if (!track) return;
    void window.wavy
      .lyrics({
        videoId: track.videoId,
        title: track.title,
        author: track.author,
        album: track.album,
        duration: track.duration,
        provider: p
      })
      .then((lines) => {
        const cur = useStore.getState();
        if (cur.queue[cur.index]?.videoId !== track.videoId) return;
        set({ lyrics: lines ?? [], lyricsState: lines?.length ? 'ready' : 'none' });
      })
      .catch(() => useStore.setState({ lyricsState: 'none' }));
  },

  play: (queue, index) => {
    set({ queue, index, error: undefined });
    persistLibrary({ session: { queue, index } });
    void load(queue[index]);
  },

  toggle: () => {
    if (audio.paused) void audio.play();
    else audio.pause();
  },

  next: () => {
    const { queue, index, repeat } = get();
    if (repeat === 'one') {
      audio.currentTime = 0;
      void audio.play();
      return;
    }
    if (index + 1 < queue.length) {
      set({ index: index + 1 });
      void load(queue[index + 1]);
    } else if (repeat === 'all' && queue.length) {
      set({ index: 0 });
      void load(queue[0]);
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

  toggleShuffle: () =>
    set((s) => {
      const shuffle = !s.shuffle;
      if (!shuffle) return { shuffle };
      // shuffle the queue, keeping the current track first
      const current = s.queue[s.index];
      const rest = s.queue.filter((_, i) => i !== s.index);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      return { shuffle, queue: current ? [current, ...rest] : s.queue, index: current ? 0 : s.index };
    }),

  cycleRepeat: () =>
    set((s) => ({ repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off' })),

  toggleLike: () =>
    set((s) => {
      const track = s.queue[s.index];
      if (!track) return {};
      const likes = { ...s.likes, [track.videoId]: !s.likes[track.videoId] };
      queueMicrotask(() => persistLibrary());
      return { likes };
    }),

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

// The main process may reroute a dead source mid-play — keep the quality chip honest
window.wavy.onQuality?.(({ videoId, quality }) => {
  const s = useStore.getState();
  if (s.queue[s.index]?.videoId === videoId) useStore.setState({ quality });
});

// Wire global audio events once, at module scope
audio.addEventListener('ended', () => useStore.getState().next());
audio.addEventListener('timeupdate', () =>
  useStore.setState({ time: audio.currentTime, duration: audio.duration || 0 })
);
audio.addEventListener('play', () => useStore.setState({ playing: true }));
audio.addEventListener('pause', () => useStore.setState({ playing: false }));
