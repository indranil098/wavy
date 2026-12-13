import type { Track, QualityInfo } from '../shared/types';
import type { ImportedPlaylist, ImportProgress } from '../shared/imported';
import type { AuthAccount } from '../shared/account';
import type { UpdaterEvent } from '../main/updater';
import electronRenderer from 'electron/renderer';
import {
  PIP_ACTION,
  PIP_CLOSE,
  PIP_HELLO,
  PIP_OPEN,
  PIP_PIN,
  PIP_RESIZE,
  PIP_STATE,
  PIP_VISIBILITY
} from '../shared/pip';
import type { PipAction, PipHello, PipOpenOptions, PipSize, PipSnapshot } from '../shared/pip';
import type { AddonRef } from '../shared/addons';
import type {
  DiscordAuthStatus,
  DiscordConfig,
  DiscordJoinRequest,
  DiscordStatus,
  PresenceSnapshot
} from '../shared/presence';
const { contextBridge, ipcRenderer } = electronRenderer;

contextBridge.exposeInMainWorld('wavy', {
  search: (query: string) => ipcRenderer.invoke('wavy:search', query),
  radio: (videoId: string) => ipcRenderer.invoke('wavy:radio', videoId),
  opusUrl: (videoId: string) => ipcRenderer.invoke('wavy:opus-url', videoId),
  opusBytes: (videoId: string) => ipcRenderer.invoke('wavy:opus-bytes', videoId),
  analyze: (input: { videoId: string; pcm: Float32Array; sampleRate: number; durationSec?: number }) =>
    ipcRenderer.invoke('wavy:analysis', input),
  getAnalysis: (videoId: string) => ipcRenderer.invoke('wavy:analysis:get', videoId),
  resolve: (input: { videoId: string; source?: string; title?: string; author?: string; album?: string; duration?: number }) => ipcRenderer.invoke('wavy:resolve', input),
  lyrics: (input: {
    videoId: string;
    title: string;
    author: string;
    album?: string;
    duration?: number;
    provider?: string;
  }) => ipcRenderer.invoke('wavy:lyrics', input),
  trackDurations: (videoIds: string[]) => ipcRenderer.invoke('wavy:track-durations', videoIds),
  trackMeta: (videoIds: string[]) => ipcRenderer.invoke('wavy:track-meta', videoIds),
  providers: () => ipcRenderer.invoke('wavy:providers'),
  authStatus: () => ipcRenderer.invoke('wavy:auth:status'),
  authConnect: () => ipcRenderer.invoke('wavy:auth:connect'),
  authDisconnect: () => ipcRenderer.invoke('wavy:auth:disconnect'),
  onAuthChanged: (cb: (info: { authed: boolean; account: AuthAccount | null }) => void) => {
    ipcRenderer.on('wavy:auth-changed', (_e, info) => cb(info));
  },
  homefeed: () => ipcRenderer.invoke('wavy:homefeed'),
  homefeedMore: () => ipcRenderer.invoke('wavy:homefeed:more'),
  homefeedRefresh: () => ipcRenderer.invoke('wavy:homefeed:refresh'),
  playlist: (id: string) => ipcRenderer.invoke('wavy:playlist', id),
  playlistPreview: (id: string, limit?: number) => ipcRenderer.invoke('wavy:playlist:preview', id, limit),
  moods: () => ipcRenderer.invoke('wavy:moods'),
  moodPlaylist: (browseId: string, params: string) =>
    ipcRenderer.invoke('wavy:mood-playlist', browseId, params),
  collection: (id: string) => ipcRenderer.invoke('wavy:collection', id),
  accountPlaylists: () => ipcRenderer.invoke('wavy:account:playlists'),
  accountLiked: () => ipcRenderer.invoke('wavy:account:liked'),
  accountLike: (videoId: string, liked: boolean) =>
    ipcRenderer.invoke('wavy:account:like', videoId, liked),
  accountPlaylistAdd: (playlistId: string, videoId: string) =>
    ipcRenderer.invoke('wavy:account:playlist-add', playlistId, videoId),
  suggestions: (q: string) => ipcRenderer.invoke('wavy:suggestions', q),
  libraryGet: () => ipcRenderer.invoke('wavy:library:get'),
  libraryPatch: (
    patch: {
      recents?: Track[];
      likes?: Record<string, boolean>;
      likedTracks?: Track[];
      importedPlaylists?: ImportedPlaylist[];
      session?: { queue: Track[]; index: number } | null;
      settings?: {
        streamSource?: string;
        losslessBase?: string;
        addons?: AddonRef[];
        discordPresence?: boolean;
        discordClientId?: string;
      };
    }
  ) => ipcRenderer.invoke('wavy:library:patch', patch),
  /** Library → Import Your Music: paste a YouTube Music / Spotify link, get the stored playlist */
  importAdd: (url: string) => ipcRenderer.invoke('wavy:import:add', url) as Promise<ImportedPlaylist>,
  importDownload: (playlistId: string, videoIds?: string[]) =>
    ipcRenderer.invoke('wavy:import:download', playlistId, videoIds) as Promise<{
      started: boolean;
      pending: number;
    }>,
  importDownloadCancel: (playlistId: string) =>
    ipcRenderer.invoke('wavy:import:download-cancel', playlistId) as Promise<boolean>,
  importRemove: (playlistId: string) =>
    ipcRenderer.invoke('wavy:import:remove', playlistId) as Promise<ImportedPlaylist[]>,
  importOpenFolder: (playlistId: string) =>
    ipcRenderer.invoke('wavy:import:open-folder', playlistId) as Promise<string>,
  onImportProgress: (cb: (info: ImportProgress) => void) => {
    const handler = (_e: unknown, info: ImportProgress) => cb(info);
    ipcRenderer.on('wavy:import-progress', handler);
    return () => ipcRenderer.removeListener('wavy:import-progress', handler);
  },
  addonProbe: (address: string) => ipcRenderer.invoke('wavy:addon:probe', address),
  atmosStatus: () => ipcRenderer.invoke('wavy:atmos:status'),
  imgdata: (url: string) => ipcRenderer.invoke('wavy:imgdata', url),
  onQuality: (
    cb: (info: {
      videoId: string;
      quality?: QualityInfo;
      rerouted?: boolean;
      upgraded?: boolean;
      upgrading?: 'addon' | 'monochrome' | 'jiosaavn';
    }) => void
  ) => {
    ipcRenderer.on('wavy:quality', (_e, info) => cb(info));
  },
  window: (action: 'minimize' | 'maximize' | 'close') => ipcRenderer.send('wavy:window', action),
  windowMaximized: () => ipcRenderer.invoke('wavy:window:maximized') as Promise<boolean>,
  onWindowState: (cb: (maximized: boolean) => void) => {
    const handler = (_e: unknown, maximized: boolean) => cb(maximized);
    ipcRenderer.on('wavy:window-state', handler);
    return () => ipcRenderer.removeListener('wavy:window-state', handler);
  },
  /** Windows taskbar thumbnail buttons — the click arrives here, the page acts. */
  onMediaAction: (cb: (action: 'prev' | 'toggle' | 'next') => void) => {
    // returns an unsubscribe: effects re-run under StrictMode, and a stacked
    // listener would fire every click twice (play + pause, i.e. nothing)
    const handler = (_e: unknown, action: 'prev' | 'toggle' | 'next') => cb(action);
    ipcRenderer.on('wavy:media-action', handler);
    return () => ipcRenderer.removeListener('wavy:media-action', handler);
  },
  /** tell the taskbar buttons whether to draw play or pause */
  reportMediaState: (playing: boolean) => ipcRenderer.send('wavy:media-state', playing),
  /** Discord Rich Presence: playback reports (main forwards to the local Discord client) */
  presence: (snapshot: PresenceSnapshot | null) => ipcRenderer.send('wavy:presence', snapshot),
  discordSet: (cfg: DiscordConfig) => ipcRenderer.send('wavy:discord-set', cfg),
  discordStatusGet: () => ipcRenderer.invoke('wavy:discord-status-get') as Promise<DiscordStatus>,
  onDiscordStatus: (cb: (status: DiscordStatus) => void) => {
    const handler = (_e: unknown, status: DiscordStatus) => cb(status);
    ipcRenderer.on('wavy:discord-status', handler);
    return () => ipcRenderer.removeListener('wavy:discord-status', handler);
  },
  /** Discord account linking (OAuth over the RPC pipe) */
  discordSignIn: (clientId?: string) => ipcRenderer.send('wavy:discord-signin', { clientId }),
  discordSignOut: () => ipcRenderer.send('wavy:discord-signout'),
  discordAuthGet: () =>
    ipcRenderer.invoke('wavy:discord-auth-get') as Promise<DiscordAuthStatus>,
  onDiscordAuth: (cb: (status: DiscordAuthStatus) => void) => {
    const handler = (_e: unknown, status: DiscordAuthStatus) => cb(status);
    ipcRenderer.on('wavy:discord-auth', handler);
    return () => ipcRenderer.removeListener('wavy:discord-auth', handler);
  },
  onDiscordJoinRequest: (cb: (request: DiscordJoinRequest) => void) => {
    const handler = (_e: unknown, request: DiscordJoinRequest) => cb(request);
    ipcRenderer.on('wavy:discord-join-request', handler);
    return () => ipcRenderer.removeListener('wavy:discord-join-request', handler);
  },
  onDiscordJoin: (cb: (join: { secret: string }) => void) => {
    const handler = (_e: unknown, join: { secret: string }) => cb(join);
    ipcRenderer.on('wavy:discord-join', handler);
    return () => ipcRenderer.removeListener('wavy:discord-join', handler);
  },
  discordJoinReply: (userId: string, accept: boolean) =>
    ipcRenderer.send('wavy:discord-join-reply', { userId, accept }),
  /** the name Windows shows for the window: the song that is playing */
  setNowPlaying: (info: { title: string; author?: string } | null) => ipcRenderer.send('wavy:now-playing', info),
  appVersion: () => ipcRenderer.invoke('wavy:app:version'),
  updaterCheck: () => ipcRenderer.invoke('wavy:updater:check') as Promise<unknown>,
  updaterInstall: () => ipcRenderer.send('wavy:updater:install'),
  openExternal: (url: string) => ipcRenderer.send('wavy:open-external', url),
  onUpdater: (cb: (info: UpdaterEvent) => void) => {
    ipcRenderer.on('wavy:updater', (_e, info: UpdaterEvent) => cb(info));
  },

  /* ------------------------------------------------ picture in picture */
  /** Ask the shell for a real always-on-top window; resolves false if it fails. */
  pipOpen: (options: PipOpenOptions) => ipcRenderer.invoke(PIP_OPEN, options) as Promise<boolean>,
  pipClose: () => ipcRenderer.send(PIP_CLOSE),
  pipSetPinned: (pinned: boolean) => ipcRenderer.send(PIP_PIN, pinned),
  /** main renderer → card: the snapshot the card draws */
  pipState: (state: PipSnapshot) => ipcRenderer.send(PIP_STATE, state),
  /** card → main renderer: a control was pressed */
  pipAction: (action: PipAction) => ipcRenderer.send(PIP_ACTION, action),
  /** the card reports its natural size so the native window can follow the island morph */
  pipResize: (size: PipSize) => ipcRenderer.send(PIP_RESIZE, size),
  pipHello: () => ipcRenderer.invoke(PIP_HELLO) as Promise<PipHello>,
  onPipState: (cb: (state: PipSnapshot) => void) => {
    const handler = (_e: unknown, state: PipSnapshot) => cb(state);
    ipcRenderer.on(PIP_STATE, handler);
    return () => ipcRenderer.removeListener(PIP_STATE, handler);
  },
  onPipAction: (cb: (action: PipAction) => void) => {
    const handler = (_e: unknown, action: PipAction) => cb(action);
    ipcRenderer.on(PIP_ACTION, handler);
    return () => ipcRenderer.removeListener(PIP_ACTION, handler);
  },
  onPipVisibility: (cb: (open: boolean) => void) => {
    const handler = (_e: unknown, open: boolean) => cb(open);
    ipcRenderer.on(PIP_VISIBILITY, handler);
    return () => ipcRenderer.removeListener(PIP_VISIBILITY, handler);
  },
  onPipPin: (cb: (pinned: boolean) => void) => {
    const handler = (_e: unknown, pinned: boolean) => cb(pinned);
    ipcRenderer.on(PIP_PIN, handler);
    return () => ipcRenderer.removeListener(PIP_PIN, handler);
  }
});
