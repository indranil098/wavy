import type { Track, StreamInfo, LyricLine } from './types';
import type { ImportedPlaylist, ImportProgress } from './imported';
import type { FeedItem, MoodItem } from './feed';
import type { AuthAccount } from './account';
import type { UpdaterEvent } from '../main/updater';
import type { PipAction, PipHello, PipOpenOptions, PipSize, PipSnapshot } from './pip';
import type { AddonProbe, AddonRef } from './addons';
import type { AtmosStatus } from './atmos';
import type {
  DiscordAuthStatus,
  DiscordConfig,
  DiscordJoinRequest,
  DiscordStatus,
  PresenceSnapshot
} from './presence';

interface SearchItemShape {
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

interface FeedSectionShape {
  title: string;
  items: Array<{
    id: string;
    kind: 'song' | 'album' | 'playlist' | 'artist';
    shape?: 'circle' | 'square';
    title: string;
    subtitle: string;
    thumb?: string;
    author?: string;
    artistId?: string;
    duration?: number;
    album?: string;
    albumId?: string;
  }>;
}

interface CollectionPageShape {
  id: string;
  kind: 'album' | 'playlist' | 'artist';
  title: string;
  subtitle?: string;
  description?: string;
  thumb?: string;
  banner?: string;
  audience?: string;
  tracks: Track[];
  sections: FeedSectionShape[];
}

declare global {
  interface Window {
    wavy: {
      search(query: string): Promise<{
        top: SearchItemShape[];
        songs: SearchItemShape[];
        albums: SearchItemShape[];
        artists: SearchItemShape[];
        playlists: SearchItemShape[];
      }>;
      radio(videoId: string): Promise<Track[]>;
      opusBytes(videoId: string): Promise<ArrayBuffer | null>;
      analyze(input: { videoId: string; pcm: Float32Array; sampleRate: number; durationSec?: number }): Promise<{
        videoId: string;
        durationSec: number;
        bpm: number | null;
        beatSec: number | null;
        firstBeatSec: number | null;
        gridConfidence: number;
        camelot: number | null;
        keyName: string | null;
        keyConfidence: number;
        energy: number;
        energyCurve: number[];
        introEndSec: number | null;
        outroStartSec: number | null;
      } | null>;
      getAnalysis(videoId: string): Promise<{
        videoId: string;
        durationSec: number;
        bpm: number | null;
        beatSec: number | null;
        firstBeatSec: number | null;
        gridConfidence: number;
        camelot: number | null;
        keyName: string | null;
        keyConfidence: number;
        energy: number;
        energyCurve: number[];
        introEndSec: number | null;
        outroStartSec: number | null;
      } | null>;
      resolve(input: {
        videoId: string;
        source?: string;
        title?: string;
        author?: string;
        album?: string;
        duration?: number;
      }): Promise<StreamInfo | null>;
      lyrics(input: {
        videoId: string;
        title: string;
        author: string;
        album?: string;
        duration?: number;
        provider?: string;
        apiKey?: string;
      }): Promise<LyricLine[] | null>;
      trackDurations(videoIds: string[]): Promise<Record<string, number>>;
      trackMeta(videoIds: string[]): Promise<Record<string, { title?: string; author?: string; album?: string; duration?: number }>>;
      providers(): Promise<Array<{ id: string; name: string; wordLevel: boolean; note?: string }>>;
      authStatus(): Promise<{ authed: boolean; account: AuthAccount | null }>;
      authConnect(): Promise<{ authed: boolean; account: AuthAccount | null }>;
      authDisconnect(): Promise<{ authed: boolean; account: AuthAccount | null }>;
      onAuthChanged(cb: (info: { authed: boolean; account: AuthAccount | null }) => void): void;
      homefeed(): Promise<Array<{ title: string; items: Array<{ id: string; kind: 'song' | 'album' | 'playlist' | 'artist'; shape?: 'circle' | 'square'; title: string; subtitle: string; thumb?: string; author?: string; artistId?: string; duration?: number; album?: string; albumId?: string }> }>>;
      homefeedMore(): Promise<{ shelves: Array<{ title: string; items: Array<{ id: string; kind: 'song' | 'album' | 'playlist' | 'artist'; shape?: 'circle' | 'square'; title: string; subtitle: string; thumb?: string; author?: string; artistId?: string; duration?: number; album?: string; albumId?: string }> }>; hasMore: boolean }>;
      homefeedRefresh(): Promise<Array<{ title: string; items: Array<{ id: string; kind: 'song' | 'album' | 'playlist' | 'artist'; shape?: 'circle' | 'square'; title: string; subtitle: string; thumb?: string; author?: string; artistId?: string; duration?: number; album?: string; albumId?: string }> }>>;
      playlist(id: string): Promise<Track[]>;
      /** first page only — used by the Daily Discovery hero */
      playlistPreview(id: string, limit?: number): Promise<Track[]>;
      /** mood/genre buttons from the signed-in user's Explore page */
      moods(): Promise<MoodItem[]>;
      /** first playlist inside a mood category */
      moodPlaylist(browseId: string, params: string): Promise<FeedItem | null>;
      collection(id: string): Promise<CollectionPageShape>;
      /** playlists saved in the signed-in YouTube Music library; [] when signed out */
      accountPlaylists(): Promise<Array<{ id: string; kind: 'song' | 'album' | 'playlist' | 'artist'; title: string; subtitle: string; thumb?: string }>>;
      /** the account's Liked Music; null when signed out or the read failed */
      accountLiked(): Promise<Track[] | null>;
      /** write a like to the account; resolves false when it could not be written */
      accountLike(videoId: string, liked: boolean): Promise<boolean>;
      accountPlaylistAdd(playlistId: string, videoId: string): Promise<boolean>;
      suggestions(q: string): Promise<string[]>;
      libraryGet(): Promise<{
        recents: Track[];
        likes: Record<string, boolean>;
        likedTracks: Track[];
        importedPlaylists?: ImportedPlaylist[];
        session: { queue: Track[]; index: number } | null;
        settings?: {
          streamSource?: string;
          losslessBase?: string;
          addons?: AddonRef[];
          lyricsApiKey?: string;
          discordPresence?: boolean;
          discordClientId?: string;
        };
      }>; 
      libraryPatch(patch: {
        recents?: Track[];
        likes?: Record<string, boolean>;
        likedTracks?: Track[];
        importedPlaylists?: ImportedPlaylist[];
        session?: { queue: Track[]; index: number } | null;
        settings?: {
          streamSource?: string;
          losslessBase?: string;
          addons?: AddonRef[];
          lyricsApiKey?: string;
          discordPresence?: boolean;
          discordClientId?: string;
        };
      }): Promise<unknown>;
      /** vet a pasted manifest; resolves with an error sentence when it cannot be installed */
      addonProbe(address: string): Promise<AddonProbe>;
      /** Library → Import Your Music: resolve a pasted link into a stored playlist */
      importAdd(url: string): Promise<ImportedPlaylist>;
      importDownload(playlistId: string, videoIds?: string[]): Promise<{ started: boolean; pending: number }>;
      importDownloadCancel(playlistId: string): Promise<boolean>;
      importRemove(playlistId: string): Promise<ImportedPlaylist[]>;
      importOpenFolder(playlistId: string): Promise<string>;
      onImportProgress(cb: (info: ImportProgress) => void): () => void;
  atmosStatus(): Promise<AtmosStatus>;
      imgdata(url: string): Promise<string>;
      onQuality(
        cb: (info: {
          videoId: string;
          quality?: StreamInfo['quality'];
          rerouted?: boolean;
          /** a better source was found and swapped in under the running track */
          upgraded?: boolean;
          /** the background search for a better source started / gave up */
          upgrading?: 'addon' | 'monochrome' | 'jiosaavn';
        }) => void
      ): void;
      /** Discord Rich Presence (local IPC to the user's Discord desktop) */
      presence(snapshot: PresenceSnapshot | null): void;
      discordSet(cfg: DiscordConfig): void;
      discordStatusGet(): Promise<DiscordStatus>;
      onDiscordStatus(cb: (status: DiscordStatus) => void): () => void;
      discordSignIn(clientId?: string): void;
      discordSignOut(): void;
      discordAuthGet(): Promise<DiscordAuthStatus>;
      onDiscordAuth(cb: (status: DiscordAuthStatus) => void): () => void;
      onDiscordJoinRequest(cb: (request: DiscordJoinRequest) => void): () => void;
      onDiscordJoin(cb: (join: { secret: string }) => void): () => void;
      discordJoinReply(userId: string, accept: boolean): void;
      appVersion(): Promise<string>;
      updaterCheck(): Promise<{ skipped: boolean }>;
      updaterInstall(): void;
      openExternal(url: string): void;
      onUpdater(cb: (info: UpdaterEvent) => void): void;
      window(action: 'minimize' | 'maximize' | 'close'): void;
      windowMaximized(): Promise<boolean>;
      onWindowState(cb: (maximized: boolean) => void): () => void;
      /** Windows taskbar thumbnail buttons: previous / play-pause / next */
      onMediaAction(cb: (action: 'prev' | 'toggle' | 'next') => void): () => void;
      /** report play state so the middle taskbar button shows the right glyph */
      reportMediaState(playing: boolean): void;
      /** the song name the taskbar preview and Alt-Tab show for the window */
      setNowPlaying(info: { title: string; author?: string } | null): void;

      /* ---------------------------------------------- picture in picture */
      pipOpen(options: PipOpenOptions): Promise<boolean>;
      pipClose(): void;
      pipSetPinned(pinned: boolean): void;
      pipState(state: PipSnapshot): void;
      pipAction(action: PipAction): void;
      pipResize(size: PipSize): void;
      pipHello(): Promise<PipHello>;
      onPipState(cb: (state: PipSnapshot) => void): () => void;
      onPipAction(cb: (action: PipAction) => void): () => void;
      onPipVisibility(cb: (open: boolean) => void): () => void;
      onPipPin(cb: (pinned: boolean) => void): () => void;
    };
  }
}

export {};
