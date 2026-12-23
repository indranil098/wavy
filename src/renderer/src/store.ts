import { create } from 'zustand';
import type { Track, QualityInfo, LyricLine } from '../../shared/types';
import type { ImportedPlaylist, ImportProgress } from '../../shared/imported';
import { extendStation } from '../../shared/queueBuilder';
import {
  appendToQueue,
  insertNext,
  jump,
  reorderUpNext as reorderUpNextInQueue,
  type QueueTrack,
} from './queue/userQueue';
import {
  feedErrorMessage,
  pickMoods,
  type FeedItem,
  type FeedSection,
  type FeedKind,
  type MoodItem,
} from '../../shared/feed';
import { buildDailyFallback, trackToFeedItem } from '../../shared/daily';
import { mergeLikes } from './queue/mergeLikes';
import type { AuthAccount } from '../../shared/account';
import type { PipIslandMode, PipIslandPosition } from '../../shared/pip';
import type { AddonRef } from '../../shared/addons';
import type { DiscordAuthKind, DiscordJoinRequest, DiscordStatusKind } from '../../shared/presence';
import { roomPresence } from './presenceBridge';
import { DEFAULT_ADDONS } from '../../shared/addons';
import { AutoDJ, type TransitionMode } from './audio/autodj';
import { audio, backDeck, decks, flipFront, isFront, restoreFrontMix, resumeAudio, setUserVolume } from './audio/decks';

export type { FeedItem, FeedSection } from '../../shared/feed';

/** The user's volume, applied through the decks module (no Web Audio). */
export function setGlobalVolume(v: number): void {
  setUserVolume(v);
}
export { audio };

let suggestToken = 0;
// one owner at a time for the home feed — concurrent fetches used to
// double-blank the shelf and let the loser's stale write win
let feedToken = 0;
// one owner for the daily hero — the local first paint must not overwrite a
// slower Discover Mix answer, and a failed mix must not retry every render
let dailyToken = 0;
let dailyMixAttempt = '';
// Explore is account-scoped too; a slow mood row must not land after a switch
let moodToken = 0;
// lyrics belong to one track at a time — an automix blend swaps the track
// without a resolve, and a slow answer for the previous song must not land
let lyricsToken = 0;

// restore persisted volume; a fresh install starts at full
const initialVolume = Math.min(1, Math.max(0, Number(localStorage.getItem('wavy-volume') ?? 1)));

// recent searches are local and tiny — restored once, then kept in sync
function readSearchHistory(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem('wavy-search-history') ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, 8);
  } catch {
    return [];
  }
}

function persistSearchHistory(history: string[]): void {
  try {
    localStorage.setItem('wavy-search-history', JSON.stringify(history));
  } catch {
    // storage full/blocked — history is a convenience, never a hard failure
  }
}
// both transitions are off until the listener turns one on
const initialTransitionMode: TransitionMode = (() => {
  const raw = localStorage.getItem('wavy-transition');
  return raw === 'crossfade' || raw === 'automix' ? raw : 'off';
})();
const initialCrossfadeSec = (() => {
  const v = Math.round(Number(localStorage.getItem('wavy-crossfade') ?? 6));
  return Number.isFinite(v) ? Math.min(20, Math.max(0, v)) : 6;
})();
setUserVolume(initialVolume);

export interface LyricProviderMeta {
  id: string;
  name: string;
  wordLevel: boolean;
  note?: string;
}

export interface CollectionState {
  kind: 'album' | 'playlist' | 'artist';
  id: string;
  title: string;
  subtitle?: string;
  /** artist bio / playlist blurb, when YouTube sends one */
  description?: string;
  thumb?: string;
  /** wide artist header art, used only by the artist hero */
  banner?: string;
  /** monthly listeners or subscriber count on an artist page */
  audience?: string;
  tracks: Track[];
  /** "More by …" / "Fans might like" carousels under the track list */
  sections: FeedSection[];
  loading: boolean;
  error?: string;
}

export type View = 'home' | 'search' | 'library' | 'settings' | 'collection';

/** One step of the back stack: the page and collection to restore. */
interface CollectionHistoryEntry {
  view: View;
  collection: CollectionState | null;
}

export interface SearchItem {
  id: string;
  kind: 'song' | 'album' | 'artist' | 'playlist';
  title: string;
  subtitle: string;
  thumb?: string;
  author?: string;
  authorId?: string;
  duration?: number;
  album?: string;
  albumId?: string;
}

export type PlaybackIntent =
  | { kind: 'play'; queue: Track[]; index: number }
  | { kind: 'playAt'; index: number }
  | { kind: 'toggle' }
  | { kind: 'next' }
  | { kind: 'prev' }
  | { kind: 'seek'; time: number };

/**
 * A room owns the transport while it is open: guests do not move a playhead
 * themselves, they ask the host to, and the host publishes the result. The
 * engine installs this gate; null means nobody is listening together.
 */
let roomGate: ((intent: PlaybackIntent) => boolean) | null = null;
export function setRoomGate(gate: ((intent: PlaybackIntent) => boolean) | null) {
  roomGate = gate;
}

/**
 * Lossless is a different master with a different length, so every peer in a
 * room is pinned to the same YouTube stream until the room closes. While this
 * is set the resolver is never asked for lossless and the source dropdown
 * cannot change under the host's feet.
 */
let roomSourceLock = false;
export function setRoomSourceLock(locked: boolean) {
  roomSourceLock = locked;
  if (locked) autodj.cancel();
}

export function isRoomSourceLocked() {
  return roomSourceLock;
}

function roomBlocked(intent: PlaybackIntent): boolean {
  return roomGate ? roomGate(intent) : false;
}

export interface SearchResults {
  top: SearchItem[];
  songs: SearchItem[];
  albums: SearchItem[];
  artists: SearchItem[];
  playlists: SearchItem[];
}

const EMPTY_RESULTS: SearchResults = { top: [], songs: [], albums: [], artists: [], playlists: [] };

interface PlayerStore {
  queue: QueueTrack[];
  index: number;
  playing: boolean;
  loading: boolean;
  expanded: boolean;
  /** the native picture-in-picture card is up; the app window may be hidden */
  pipOpen: boolean;
  /** keep the card above every window (Settings and the card's pin button) */
  pipPinned: boolean;
  /** the card's lyric section is open */
  pipLyrics: boolean;
  time: number;
  duration: number;
  quality?: QualityInfo;
  /** playing off YouTube while a lossless/high-bitrate source is searched */
  qualityUpgrading: boolean;
  volume: number;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  /** Off by default; the listener picks a transition in Settings. */
  transitionMode: TransitionMode;
  /** Crossfade length in seconds, 0–20. */
  crossfadeSec: number;
  roomOpen: (queue: Track[], index: number, autoplay: boolean) => Promise<void>;
  roomReload: () => Promise<void>;
  setTransitionMode: (m: TransitionMode) => void;
  setCrossfadeSec: (s: number) => void;
  likes: Record<string, boolean>;
  /** Full records for liked songs, newest first. */
  likedTracks: Track[];
  lyrics: LyricLine[];
  lyricsState: 'idle' | 'loading' | 'ready' | 'none';
  lyricsProvider: string;
  /** optional BetterLyrics API key (persisted in library settings) */
  lyricsApiKey: string;
  providers: LyricProviderMeta[];
  recents: Track[];
  hydrated: boolean;
  auth: { authed: boolean; account: AuthAccount | null };
  /** app version from the packaged shell — sidebar shows it, updater keys off it */
  appVersion: string;
  /** GitHub-release auto-update state, driven by main-process events */
  updater: {
    status: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error';
    next?: string;
    percent?: number;
    mbps?: number;
    message?: string;
    /** GitHub release body for `next`, shown in the pre-install popup */
    notes?: string;
    releaseUrl?: string;
    releaseDate?: string;
    /** the actual installer asset on the GitHub release */
    assetName?: string;
    assetSize?: number;
    assetUrl?: string;
  };
  /** the premium pre-install popup (only ever opens on 'ready') */
  updaterPopupOpen: boolean;
  dismissUpdatePopup: () => void;
  openUpdatePopup: () => void;
  homeFeed: FeedSection[];
  homeState: 'idle' | 'loading' | 'ready';
  /** Daily Discovery: the account's Discover Mix, or the local fallback while it loads. */
  dailyDiscovery: FeedItem[];
  dailyState: 'idle' | 'loading' | 'ready';
  dailyDate: string;
  dailyFromMix: boolean;
  loadDailyDiscovery: (force?: boolean) => Promise<void>;
  /** Mood/genre buttons from the signed-in user's Explore page. */
  moods: MoodItem[];
  moodsState: 'idle' | 'loading' | 'ready' | 'error';
  loadMoods: (force?: boolean) => Promise<void>;
  /** BitChord feed: later shelves load as a sentinel nears the bottom */
  feedHasMore: boolean;
  feedLoadingMore: boolean;
  feedMoreError: boolean;
  suggestions: string[];
  suggestionsOpen: boolean;
  streamSource: string;
  /** your own lossless instance (hifi-api or monochrome), empty when unset */
  losslessBase: string;
  /** community add-ons, in the order they are asked */
  addons: AddonRef[];
  /** Discord Rich Presence (Settings → Connections) */
  discordPresence: boolean;
  /** the user's own Discord application id; empty = Wavy's built-in */
  discordClientId: string;
  discordStatus: DiscordStatusKind;
  discordStatusDetail: string;
  /** Discord account link (sign-in) state, separate from the connection status above */
  discordAuth: DiscordAuthKind;
  discordUsername: string;
  /** this build carries Wavy's built-in application secret, so sign-in is offered */
  discordBuiltInSecret: boolean;
  discordAuthDetail: string;
  /** a friend asked to join from Discord; answered via replyDiscordJoin */
  discordJoinRequest: DiscordJoinRequest | null;
  /** Mochy rule: animation speed is a user setting (×0.5 – ×2) */
  motionSpeed: number;
  /** Picture-in-picture Dynamic Island: resting corner of the screen. The in-app mini player always stays at the bottom. */
  pipIslandPosition: PipIslandPosition;
  /** PiP Dynamic Island behaviour: morph on hover/click, always big, or always compact */
  pipIslandMode: PipIslandMode;
  /** Decorative blur (glass, artwork blur-up, dial glow). Off for max scroll smoothness. */
  blurEffects: boolean;
  view: View;
  /** the view to return to when leaving a collection page */
  prevView: View;
  collection: CollectionState | null;
  /** every album/playlist/artist opened, so Back walks the real path */
  history: CollectionHistoryEntry[];
  /** the seed the running radio was built from — one station per seed */
  radioSeed: string | null;
  /** The station came back empty — stop asking until the next song starts one. */
  radioEmpty: boolean;
  /** Autoplay: extend the queue with the radio when it runs low. On by default. */
  autoplay: boolean;
  setAutoplay: (v: boolean) => void;
  /** What the queue was started from, shown as "Playing from …" in Up next. */
  queueSource: string | null;
  radioLoading: boolean;
  query: string;
  results: SearchResults;
  searching: boolean;
  /** last few searches, newest first — the Search page's empty state */
  searchHistory: string[];
  rememberSearch: (q: string) => void;
  clearSearchHistory: () => void;
  /** the keyboard-shortcut sheet, opened with ? or from the sidebar */
  shortcutsOpen: boolean;
  setShortcutsOpen: (v: boolean) => void;
  error?: string;
  setLyricsProvider: (p: string) => void;
  setLyricsApiKey: (key: string) => void;
  playFromQueue: (i: number) => void;
  playNext: (track: Track) => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (i: number) => void;
  reorderUpNext: (upNext: QueueTrack[]) => void;
  clearUpNext: () => void;
  /** pull the account's Liked Music and make it the local liked set */
  syncLikes: () => Promise<void>;
  /** the signed-in user's saved playlists */
  accountPlaylists: Array<{ id: string; kind: FeedKind; title: string; subtitle: string; thumb?: string }>;
  playlistsState: 'idle' | 'loading' | 'ready' | 'error';
  loadAccountPlaylists: (force?: boolean) => Promise<void>;
  /** add one song to one of the account's playlists */
  addToPlaylist: (playlistId: string, track: Track) => Promise<boolean>;
  /** playlists pasted in via Library → Import Your Music (stored locally) */
  importedPlaylists: ImportedPlaylist[];
  importingLink: boolean;
  /** the latest offline-download event per imported playlist, while it runs */
  downloadJobs: Record<string, ImportProgress>;
  /** resolve one pasted link (YouTube Music or Spotify) into a stored playlist */
  importFromLink: (url: string) => Promise<ImportedPlaylist>;
  removeImported: (playlistId: string) => Promise<void>;
  /** save audio files for a playlist (all songs, or just [videoIds]) */
  downloadImported: (playlistId: string, videoIds?: string[]) => Promise<void>;
  cancelImportedDownload: (playlistId: string) => Promise<void>;
  openImportedFolder: (playlistId: string) => Promise<void>;
  playRecents: (i: number) => void;
  clearRecents: () => void;
  suggest: (q: string) => void;
  closeSuggestions: () => void;
  openCollection: (item: FeedItem) => void;
  /** Retry a collection page that failed without losing the page frame. */
  refreshCollection: () => void;
  /** Walk one step back: the album you came from, the artist before that, … */
  goBack: () => void;
  playCollection: (shuffle?: boolean) => void;
  /** Play/open a card's collection without navigating to it first. */
  playCollectionItem: (item: FeedItem, mode?: 'play' | 'shuffle' | 'radio') => Promise<void>;
  loadMoreFeed: () => void;
  startRadio: (seed: Track) => void;
  /** Append the next batch of the station. Resolves true when it grew the queue. [reseeded] guards the one roll-forward when a seed's mix is exhausted. */
  refillStation: (reseeded?: boolean, force?: boolean) => Promise<boolean>;
  playFeedSong: (item: FeedItem) => void;
  refreshHome: () => void;
  setAuth: (a: { authed: boolean; account: AuthAccount | null }) => void;
  setStreamSource: (s: string) => void;
  /** your own lossless instance, used ahead of the shared pool */
  setLosslessBase: (url: string) => void;
  setDiscordPresence: (v: boolean) => void;
  setDiscordClientId: (id: string, apply?: boolean) => void;
  signInDiscord: () => void;
  signOutDiscord: () => void;
  replyDiscordJoin: (accept: boolean) => void;
  /** vet and install a pasted manifest; resolves with the reason when it fails */
  addAddon: (address: string) => Promise<string | null>;
  removeAddon: (base: string) => void;
  setAddonEnabled: (base: string, enabled: boolean) => void;
  setAddonSetting: (base: string, key: string, value: string) => void;
  setMotionSpeed: (v: number) => void;
  setPipIslandPosition: (v: PipIslandPosition) => void;
  setPipIslandMode: (v: PipIslandMode) => void;
  setBlurEffects: (v: boolean) => void;
  play: (queue: Track[], index: number, source?: string | null) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (t: number) => void;
  setVolume: (v: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  toggleLike: () => void;
  /** like/unlike any track, not just the one playing (track menus) */
  toggleLikeTrack: (track: Track) => void;
  setExpanded: (v: boolean) => void;
  /** open/close the real OS window. Failures undo the optimistic state. */
  setPipOpen: (v: boolean) => void;
  /** Settings switch: persist and tell the live card immediately. */
  setPipPinned: (v: boolean) => void;
  /** the card's own pin button, echoed back by the shell */
  syncPipPinned: (v: boolean) => void;
  setPipLyrics: (v: boolean) => void;
  setView: (v: PlayerStore['view']) => void;
  setQuery: (q: string) => void;
  doSearch: (q: string) => Promise<void>;
}

/**
 * Fetch the home feed with a hard timeout and single-owner semantics, so
 * `homeState` can never stick on 'loading' and a slower stale fetch can never
 * clobber a newer one.
 */
async function fetchHomeFeed(refresh = false): Promise<void> {
  const token = ++feedToken;
  useStore.setState({ homeState: 'loading', homeFeed: [], feedHasMore: false, feedMoreError: false });
  try {
    const req = refresh ? window.wavy.homefeedRefresh() : window.wavy.homefeed();
    const sections = await Promise.race([
      req,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('feed timeout')), 12000)),
    ]);
    if (token !== feedToken) return; // a newer fetch owns the feed state
    useStore.setState({ homeFeed: sections as FeedSection[], homeState: 'ready', feedHasMore: true });
    // the feed is the personalisation source for the top sections — let them
    // upgrade from the local fallback as soon as the account page lands
    void useStore.getState().loadDailyDiscovery();
  } catch (err) {
    if (token !== feedToken) return;
    console.error('[wavy] home feed failed:', String(err).slice(0, 120));
    // keep any feed we already have; surface the failure on Home
    useStore.setState((s) => ({
      homeState: 'ready',
      feedHasMore: false,
      error: s.homeFeed.length ? undefined : feedErrorMessage(err),
    }));
  }
}

function localDayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The account's Daily Discover playlist, wherever it landed in the paged feed. */
function findDiscoverMix(sections: FeedSection[]): FeedItem | null {
  for (const section of sections) {
    if (!/daily discover|discover mix/i.test(section.title)) continue;
    const item = section.items.find((i) => i.kind === 'playlist' && /discover mix/i.test(i.title));
    if (item) return item;
  }
  for (const section of sections) {
    const item = section.items.find((i) => i.kind === 'playlist' && /discover mix/i.test(i.title));
    if (item) return item;
  }
  return null;
}

/** Lyrics for exactly one track — the newest request owns the store. */
function fetchLyrics(track: Track): void {
  const token = ++lyricsToken;
  useStore.setState({ lyrics: [], lyricsState: 'loading' });
  void window.wavy
    .lyrics({
      videoId: track.videoId,
      title: track.title,
      author: track.author,
      album: track.album,
      duration: track.duration,
      provider: useStore.getState().lyricsProvider,
      apiKey: useStore.getState().lyricsApiKey || undefined,
    })
    .then((lines) => {
      if (token !== lyricsToken) return; // a newer track already took over
      useStore.setState({ lyrics: lines ?? [], lyricsState: lines?.length ? 'ready' : 'none' });
    })
    .catch(() => {
      if (token !== lyricsToken) return;
      useStore.setState({ lyricsState: 'none' });
    });
}

/**
 * YTM-style rolling queue: as you play (and skip) forward, the tail is kept
 * at least this deep — when fewer upcoming tracks than this remain, the
 * station refills so new songs keep appearing at the bottom of Up next.
 */
const AUTOPLAY_KEEP = 3;

/** Fire-and-forget tail top-up, called on every track start. */
function ensureUpcoming(current?: Track): void {
  const s = useStore.getState();
  if (!s.autoplay || s.radioLoading) return;
  // A station that ran dry must not mute autoplay for the rest of the
  // session: the track now playing seeds a fresh mix, as on YouTube Music.
  if (s.radioEmpty) {
    if (!current || current.videoId === s.radioSeed) return;
    useStore.setState({ radioEmpty: false, radioSeed: current.videoId });
  }
  if (s.queue.length - s.index - 1 >= AUTOPLAY_KEEP) return;
  void useStore.getState().refillStation();
}

/**
 * Rows that were stored before their artist was known (station tails, restored
 * sessions, older feeds) keep an empty `author` and render a blank byline.
 * Ask the provider once per batch and merge what it knows — author first, then
 * album — so a fix lands in the queue, Recent, and the persisted library alike.
 */
const authorBackfillTried = new Set<string>();

function backfillAuthors(): void {
  const s = useStore.getState();
  const missing = [...s.queue, ...s.recents]
    .filter((t) => t?.videoId && !t.author && !authorBackfillTried.has(t.videoId))
    .map((t) => t.videoId);
  if (!missing.length || !window.wavy.trackMeta) return;
  const ids = [...new Set(missing)].slice(0, 24);
  for (const id of ids) authorBackfillTried.add(id);

  void window.wavy
    .trackMeta(ids)
    .then((found) => {
      if (!found) return;
      const merge = (t: Track): Track => {
        const meta = found[t.videoId];
        if (!meta) return t;
        const author = t.author || meta.author || '';
        const album = t.album ?? meta.album;
        if (author === t.author && album === t.album) return t;
        return { ...t, author, album };
      };
      const at = useStore.getState();
      const queue = at.queue.map(merge);
      const recents = at.recents.map(merge);
      if (queue.every((t, i) => t === at.queue[i]) && recents.every((t, i) => t === at.recents[i])) return;
      useStore.setState({ queue, recents });
      persistLibrary({ recents, session: queue.length ? { queue, index: at.index } : null });
    })
    .catch(() => {});
}

/**
 * The decoded stream is the last word on a track's length. Some station rows
 * arrive without one, and that empty value used to ride into Recent and make
 * the duration column look broken. Fill the queue + history once metadata is
 * known, and persist it so the fix survives a restart.
 */
function rememberDuration(videoId: string, seconds: number): void {
  if (!videoId || !Number.isFinite(seconds) || seconds <= 0) return;
  const rounded = Math.round(seconds);
  const s = useStore.getState();
  const queue = s.queue.map((t) => (t.videoId === videoId && !t.duration ? { ...t, duration: rounded } : t));
  const recents = s.recents.map((t) => (t.videoId === videoId && !t.duration ? { ...t, duration: rounded } : t));
  if (queue.every((t, i) => t === s.queue[i]) && recents.every((t, i) => t === s.recents[i])) return;
  useStore.setState({ queue, recents });
  persistLibrary({ recents, session: s.queue.length ? { queue, index: s.index } : null });
}

// one collection page load at a time — a slow album must never paint over the
// artist page the listener opened next
let collectionToken = 0;

/**
 * Album/playlist/artist pages are immutable for a session and cost a round
 * trip; hover prefetch warms this, so opening a card is instant. Ten minutes
 * is short enough that a saved playlist still refreshes within a sitting.
 */
const COLLECTION_TTL = 10 * 60_000;
type CollectionPage = Awaited<ReturnType<typeof window.wavy.collection>>;
const collectionCache = new Map<string, { page: CollectionPage; at: number }>();
const collectionInflight = new Map<string, Promise<CollectionPage>>();

function loadCollectionPage(id: string, force = false): Promise<CollectionPage> {
  // Imported playlists are stored locally (Library → Import Your Music):
  // their page is the stored record, no round trip to YouTube needed.
  if (id.startsWith('imp_')) {
    const local = useStore.getState().importedPlaylists.find((p) => p.id === id);
    if (local) {
      return Promise.resolve({
        id: local.id,
        kind: 'playlist',
        title: local.title,
        subtitle: local.subtitle ?? 'Imported playlist',
        thumb: local.thumb,
        tracks: local.tracks,
        sections: []
      } as CollectionPage);
    }
  }
  const hit = collectionCache.get(id);
  if (!force && hit && Date.now() - hit.at < COLLECTION_TTL) return Promise.resolve(hit.page);
  const flying = collectionInflight.get(id);
  if (!force && flying) return flying;
  const request = window.wavy
    .collection(id)
    .then((page) => {
      collectionCache.set(id, { page, at: Date.now() });
      return page;
    })
    .finally(() => collectionInflight.delete(id));
  collectionInflight.set(id, request);
  return request;
}

/** Warm a page from a hover/focus — never throws into the UI. */
export function prefetchCollection(id: string): void {
  if (!id) return;
  void loadCollectionPage(id).catch(() => {});
}

/** Fetch the current collection's full page into its already-painted frame. */
function fetchCollection(id: string, force = false): void {
  const token = ++collectionToken;
  loadCollectionPage(id, force)
    .then((page) => {
      if (token !== collectionToken) return;
      useStore.setState((s) => {
        if (!s.collection || s.collection.id !== id) return {};
        return {
          collection: {
            ...s.collection,
            kind: page.kind,
            title: page.title || s.collection.title,
            subtitle: page.subtitle || s.collection.subtitle,
            description: page.description,
            thumb: page.thumb ?? s.collection.thumb,
            banner: page.banner ?? s.collection.banner,
            audience: page.audience,
            tracks: page.tracks ?? [],
            sections: page.sections ?? [],
            loading: false,
            error: undefined,
          },
        };
      });
    })
    .catch((err) => {
      if (token !== collectionToken) return;
      useStore.setState((s) => {
        if (!s.collection || s.collection.id !== id) return {};
        return {
          collection: {
            ...s.collection,
            loading: false,
            error: `Couldn't load this ${s.collection.kind}: ${String(err).slice(0, 120)}`,
          },
        };
      });
    });
}

/** Resolve once the element knows its duration, or after a watchdog. */
function whenMetadata(el: HTMLAudioElement, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.removeEventListener('loadedmetadata', finish);
      el.removeEventListener('error', finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    el.addEventListener('loadedmetadata', finish, { once: true });
    el.addEventListener('error', finish, { once: true });
  });
}

async function load(track: Track, opts: { autoplay?: boolean } = {}) {
  // A new track supersedes any armed/running blend before the async resolve.
  autodj.stop();
  // auto starts on YouTube and upgrades in the background: say so on the chip
  // from the first frame, before any event from the main process can arrive
  const source = roomSourceLock ? 'youtube' : useStore.getState().streamSource;
  const autoplay = opts.autoplay !== false;
  const upgrading = !roomSourceLock && source === 'auto' && Boolean(track.title);
  armUpgradeWatch(upgrading);
  useStore.setState({
    loading: true,
    quality: undefined,
    qualityUpgrading: upgrading,
    time: 0,
    duration: track.duration ?? 0,
    lyrics: [],
    lyricsState: 'loading',
    error: undefined,
  });
  ensureUpcoming(track);
  // a row that arrived without an artist repairs itself on load, not only at boot
  if (!track.author) backfillAuthors();

  // Lyrics belong to the track, not to the fact that it is audible: a restored
  // session sits paused at 0:00, and the card used to sit on "Looking for lyrics…"
  // until someone pressed play. Fire-and-forget, so it never delays the music.
  fetchLyrics(track);

  try {
    const info = await window.wavy.resolve({
      videoId: track.videoId,
      source,
      title: track.title,
      author: track.author,
      album: track.album,
      duration: track.duration,
    });
    // resolve returns null when every source failed — setting the src anyway
    // used to throw a TypeError inside the catch and surface a raw crash
    if (!info) {
      audio.removeAttribute('src');
      audio.load();
      useStore.setState({
        loading: false,
        lyricsState: 'none',
        error: 'Track unavailable — no source could be resolved',
      });
      return;
    }
    // A blend that ended with the front deck's mix volume at 0 left the next
    // track decoding and "playing" in total silence, unfixable by the volume
    // slider. Every user-initiated load starts from the audible invariant.
    // Also the first gesture that may build the Web Audio graph (the EQ and
    // filter chain are what make a DJ transition possible).
    resumeAudio();
    restoreFrontMix();
    audio.src = `wavy-stream://s/${track.videoId}`;
    // a quality upgrade may reload the element from under this play(): the swap
    // resumes from its own loadedmetadata handler, so an abort here is not a
    // failed track — it must not reach the catch and strand the player
    if (autoplay) {
      await audio.play().catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        throw err;
      });
    } else {
      await whenMetadata(audio);
    }
    useStore.setState({ loading: false, quality: info.quality, duration: audio.duration || track.duration || 0 });

    // remember in recents + persist the session (queue restore on next boot)
    {
      const s = useStore.getState();
      const current = s.queue[s.index];
      const previous = s.recents.find((r) => r.videoId === track.videoId);
      // metadata can land before this block, so the queue may already know the
      // length even when the track that started the load did not
      const known =
        track.duration ||
        (current?.videoId === track.videoId ? current.duration : undefined) ||
        previous?.duration ||
        undefined;
      const entry = known ? { ...track, duration: known } : track;
      const queue = known
        ? s.queue.map((t) => (t.videoId === track.videoId && !t.duration ? { ...t, duration: known } : t))
        : s.queue;
      const recents = [entry, ...s.recents.filter((r) => r.videoId !== track.videoId)].slice(0, 100);
      const idx = queue.findIndex((t) => t.videoId === track.videoId);
      useStore.setState({ recents, queue });
      persistLibrary({
        recents,
        session: queue.length ? { queue, index: idx >= 0 ? idx : s.index } : null,
      });
    }

    // Autoplay, YouTube's way: the station is fetched while there is still a
    // song or two left, so Up next never runs dry between tracks
    {
      const s = useStore.getState();
      const remaining = s.queue.length - s.index - 1;
      if (remaining <= 2) void s.refillStation();
    }
  } catch (err) {
    console.error('[wavy] load failed:', err);
    // User pressing pause before src loads aborts play() — not an error worth showing
    const msg = err instanceof Error && err.name === 'AbortError' ? undefined : String(err);
    // A rejected play() leaves src set but unplayable; clear it so the next
    // press of play re-resolves instead of doing nothing.
    if (msg) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    useStore.setState({ loading: false, error: msg });
  }
}

/* ------------------------------------------------------------- persistence */

function persistLibrary(extra?: { recents?: Track[]; session?: { queue: Track[]; index: number } | null }) {
  const s = useStore.getState();
  void window.wavy.libraryPatch({
    recents: extra?.recents ?? s.recents,
    likes: s.likes,
    likedTracks: s.likedTracks,
    session: extra?.session ?? (s.queue.length ? { queue: s.queue, index: s.index } : null),
  });
}

/** Guards an open request that is superseded by a fast close. */
let pipRequest = 0;

export const useStore = create<PlayerStore>((set, get) => ({
  queue: [],
  index: -1,
  playing: false,
  loading: false,
  expanded: false,
  pipOpen: false,
  pipPinned: localStorage.getItem('wavy-pip-pinned') !== '0',
  pipLyrics: localStorage.getItem('wavy-pip-lyrics') === '1',
  time: 0,
  duration: 0,
  quality: undefined,
  qualityUpgrading: false,
  volume: initialVolume,
  shuffle: false,
  repeat: 'off',
  transitionMode: initialTransitionMode,
  crossfadeSec: initialCrossfadeSec,
  likes: (() => {
    try {
      return JSON.parse(localStorage.getItem('wavy-likes') ?? '{}') as Record<string, boolean>;
    } catch {
      return {};
    }
  })(),
  likedTracks: [],
  lyrics: [],
  lyricsState: 'idle',
  lyricsProvider: localStorage.getItem('wavy-lyrics-provider') ?? 'auto',
  lyricsApiKey: '',
  providers: [],
  recents: [],
  hydrated: false,
  auth: { authed: false, account: null },
  appVersion: '0.0.0',
  updater: { status: 'idle' },
  updaterPopupOpen: false,
  dismissUpdatePopup: () => {
    const next = get().updater.next;
    if (next) {
      try {
        localStorage.setItem('wavy-update-dismissed', next);
      } catch {
        /* private mode — the popup just reappears next launch */
      }
    }
    set({ updaterPopupOpen: false });
  },
  openUpdatePopup: () => set({ updaterPopupOpen: true }),
  homeFeed: [],
  homeState: 'idle',
  dailyDiscovery: [],
  dailyState: 'idle',
  dailyDate: '',
  dailyFromMix: false,
  moods: [],
  moodsState: 'idle',
  accountPlaylists: [],
  playlistsState: 'idle',
  feedHasMore: false,
  feedLoadingMore: false,
  feedMoreError: false,
  suggestions: [],
  suggestionsOpen: false,
  streamSource: 'auto',
  losslessBase: '',
  addons: DEFAULT_ADDONS,
  discordPresence: false,
  discordClientId: '',
  discordStatus: 'disabled',
  discordStatusDetail: '',
  discordAuth: 'signed-out',
  discordUsername: '',
  discordBuiltInSecret: false,
  discordAuthDetail: '',
  discordJoinRequest: null,
  motionSpeed: (() => {
    const v = Number(localStorage.getItem('wavy-speed') ?? '1');
    return v >= 0.5 && v <= 2 ? v : 1;
  })(),
  blurEffects: localStorage.getItem('wavy-blur') !== '0',
  view: 'home',
  prevView: 'home',
  collection: null,
  history: [],
  radioSeed: null,
  radioEmpty: false,
  autoplay: localStorage.getItem('wavy-autoplay') !== '0',
  queueSource: null,
  radioLoading: false,
  query: '',
  results: EMPTY_RESULTS,
  searching: false,
  searchHistory: readSearchHistory(),
  shortcutsOpen: false,
  error: undefined,

  playFromQueue: (i) => {
    if (roomBlocked({ kind: 'playAt', index: i })) return;
    const { queue, index } = get();
    if (i < 0 || i >= queue.length) return;
    // jumping ahead drops the hand-queued tracks it skipped over
    const out = jump(queue, index, i);
    set({ queue: out.queue, index: out.index });
    void load(queue[i]);
  },

  playNext: (track) => set((s) => ({ queue: insertNext(s.queue, s.index, track) })),

  addToQueue: (track) => set((s) => ({ queue: appendToQueue(s.queue, track) })),

  removeFromQueue: (i) =>
    set((s) => {
      if (i === s.index) return {}; // can't remove the playing track
      const queue = s.queue.filter((_, j) => j !== i);
      const index = i < s.index ? s.index - 1 : s.index;
      return { queue, index };
    }),

  reorderUpNext: (upNext) =>
    set((s) => {
      const queue = reorderUpNextInQueue(s.queue, s.index, upNext);
      // the hand-queued tracks just became the new order, so the persisted
      // session has to follow or a reload restores the old one
      queueMicrotask(() => persistLibrary({ session: { queue, index: s.index } }));
      return { queue };
    }),

  // like YouTube's Clear queue: everything ahead goes, and the station refills
  // from the playing track when the next song loads
  clearUpNext: () => set((s) => ({ queue: s.queue.slice(0, s.index + 1), radioEmpty: false })),

  /**
   * Pull the account's Liked Music and make it the local liked set. YouTube is
   * the source of truth, so a song liked on the web shows up here and one
   * unliked there goes away. A null answer means signed out or the read failed,
   * in which case the local cache is left exactly as it was.
   */
  syncLikes: async () => {
    if (!get().auth.authed) return;
    const remote = await window.wavy.accountLiked().catch(() => null);
    if (!remote) return;
    set((s) => {
      const merged = mergeLikes({ likes: s.likes, likedTracks: s.likedTracks }, remote);
      queueMicrotask(() => persistLibrary());
      return { likes: merged.likes, likedTracks: merged.likedTracks };
    });
  },

  loadAccountPlaylists: async (force = false) => {
    if (!get().auth.authed) {
      set({ accountPlaylists: [], playlistsState: 'idle' });
      return;
    }
    if (!force && get().playlistsState === 'loading') return;
    set({ playlistsState: 'loading' });
    try {
      const list = await window.wavy.accountPlaylists();
      set({ accountPlaylists: list ?? [], playlistsState: 'ready' });
    } catch {
      set({ accountPlaylists: [], playlistsState: 'error' });
    }
  },

  addToPlaylist: async (playlistId, track) => {
    if (!get().auth.authed) return false;
    const ok = await window.wavy.accountPlaylistAdd(playlistId, track.videoId).catch(() => false);
    if (!ok) set({ error: 'Could not add that song to the playlist.' });
    return ok;
  },

  importedPlaylists: [],
  importingLink: false,
  downloadJobs: {},

  importFromLink: async (url) => {
    if (!window.wavy.importAdd) throw new Error('Imports are not available in this preview.');
    set({ importingLink: true });
    try {
      const playlist = await window.wavy.importAdd(url);
      set((s) => ({
        importedPlaylists: [playlist, ...s.importedPlaylists.filter((p) => p.id !== playlist.id)]
      }));
      return playlist;
    } finally {
      set({ importingLink: false });
    }
  },

  removeImported: async (playlistId) => {
    if (!window.wavy.importRemove) return;
    const list = await window.wavy.importRemove(playlistId);
    set({ importedPlaylists: list });
  },

  downloadImported: async (playlistId, videoIds) => {
    if (!window.wavy.importDownload) return;
    await window.wavy.importDownload(playlistId, videoIds).catch(() => undefined);
  },

  cancelImportedDownload: async (playlistId) => {
    await window.wavy.importDownloadCancel?.(playlistId).catch(() => undefined);
  },

  openImportedFolder: async (playlistId) => {
    await window.wavy.importOpenFolder?.(playlistId).catch(() => undefined);
  },

  playRecents: (i) => {
    const { recents } = get();
    const track = recents[i];
    if (!track) return;
    // a recent is a one-off, not the whole history: playing it starts a station
    // from that song, the way YouTube does
    const queue = [track];
    set({ queue, index: 0, queueSource: 'Recently played', radioSeed: null, radioEmpty: false });
    persistLibrary({ session: { queue, index: 0 } });
    void load(track);
  },

  clearRecents: () => {
    set({ recents: [] });
    queueMicrotask(() => persistLibrary({ recents: [] }));
  },

  loadDailyDiscovery: async (force = false) => {
    const s = get();
    const day = localDayKey();
    const stale = s.dailyDate !== day;
    // A ready YouTube mix is the destination; only a forced refresh or a new
    // day should replace it. A local fallback is upgraded once the feed lands.
    if (!force && !stale && (s.dailyFromMix || s.dailyState === 'loading')) return;
    const feedSongs = s.homeFeed.flatMap((section) => section.items);
    const local = buildDailyFallback(s.recents, s.likedTracks, feedSongs, 14);
    if ((stale || !s.dailyDiscovery.length) && local.length) {
      set({ dailyDiscovery: local, dailyState: 'ready', dailyDate: day, dailyFromMix: false });
    } else if (stale) {
      set({ dailyDiscovery: [], dailyState: 'ready', dailyDate: day, dailyFromMix: false });
    }
    if (!s.auth.authed) return;
    const mix = findDiscoverMix(s.homeFeed);
    if (!mix) return;
    const attempt = `${day}:${mix.id}`;
    if (!force && dailyMixAttempt === attempt) return;
    dailyMixAttempt = attempt;
    const token = ++dailyToken;
    set({ dailyState: 'loading' });
    try {
      const tracks = await window.wavy.playlistPreview(mix.id, 16);
      if (token !== dailyToken) return;
      const items = tracks.map(trackToFeedItem);
      if (items.length >= 4) {
        set({ dailyDiscovery: items, dailyState: 'ready', dailyDate: day, dailyFromMix: true });
      } else {
        // A mix can open with mostly videos; keep the personal local row.
        set({ dailyState: 'ready' });
      }
    } catch (err) {
      if (token !== dailyToken) return;
      console.error('[wavy] daily discover failed:', String(err).slice(0, 120));
      set({ dailyState: 'ready' });
    }
  },

  loadMoods: async (force = false) => {
    const s = get();
    if (!s.auth.authed) {
      moodToken++;
      set({ moods: [], moodsState: 'ready' });
      return;
    }
    if (!force && (s.moodsState === 'loading' || s.moods.length)) return;
    const token = ++moodToken;
    set({ moodsState: 'loading' });
    try {
      const all = await window.wavy.moods();
      if (token !== moodToken) return;
      set({ moods: pickMoods(all), moodsState: 'ready' });
    } catch (err) {
      if (token !== moodToken) return;
      console.error('[wavy] moods failed:', String(err).slice(0, 120));
      set({ moods: [], moodsState: 'error' });
    }
  },

  setAuth: (a) => {
    // equality guard: cancelling the Google window or a profile re-enrichment
    // used to blank a perfectly good feed and refetch it anonymously
    const prev = get().auth;
    const same = prev.authed === a.authed && (prev.account?.name ?? null) === (a.account?.name ?? null);
    if (same) {
      set({ auth: a });
      return;
    }
    dailyMixAttempt = '';
    dailyToken++;
    moodToken++;
    set({
      auth: a,
      homeFeed: [],
      homeState: 'loading',
      dailyDiscovery: [],
      dailyState: 'idle',
      dailyDate: '',
      dailyFromMix: false,
      moods: [],
      moodsState: 'idle',
    });
    // feed differs between anonymous and signed-in — refetch. The library and
    // the likes both belong to the account that just signed in, so pull those
    // too or the UI would keep showing the previous user's data.
    void fetchHomeFeed();
    if (a.authed) {
      void get().syncLikes();
      void get().loadAccountPlaylists(true);
      void get().loadMoods(true);
    } else {
      set({ accountPlaylists: [], playlistsState: 'idle', moods: [], moodsState: 'ready' });
    }
  },

  refreshHome: () => {
    dailyMixAttempt = '';
    set({ error: undefined, dailyState: 'idle', dailyFromMix: false });
    void fetchHomeFeed(true);
  },

  loadMoreFeed: () => {
    const { feedHasMore, feedLoadingMore, feedMoreError } = get();
    if (!feedHasMore || feedLoadingMore) return;
    // after a failed page the sentinel waits for Try Again, not every scroll
    if (feedMoreError) return;
    set({ feedLoadingMore: true, feedMoreError: false });
    window.wavy
      .homefeedMore()
      .then((page) => {
        set((s) => ({
          homeFeed: [...s.homeFeed, ...page.shelves],
          feedHasMore: page.hasMore,
          feedLoadingMore: false,
        }));
        // the Discover Mix can sit on a later feed page; upgrade the hero then
        void get().loadDailyDiscovery();
      })
      .catch((err) => {
        console.error('[wavy] feed next page failed:', String(err).slice(0, 120));
        set({ feedLoadingMore: false, feedMoreError: true });
      });
  },

  openCollection: (item) => {
    // a song card is a station, not a page
    if (item.kind === 'song') {
      get().playFeedSong(item);
      return;
    }
    const kind = item.kind;
    const prev = get();
    const fallback = kind === 'artist' ? 'Artist' : kind === 'album' ? 'Album' : 'Playlist';
    const title = item.title || fallback;
    set({
      // Paint the page frame immediately; the track list fills when it lands.
      view: 'collection',
      prevView: prev.view,
      // The back button walks pages, not browser URLs: remember exactly where
      // this was opened from (Home, Search, or another collection page).
      history: [...prev.history, { view: prev.view, collection: prev.collection }],
      collection: {
        kind,
        id: item.id,
        title,
        subtitle: item.subtitle || fallback,
        thumb: item.thumb,
        tracks: [],
        sections: [],
        loading: true,
      },
    });
    fetchCollection(item.id);
  },

  refreshCollection: () => {
    const c = get().collection;
    if (!c) return;
    set((s) => ({
      collection: s.collection ? { ...s.collection, loading: true, error: undefined } : s.collection,
    }));
    fetchCollection(c.id, true);
  },

  goBack: () => {
    // leaving the page supersedes any in-flight load
    collectionToken++;
    const { history } = get();
    const last = history[history.length - 1];
    if (!last) {
      set({ view: 'home', collection: null, history: [] });
      return;
    }
    set({ view: last.view, collection: last.collection, history: history.slice(0, -1) });
  },

  playCollection: (shuffle = false) => {
    const c = get().collection;
    if (!c?.tracks.length) return;
    let tracks = c.tracks;
    let index = 0;
    if (shuffle) {
      tracks = [...c.tracks];
      for (let i = tracks.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
      }
      set({ shuffle: true });
    }
    // a collection replaces the queue — a fresh station can seed from it later
    set({ radioSeed: null, radioEmpty: false });
    get().play(tracks, index, c.title);
  },

  playCollectionItem: async (item, mode = 'play') => {
    const page = await loadCollectionPage(item.id).catch(() => null);
    if (!page?.tracks.length) return;
    const tracks = page.tracks;
    if (mode === 'radio') {
      get().startRadio(tracks[0]);
      return;
    }
    let ordered = tracks;
    if (mode === 'shuffle') {
      ordered = [...tracks];
      for (let i = ordered.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
      }
      set({ shuffle: true });
    }
    // Same contract as playCollection: a page replaces the queue and any
    // station that was growing behind it.
    set({ radioSeed: null, radioEmpty: false });
    get().play(ordered, 0, page.title || item.title);
  },

  /**
   * BitChord's autoplay: a station seeded on [seed] extends the queue with
   * YouTube's radio mix — catalogue (audio) cuts only, per-artist caps, and
   * the same recording never queues twice under either of its ids.
   * When a seed's mix is fully queued already, the seed rolls forward to the
   * queue's last track once, so a long session keeps getting fresh songs
   * instead of dying after the first batch (YouTube Music's rolling queue).
   */
  setAutoplay: (on) => {
    localStorage.setItem('wavy-autoplay', on ? '1' : '0');
    set({ autoplay: on, radioEmpty: false });
    if (on) {
      const { queue, index } = get();
      if (queue.length - index - 1 < AUTOPLAY_KEEP) void get().refillStation();
    }
  },

  startRadio: (seed) => {
    // Starting a station is a play command, not just a seed change: the track
    // becomes the queue and the radio grows behind it (YouTube's behaviour).
    const queue = [seed];
    set({
      queue,
      index: 0,
      queueSource: seed.author ? `${seed.author} radio` : 'Radio',
      radioSeed: seed.videoId,
      radioEmpty: false,
      error: undefined,
    });
    persistLibrary({ session: { queue, index: 0 } });
    void load(seed);
    void get().refillStation(false, true);
  },

  refillStation: async (reseeded = false, force = false) => {
    const { queue, index, radioSeed, radioLoading, radioEmpty } = get();
    const seed = radioSeed ?? queue[index]?.videoId;
    if (!seed || radioLoading || radioEmpty || (!force && !get().autoplay)) return false;
    set({ radioLoading: true, radioSeed: seed });
    try {
      const candidates = await window.wavy.radio(seed);
      const s = useStore.getState();
      const added = extendStation(
        s.queue,
        candidates.map((t) => ({ track: t, isVideo: false })),
        20,
        false,
      );
      if (!added.length) {
        // every candidate is already queued: this mix is spent. Roll the seed
        // to the queue's tail once — a new seed builds a new mix.
        const tail = s.queue[s.queue.length - 1];
        if (!reseeded && tail && tail.videoId !== seed) {
          useStore.setState({ radioLoading: false, radioSeed: tail.videoId });
          return get().refillStation(true);
        }
        useStore.setState({ radioLoading: false, radioEmpty: true });
        return false;
      }
      const nextQueue = [...s.queue, ...added];
      useStore.setState({
        radioLoading: false,
        queue: nextQueue,
        queueSource: s.queueSource ?? 'Autoplay radio',
      });
      persistLibrary({ session: { queue: nextQueue, index: s.index } });
      return true;
    } catch (err) {
      console.error('[wavy] radio failed:', String(err).slice(0, 120));
      useStore.setState({ radioLoading: false, radioEmpty: true });
      return false;
    }
  },

  playFeedSong: (item) => {
    const track: Track = {
      videoId: item.id,
      title: item.title,
      // real artist when main could split it out of the composite subtitle
      author: item.author ?? item.subtitle,
      thumb: item.thumb,
      duration: item.duration,
      album: item.album,
    };
    // A song card starts its own station, the way YouTube does: the queue
    // becomes this song and the radio autoplay brings the rest. Inserting it
    // into the old list left the previous album playing "next" instead.
    const queue = [track];
    set({ queue, index: 0, queueSource: 'Home', radioSeed: null, radioEmpty: false });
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
    if (roomSourceLock) return;
    set({ streamSource: source });
    void window.wavy.libraryPatch({ settings: { streamSource: source } });
  },

  setLosslessBase: (url) => {
    // kept verbatim while typing — trimming here would eat the "//" of a scheme
    set({ losslessBase: url });
    void window.wavy.libraryPatch({ settings: { losslessBase: url.trim() } });
  },

  setDiscordPresence: (v) => {
    set({ discordPresence: v });
    void window.wavy.libraryPatch({ settings: { discordPresence: v } });
    window.wavy.discordSet?.({ enabled: v, clientId: useStore.getState().discordClientId });
  },

  setDiscordClientId: (id, apply = false) => {
    set({ discordClientId: id });
    void window.wavy.libraryPatch({ settings: { discordClientId: id.trim() } });
    if (apply && useStore.getState().discordPresence) {
      window.wavy.discordSet?.({ enabled: true, clientId: id.trim() });
    }
  },

  signInDiscord: () => {
    set({ discordPresence: true, discordAuth: 'signing-in', discordAuthDetail: '' });
    void window.wavy.libraryPatch({ settings: { discordPresence: true } });
    window.wavy.discordSignIn?.(useStore.getState().discordClientId);
  },

  signOutDiscord: () => {
    window.wavy.discordSignOut?.();
  },

  replyDiscordJoin: (accept) => {
    const request = useStore.getState().discordJoinRequest;
    set({ discordJoinRequest: null });
    if (request) window.wavy.discordJoinReply?.(request.userId, accept);
  },

  addAddon: async (address) => {
    const probe = await window.wavy.addonProbe(address).catch(() => null);
    if (!probe?.ok || !probe.addon) return probe?.error ?? 'That add-on could not be reached.';
    const installed = probe.addon;
    const current = useStore.getState().addons;
    const next = current.some((a) => a.base === installed.base)
      ? current.map((a) =>
          a.base === installed.base
            ? {
                ...a,
                enabled: true,
                schema: installed.schema ?? a.schema,
                settings: { ...installed.settings, ...a.settings },
              }
            : a,
        )
      : [...current, installed];
    set({ addons: next });
    void window.wavy.libraryPatch({ settings: { addons: next } });
    return null;
  },

  removeAddon: (base) => {
    const next = useStore.getState().addons.filter((a) => a.base !== base);
    set({ addons: next });
    void window.wavy.libraryPatch({ settings: { addons: next } });
  },

  setAddonEnabled: (base, enabled) => {
    const next = useStore.getState().addons.map((a) => (a.base === base ? { ...a, enabled } : a));
    set({ addons: next });
    void window.wavy.libraryPatch({ settings: { addons: next } });
  },

  setAddonSetting: (base, key, value) => {
    const next = useStore
      .getState()
      .addons.map((a) => (a.base === base ? { ...a, settings: { ...a.settings, [key]: value } } : a));
    set({ addons: next });
    void window.wavy.libraryPatch({ settings: { addons: next } });
  },

  setMotionSpeed: (v) => {
    const clamped = Math.min(2, Math.max(0.5, v));
    localStorage.setItem('wavy-speed', String(clamped));
    document.documentElement.style.setProperty('--speed', String(clamped));
    set({ motionSpeed: clamped });
  },

  setBlurEffects: (v) => {
    localStorage.setItem('wavy-blur', v ? '1' : '0');
    set({ blurEffects: v });
  },
  pipIslandPosition: (() => {
    // wavy-island-pos was the brief in-app experiment; honour it once so an
    // existing choice carries over to picture-in-picture.
    const saved = localStorage.getItem('wavy-pip-island-pos') ?? localStorage.getItem('wavy-island-pos');
    return saved === 'top-left' || saved === 'top-right' || saved === 'bottom-center' || saved === 'bottom-right'
      ? saved
      : 'top-center';
  })(),
  setPipIslandPosition: (v) => {
    localStorage.setItem('wavy-pip-island-pos', v);
    set({ pipIslandPosition: v });
  },
  pipIslandMode: (() => {
    const saved = localStorage.getItem('wavy-pip-island-mode') ?? localStorage.getItem('wavy-island-mode');
    return saved === 'expanded' || saved === 'compact' ? saved : 'dynamic';
  })(),
  setPipIslandMode: (v) => {
    localStorage.setItem('wavy-pip-island-mode', v);
    set({ pipIslandMode: v });
  },

  setLyricsProvider: (p) => {
    localStorage.setItem('wavy-lyrics-provider', p);
    set({ lyricsProvider: p });
    const { queue, index } = get();
    const track = queue[index];
    if (!track) return;
    fetchLyrics(track);
  },

  setLyricsApiKey: (key) => {
    set({ lyricsApiKey: key });
    void window.wavy.libraryPatch({ settings: { lyricsApiKey: key.trim() } });
  },

  play: (queue, index, source = null) => {
    if (roomBlocked({ kind: 'play', queue, index })) return;
    set({ queue, index, queueSource: source, error: undefined, radioSeed: null, radioEmpty: false });
    persistLibrary({ session: { queue, index } });
    void load(queue[index]);
  },

  roomOpen: async (queue, index, autoplay) => {
    if (!queue.length || index < 0 || index >= queue.length) return;
    autodj.stop();
    set({
      queue,
      index,
      queueSource: 'Listen together',
      radioSeed: null,
      radioEmpty: false,
      playing: false,
      time: 0,
      error: undefined,
    });
    persistLibrary({ session: { queue, index } });
    await load(queue[index], { autoplay });
  },

  // Loads on the room's lossy source and puts the playhead back: leaving a
  // room or joining one while lossless is playing must not restart the song.
  roomReload: async () => {
    const { queue, index, time, playing } = get();
    const track = queue[index];
    if (!track) return;
    const hadSrc = Boolean(audio.src);
    const at = hadSrc && Number.isFinite(audio.currentTime) ? audio.currentTime : time;
    await load(track, { autoplay: false });
    if (at > 0) {
      try {
        audio.currentTime = at;
      } catch {
        // element refused the seek; the next snapshot corrects it
      }
    }
    if (playing) void audio.play().catch(() => undefined);
  },

  toggle: () => {
    if (roomBlocked({ kind: 'toggle' })) return;
    // A restored session (or a previous failed load) leaves the queue populated
    // but the element with no src — pressing play then did nothing at all.
    if (!audio.src) {
      const { queue, index } = get();
      const track = queue[index];
      if (track) {
        void load(track);
        return;
      }
    }
    if (audio.paused) void audio.play().catch(() => undefined);
    else {
      // stop() first so the pause events are treated as the user's, not the mix's
      autodj.pause();
      audio.pause();
    }
  },

  next: () => {
    if (roomBlocked({ kind: 'next' })) return;
    autodj.cancel();
    const { queue, index, repeat } = get();
    if (repeat === 'one') {
      if (!audio.src && queue[index]) {
        void load(queue[index]);
        return;
      }
      audio.currentTime = 0;
      void audio.play().catch(() => undefined);
      return;
    }
    if (index + 1 < queue.length) {
      set({ index: index + 1 });
      void load(queue[index + 1]);
    } else if (repeat === 'all' && queue.length) {
      set({ index: 0 });
      void load(queue[0]);
    } else {
      // the end of the list is a station hand-off, not a stop
      const current = queue[index];
      if (!current) {
        audio.pause();
        return;
      }
      void get()
        .refillStation()
        .then((ok) => {
          const now = get();
          if (ok && now.index + 1 < now.queue.length) {
            set({ index: now.index + 1 });
            void load(now.queue[now.index + 1]);
          } else {
            audio.pause();
          }
        });
    }
  },

  prev: () => {
    if (roomBlocked({ kind: 'prev' })) return;
    autodj.cancel();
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
    if (roomBlocked({ kind: 'seek', time: t })) return;
    autodj.cancel();
    audio.currentTime = t;
    set({ time: t });
  },

  setVolume: (v) => {
    const clamped = Math.min(1, Math.max(0, v));
    // element volume before the graph exists (follows device changes natively);
    // master gain after (the elements are pinned at 1)
    setUserVolume(clamped);
    localStorage.setItem('wavy-volume', String(clamped));
    set({ volume: clamped });
  },

  setTransitionMode: (mode) => {
    if (roomSourceLock) return;
    localStorage.setItem('wavy-transition', mode);
    set({ transitionMode: mode });
    autodj.configure(mode, get().crossfadeSec);
  },

  setCrossfadeSec: (sec) => {
    const clamped = Math.min(20, Math.max(0, Math.round(sec)));
    localStorage.setItem('wavy-crossfade', String(clamped));
    set({ crossfadeSec: clamped });
    autodj.configure(get().transitionMode, clamped);
  },

  setExpanded: (v) => set({ expanded: v }),

  setPipOpen: (v) => {
    const api = window.wavy;
    if (typeof api.pipOpen !== 'function') return;
    if (!v) {
      pipRequest += 1;
      set({ pipOpen: false });
      api.pipClose();
      return;
    }
    if (get().pipOpen) return;
    const request = (pipRequest += 1);
    set({ pipOpen: true });
    void api
      .pipOpen({ pinned: get().pipPinned, position: get().pipIslandPosition })
      .then((opened) => {
        if (request !== pipRequest) return;
        if (!opened) set({ pipOpen: false });
      })
      .catch(() => {
        if (request === pipRequest) set({ pipOpen: false });
      });
  },

  setPipPinned: (v) => {
    localStorage.setItem('wavy-pip-pinned', v ? '1' : '0');
    set({ pipPinned: v });
    if (typeof window.wavy.pipSetPinned === 'function') window.wavy.pipSetPinned(v);
  },

  // The card's pin button already moved the native window; only mirror it here.
  syncPipPinned: (v) => {
    localStorage.setItem('wavy-pip-pinned', v ? '1' : '0');
    set({ pipPinned: v });
  },

  setPipLyrics: (v) => {
    localStorage.setItem('wavy-pip-lyrics', v ? '1' : '0');
    set({ pipLyrics: v });
  },
  setView: (v) => {
    // a sidebar jump is a fresh root — the old collection path no longer applies
    if (v !== 'collection') collectionToken++;
    set((s) => ({ view: v, prevView: s.view, history: v === 'collection' ? s.history : [] }));
  },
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

  cycleRepeat: () => set((s) => ({ repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off' })),

  toggleLike: () => {
    const track = get().queue[get().index];
    if (track) get().toggleLikeTrack(track);
  },

  toggleLikeTrack: (track) => {
    const wasLiked = !!get().likes[track.videoId];
    const nextLiked = !wasLiked;
    // optimistic first: the heart must never lag behind the click, and liking
    // is a network write now, so waiting for YouTube would feel broken
    set((s) => {
      const likes = { ...s.likes, [track.videoId]: nextLiked };
      const likedTracks = wasLiked
        ? s.likedTracks.filter((t) => t.videoId !== track.videoId)
        : [track, ...s.likedTracks.filter((t) => t.videoId !== track.videoId)];
      queueMicrotask(() => persistLibrary());
      return { likes, likedTracks };
    });
    // the write did not land — put the UI back rather than showing a like the
    // account does not have. If the user already toggled again, leave the newer
    // state alone; only this request's optimistic value is ours to undo.
    const rollback = (message: string) => {
      set((s) => {
        if (!!s.likes[track.videoId] !== nextLiked) return s;
        const likes = { ...s.likes, [track.videoId]: wasLiked };
        const likedTracks = wasLiked
          ? [track, ...s.likedTracks.filter((t) => t.videoId !== track.videoId)]
          : s.likedTracks.filter((t) => t.videoId !== track.videoId);
        queueMicrotask(() => persistLibrary());
        return { likes, likedTracks, error: message };
      });
    };
    // signed out: the local write above is the whole story
    if (!get().auth.authed) return;
    void window.wavy
      .accountLike(track.videoId, nextLiked)
      .then((ok) => {
        if (!ok) rollback('Could not save that like to your account. Try again.');
      })
      .catch(() => {
        rollback('Could not reach YouTube to save that like. Check your connection and try again.');
      });
  },

  rememberSearch: (q) => {
    const term = q.trim();
    if (!term) return;
    set((s) => {
      const history = [term, ...s.searchHistory.filter((x) => x.toLowerCase() !== term.toLowerCase())].slice(0, 8);
      persistSearchHistory(history);
      return { searchHistory: history };
    });
  },

  clearSearchHistory: () => {
    persistSearchHistory([]);
    set({ searchHistory: [] });
  },

  setShortcutsOpen: (v) => set({ shortcutsOpen: v }),

  doSearch: async (q) => {
    const term = q.trim();
    if (!term) return;
    get().rememberSearch(term);
    // searching is always a view change — a fallback search triggered from a
    // card click used to run with the results rendered on a hidden page
    set({ searching: true, error: undefined, view: 'search', history: [] });
    try {
      const results = await window.wavy.search(term);
      set({ results, searching: false });
    } catch (err) {
      set({ searching: false, error: String(err) });
    }
  },
}));

// hydrate once at boot: restore likes, recents, and the last queue (paused).
// A preload failure must degrade to an empty library, never a blank window.
void (async () => {
  let lib: Awaited<ReturnType<typeof window.wavy.libraryGet>>;
  try {
    lib = await window.wavy.libraryGet();
  } catch (err) {
    console.error('[wavy] library unavailable:', String(err).slice(0, 120));
    useStore.setState({ hydrated: true });
    return;
  }
  try {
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
    const recents = lib.recents ?? [];
    // an older library only had id → boolean; its liked songs can be rebuilt
    // from the recents it kept alongside those ids
    const likedTracks = Array.isArray(lib.likedTracks) ? lib.likedTracks : recents.filter((t) => migrated[t.videoId]);
    const state: Partial<PlayerStore> = {
      likes: migrated,
      recents,
      likedTracks,
      importedPlaylists: Array.isArray(lib.importedPlaylists) ? lib.importedPlaylists : [],
      hydrated: true,
    };
    if (lib.settings?.streamSource) state.streamSource = lib.settings.streamSource;
    if (lib.settings?.losslessBase) state.losslessBase = lib.settings.losslessBase;
    if (Array.isArray(lib.settings?.addons)) state.addons = lib.settings.addons;
    if (lib.settings?.lyricsApiKey) state.lyricsApiKey = lib.settings.lyricsApiKey;
    if (lib.settings?.discordPresence != null) state.discordPresence = lib.settings.discordPresence === true;
    if (lib.settings?.discordClientId) state.discordClientId = lib.settings.discordClientId;
    if (lib.session?.queue?.length) {
      state.queue = lib.session.queue;
      state.index = Math.min(lib.session.index ?? 0, lib.session.queue.length - 1);
    }
    useStore.setState(state);
    // A restored session is paused at 0:00, so nothing had asked for lyrics yet
    // and the card sat on "Looking for lyrics…" until someone pressed play.
    {
      const s = useStore.getState();
      const restored = s.queue[s.index];
      if (restored) fetchLyrics(restored);
    }
    // restore the motion speed multiplier to the CSS layer too
    document.documentElement.style.setProperty('--speed', String(useStore.getState().motionSpeed));
    if (localStorage.getItem('wavy-likes')) localStorage.removeItem('wavy-likes');
    // restored rows may predate the artist fix — repair their bylines in the
    // background so the player and Recent stop showing an empty line
    backfillAuthors();
  } catch (err) {
    console.error('[wavy] library hydrate failed:', err);
    useStore.setState({ hydrated: true });
  }

  // the feed is account-scoped — resolve the session BEFORE the first fetch,
  // or a signed-in user gets the anonymous feed until they re-authenticate
  try {
    const a = await window.wavy.authStatus();
    useStore.setState({ auth: a });
    // reconcile the local like cache with the account once per launch, and
    // warm the playlists so the Library tab has them ready
    if (a.authed) {
      void useStore.getState().syncLikes();
      void useStore.getState().loadAccountPlaylists();
    }
  } catch {
    /* anonymous is a fine fallback */
  }

  // main emits this after sign-in / enrichment; without a listener the
  // profile only appeared after a restart. setAuth's own guard decides
  // whether the account-scoped feed needs a refetch.
  window.wavy.onAuthChanged((info) => {
    useStore.getState().setAuth(info);
  });

  // app version for the sidebar's version note
  window.wavy
    .appVersion?.()
    .then((v) => useStore.setState({ appVersion: v }))
    .catch(() => {});

  // GitHub-release auto-update: check → available → downloading → ready.
  // autoDownload is on in main, so 'available' is transient — the download
  // starts immediately and the sidebar just reports it.
  window.wavy.onUpdater?.((info) => {
    // "up to date" (or a check that found nothing) parks the surface back at
    // idle — otherwise the last status would stick for the rest of the session
    if (info.type === 'idle') {
      useStore.setState({ updater: { status: 'idle' }, updaterPopupOpen: false });
      return;
    }
    const status =
      info.type === 'checking'
        ? 'checking'
        : info.type === 'available'
          ? 'downloading'
          : info.type === 'downloading'
            ? 'downloading'
            : info.type === 'ready'
              ? 'ready'
              : 'error';
    // merge onto the previous updater state: download-progress ticks must
    // not wipe the release notes/asset the available events already carried
    const prev = useStore.getState().updater;
    const sameVersion = info.type === 'ready' || info.type === 'available' ? prev.next === info.next : true;
    const carried = sameVersion ? prev : undefined;
    const patch: PlayerStore['updater'] =
      info.type === 'downloading'
        ? { ...carried, status, percent: info.percent, mbps: info.mbps }
        : info.type === 'ready' || info.type === 'available'
          ? {
              ...carried,
              status,
              next: info.next,
              notes: info.release?.notes ?? carried?.notes,
              releaseUrl: info.release?.releaseUrl ?? carried?.releaseUrl,
              releaseDate: info.release?.releaseDate ?? carried?.releaseDate,
              assetName: info.release?.assetName ?? carried?.assetName,
              assetSize: info.release?.assetSize ?? carried?.assetSize,
              assetUrl: info.release?.assetUrl ?? carried?.assetUrl
            }
          : info.type === 'error'
            ? { ...carried, status, message: info.message }
            : { ...carried, status };
    useStore.setState({ updater: patch });
    // the popup's one and only trigger: the download is complete and the
    // update is sitting here ready to install — unless the user already
    // said "later" for this exact version
    if (info.type === 'ready') {
      let dismissed: string | null = null;
      try {
        dismissed = localStorage.getItem('wavy-update-dismissed');
      } catch {
        /* ignore */
      }
      useStore.setState({ updaterPopupOpen: dismissed !== info.next });
    }
  });

  void fetchHomeFeed();
})();

/**
 * The "Upgrading" blink on the quality chip must never outlive the search that
 * started it — a slow or dead source cannot leave the chip lying.
 */
let upgradeWatch: ReturnType<typeof setTimeout> | undefined;

function armUpgradeWatch(upgrading: boolean): void {
  if (upgradeWatch) clearTimeout(upgradeWatch);
  upgradeWatch = undefined;
  if (!upgrading) return;
  upgradeWatch = setTimeout(() => {
    upgradeWatch = undefined;
    if (useStore.getState().qualityUpgrading) useStore.setState({ qualityUpgrading: false });
  }, 12000);
}

function settleUpgrade(): void {
  if (upgradeWatch) clearTimeout(upgradeWatch);
  upgradeWatch = undefined;
  if (useStore.getState().qualityUpgrading) useStore.setState({ qualityUpgrading: false });
}

/** The track whose upgraded stream is currently opening on the idle deck. */
let swapInFlight: string | null = null;

/**
 * Hand the running track over to the stream the main process just cached, on
 * the idle deck.
 *
 * Reloading the front element would only ever work if the new file answers
 * metadata and a seek. When it does not — a lossless host that hangs, a CDN that
 * refuses the range — the element sits at readyState 0 while the quality chip
 * claims the upgrade worked, and the music is simply gone with no error to
 * explain it. So the upgraded stream is opened on the other deck at the same
 * position, and only takes over once it can actually play. Until then the old
 * stream keeps running, and if the new one never arrives nothing is lost.
 */
/**
 * Returns true when a deck swap actually started. `onSettled` hears the
 * verdict: true only when the cut landed and the new stream is the one
 * playing — the quality chip must not claim a swap that was abandoned.
 */
function swapSource(videoId: string, onSettled?: (ok: boolean) => void): boolean {
  const state = useStore.getState();
  if (state.queue[state.index]?.videoId !== videoId) return false;
  const el = audio;
  // load() has not pointed the element at this track yet: the assignment below
  // it will read the upgraded cache entry, so taking the element over now would
  // only abort its pending play() and leave the track stopped
  if (!el.currentSrc.includes(videoId)) return false;
  // a blend owns both decks — don't rip the incoming deck out from under it
  if (autodjRef?.mixing || autodjRef?.holdOn) return false;
  if (swapInFlight) return false;

  const incoming = backDeck().el;
  // loading counts as intent: a swap that lands between load()'s src assignment
  // and its play() would otherwise read paused=true and never resume
  const playing = !el.paused || state.playing || state.loading;
  let settled = false;

  function cleanup(): void {
    swapInFlight = null;
    incoming.removeEventListener('canplay', ready);
    incoming.removeEventListener('error', abandon);
    incoming.removeEventListener('seeked', cut);
    clearTimeout(watchdog);
  }

  function abandon(): void {
    if (settled) return;
    settled = true;
    cleanup();
    onSettled?.(false);
    console.warn(`[wavy] upgrade swap did not start — keeping the current stream (${videoId})`);
    incoming.pause();
    incoming.removeAttribute('src');
    incoming.load();
  }

  /** Flip at the outgoing deck's live position, so the cut never repeats audio. */
  function cut(): void {
    if (settled) return;
    settled = true;
    cleanup();
    const s = useStore.getState();
    // the user moved on, or a blend started while the file was opening
    if (s.queue[s.index]?.videoId !== videoId || autodjRef?.mixing) {
      onSettled?.(false);
      incoming.pause();
      return;
    }
    const at = el.currentTime;
    try {
      incoming.currentTime = at;
    } catch {
      /* it clamps itself on the first range it already has */
    }
    incoming.playbackRate = 1;
    // become the front deck, then stop the old one: isFront() must be false for
    // the outgoing element before it pauses, or its pause event reads as the
    // listener stopping the track
    flipFront();
    restoreFrontMix();
    el.pause();
    if (playing) void incoming.play().catch(() => {});
    useStore.setState({ time: at, duration: incoming.duration || s.duration });
    onSettled?.(true);
  }

  function seekAndCut(): void {
    incoming.addEventListener('seeked', cut, { once: true });
    // a seek into a byte range that is already buffered is instant; if the
    // element decides to re-fetch, cut anyway rather than hold the old deck
    setTimeout(cut, 900);
    try {
      incoming.currentTime = el.currentTime;
    } catch {
      /* nothing buffered to seek in */
    }
  }

  function ready(): void {
    if (settled) return;
    incoming.removeEventListener('canplay', ready);
    seekAndCut();
  }

  swapInFlight = videoId;
  const watchdog = setTimeout(abandon, 8000);
  incoming.addEventListener('canplay', ready, { once: true });
  incoming.addEventListener('error', abandon, { once: true });
  // a distinct URL, or Chromium serves the bytes it already has for the id
  incoming.src = `wavy-stream://s/${videoId}?u=${Date.now()}`;
  incoming.load();
  return true;
}

/**
 * Reload the front deck in place at the current position. Used when an
 * upgrade lands but no deck swap can run (a blend owns both decks, or a
 * swap is already in flight): the cache-busting URL makes the protocol
 * handler serve the upgraded stream, so label and audio move together.
 */
function reloadFrontAtPosition(videoId: string, resume = false): void {
  const el = audio;
  const at = el.currentTime;
  const wasPlaying = resume || !el.paused;
  const onCan = (): void => {
    el.removeEventListener('canplay', onCan);
    if (useStore.getState().queue[useStore.getState().index]?.videoId !== videoId) return;
    try {
      if (Number.isFinite(el.duration) && at < el.duration && Math.abs(el.currentTime - at) > 0.5)
        el.currentTime = at;
    } catch {
      /* nothing buffered to seek in yet */
    }
    if (wasPlaying) void el.play().catch(() => undefined);
  };
  el.addEventListener('canplay', onCan);
  el.src = `wavy-stream://s/${videoId}?u=${Date.now()}`;
  el.load();
}

// Discord Rich Presence: report playback to main (which forwards to the
// user's own Discord desktop). Identity changes send immediately; a seek
// (>=10s jump vs what was last sent) or 30s of silence re-sends so the
// profile progress bar stays honest without spamming the IPC socket.
window.wavy.onDiscordStatus?.((st) => {
  useStore.setState({ discordStatus: st.status, discordStatusDetail: st.detail ?? '' });
});
void window
  .wavy.discordStatusGet?.()
  .then((st) => {
    if (st) useStore.setState({ discordStatus: st.status, discordStatusDetail: st.detail ?? '' });
  })
  .catch(() => {});
void window
  .wavy.discordAuthGet?.()
  .then((st) => {
    if (st) {
      useStore.setState({
        discordAuth: st.auth,
        discordUsername: st.username ?? '',
        discordBuiltInSecret: st.builtInSecret === true,
        discordAuthDetail: st.detail ?? ''
      });
    }
  })
  .catch(() => {});
window.wavy.onDiscordAuth?.((st) => {
  useStore.setState({
    discordAuth: st.auth,
    discordUsername: st.username ?? '',
    discordBuiltInSecret: st.builtInSecret === true,
    discordAuthDetail: st.detail ?? ''
  });
});
window.wavy.onDiscordJoinRequest?.((request) => {
  useStore.setState({ discordJoinRequest: request });
});
{
  let presenceKey = '';
  let presenceSentAt = 0;
  let presencePos = -1;
  useStore.subscribe((s) => {
    const track = s.queue[s.index];
    if (!s.discordPresence || !track) {
      if (presenceKey) {
        presenceKey = '';
        window.wavy.presence?.(null);
      }
      return;
    }
    const duration = s.duration > 0 ? s.duration : track.duration ?? 0;
    const position = Math.max(0, s.time || 0);
    const identity = `${track.videoId}|${s.playing ? 1 : 0}|${Math.round(duration)}|${roomPresence.live ? roomPresence.code : ''}|${roomPresence.live ? roomPresence.members : 0}`;
    const now = Date.now();
    const jumped = Math.abs(position - presencePos) >= 10;
    const stale = now - presenceSentAt >= 30_000;
    if (identity === presenceKey && !jumped && !stale) return;
    presenceKey = identity;
    presenceSentAt = now;
    presencePos = position;
    window.wavy.presence?.({
      videoId: track.videoId,
      title: track.title ?? '',
      artist: track.author ?? '',
      album: track.album,
      artwork: track.thumb ?? null,
      playing: s.playing,
      position,
      duration,
      roomCode: roomPresence.live ? roomPresence.code : undefined,
      roomMembers: roomPresence.live ? roomPresence.members : undefined
    });
  });
}

// Offline downloads for imported playlists report in from main; keep the
// stored playlist (and the running job's progress) in step with disk.
window.wavy.onImportProgress?.((info) => {
  useStore.setState((s) => {
    const downloadJobs = { ...s.downloadJobs, [info.playlistId]: info };
    let importedPlaylists = s.importedPlaylists;
    if (info.playlist) {
      importedPlaylists = s.importedPlaylists.map((p) => (p.id === info.playlist!.id ? info.playlist! : p));
    } else if (info.state === 'done' && info.videoId && info.downloads) {
      const downloads = info.downloads;
      importedPlaylists = s.importedPlaylists.map((p) =>
        p.id === info.playlistId ? { ...p, downloads } : p
      );
    }
    return { downloadJobs, importedPlaylists };
  });
});

/**
 * A reroute ends the dead request with an error, which errors the front deck
 * that asked for it. Element errors inside this window belong to the reroute,
 * not to the user — they must not read as "Playback failed".
 */
let rerouteArmedUntil = 0;
const REROUTE_GRACE_MS = 10_000;

/**
 * The front deck errored on a dead source and the swap could not run: reopen the
 * replacement at the same offset. An element that never errored just restarts.
 */
function recoverFrontAfterReroute(videoId: string): void {
  if (audio.error) reloadFrontAtPosition(videoId, true);
  else audio.currentTime = 0;
}

// The main process may reroute a dead source mid-play — keep the quality chip
// honest, and restart the track when the source changed: a byte offset from a
// different file is garbage (or instantly "ends").
window.wavy.onQuality?.(({ videoId, quality, rerouted, upgraded, upgrading }) => {
  const s = useStore.getState();
  if (s.queue[s.index]?.videoId !== videoId) return;

  // playing off YouTube while Monochrome/JioSaavn is searched
  if (upgrading) {
    useStore.setState({ qualityUpgrading: true });
    armUpgradeWatch(true);
    return;
  }
  if (upgraded === false) {
    settleUpgrade();
    return;
  }

  const patch: Partial<PlayerStore> = {};
  // The chip must describe the audio that is actually playing. A deck swap
  // is only a promise until the incoming deck can play: committing the
  // upgraded label up front left "FLAC · lossless" showing over the
  // JioSaavn/YouTube stream whenever the swap was abandoned. Quality now
  // commits when the cut lands — and only then.
  const commitOnSettle = (wasReroute: boolean) => (ok: boolean): void => {
    settleUpgrade();
    const now = useStore.getState();
    if (now.queue[now.index]?.videoId !== videoId) return;
    if (ok) {
      if (quality) useStore.setState({ quality });
      return;
    }
    if (wasReroute && audio.src) {
      // the replacement never opened: reopen it on the front deck at the same
      // position, so the new source is requested through the protocol handler
      recoverFrontAfterReroute(videoId);
      if (quality) useStore.setState({ quality });
    }
  };

  if (rerouted && audio.src) {
    rerouteArmedUntil = Date.now() + REROUTE_GRACE_MS;
    // Deck-swap to the replacement source AT THE SAME POSITION — resetting
    // to 0:00 here was the audible loop: every reroute restarted the song,
    // and a flaky source chain rerouted again a few seconds later.
    // The 0:00 fallback remains only when a swap can't run (mid-blend or a
    // swap already in flight), where restarting beats playing garbage from
    // a byte offset that belongs to a different file.
    const frontErrored = !!audio.error;
    if (!swapSource(videoId, commitOnSettle(true))) {
      recoverFrontAfterReroute(videoId);
      if (!frontErrored) patch.time = 0;
      if (quality) patch.quality = quality;
    }
  } else if (upgraded) {
    if (audio.src && swapSource(videoId, commitOnSettle(false))) {
      // quality commits only if the cut lands (see commitOnSettle)
    } else {
      if (quality) patch.quality = quality;
      settleUpgrade();
      // The front deck is pointed at this track already (so load()'s own
      // assignment is not about to pick the upgraded cache up) but no swap
      // can run — reload in place so the label and the audio stay together.
      // When the deck is not pointed at the track yet, load()'s pending
      // assignment reads the upgraded cache itself.
      if (audio.src && audio.currentSrc.includes(videoId)) reloadFrontAtPosition(videoId);
    }
  } else if (quality) {
    patch.quality = quality;
  }
  useStore.setState(patch);
});

// Wire global audio events — bound to BOTH elements, but only the front deck's
// events drive the store. During an automix blend the outgoing deck's pause
// events are the mix's doing, not the user's.
let autodjRef: { holdOn: boolean; mixing: boolean } | null = null;
for (const el of [decks[0].el, decks[1].el]) {
  el.addEventListener('ended', () => {
    if (!isFront(el)) return;
    if (autodjRef?.mixing || autodjRef?.holdOn) return;
    useStore.getState().next();
  });
  el.addEventListener('timeupdate', () => {
    if (!isFront(el)) return;
    useStore.setState({ time: el.currentTime, duration: el.duration || 0 });
  });
  el.addEventListener('loadedmetadata', () => {
    if (!isFront(el)) return;
    const s = useStore.getState();
    const current = s.queue[s.index];
    if (current) rememberDuration(current.videoId, el.duration);
  });
  el.addEventListener('play', () => {
    if (!isFront(el)) return;
    useStore.setState({ playing: true });
    autodj.start();
  });
  el.addEventListener('pause', () => {
    if (!isFront(el)) return;
    if (autodjRef?.mixing || autodjRef?.holdOn) return;
    useStore.setState({ playing: false });
    autodj.stop();
  });
  el.addEventListener('error', () => {
    if (!isFront(el)) return;
    // the reroute notice can land a beat after the error it causes; wait for it
    setTimeout(() => {
      if (!isFront(el) || Date.now() < rerouteArmedUntil) return;
      useStore.setState({ playing: false, loading: false, error: 'Playback failed — try again' });
    }, 400);
  });
}

// -------------------------------------------------------------- AutoMix loop

const autodj = new AutoDJ({
  current: () => {
    const s = useStore.getState();
    const t = s.queue[s.index];
    return t ? { videoId: t.videoId, title: t.title, author: t.author } : null;
  },
  next: () => {
    const s = useStore.getState();
    if (s.repeat === 'one') return null;
    const t = s.queue[s.index + 1];
    return t ? { videoId: t.videoId, title: t.title, author: t.author } : null;
  },
  loadBack: (videoId) => {
    const el = backDeck().el;
    el.src = `wavy-stream://s/${videoId}`;
    el.load();
    return new Promise((resolve) => {
      const ok = () => resolve(true);
      const fail = () => resolve(false);
      el.addEventListener('loadedmetadata', ok, { once: true });
      el.addEventListener('error', fail, { once: true });
      setTimeout(() => resolve(false), 15000);
    });
  },
  handoff: () => {
    const s = useStore.getState();
    const incoming = s.queue[s.index + 1];
    if (!incoming) return;
    flipFront();
    useStore.setState({
      index: s.index + 1,
      time: audio.currentTime,
      duration: audio.duration || incoming.duration || 0,
    });
    if (!incoming.duration) rememberDuration(incoming.videoId, audio.duration);
    // the blend advances the track without a resolve — the previous song's
    // lyrics must go with it
    fetchLyrics(incoming);
  },
  finished: () => {},
  forceNext: () => useStore.getState().next(),
});
autodjRef = autodj;
autodj.configure(initialTransitionMode, initialCrossfadeSec);
